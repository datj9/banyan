import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  BadGatewayException,
} from '@nestjs/common';
import type { UpgradePatch } from '@/upgrade/upgrade-plans.service';

interface GithubConfig {
  token: string;
  owner: string;
  repo: string;
  baseBranch: string;
}

export interface OpenedMr {
  url: string;
  number: number;
  branch: string;
}

interface RefResponse {
  object: { sha: string };
}

interface CommitResponse {
  sha: string;
  tree: { sha: string };
}

interface BlobResponse {
  sha: string;
}

interface TreeResponse {
  sha: string;
}

interface PullResponse {
  html_url: string;
  number: number;
}

interface ContentsResponse {
  content: string; // base64
  encoding: 'base64';
  sha: string;
}

// Cap per-file content so a runaway file (e.g. a 1MB JSON dump) doesn't
// blow the LLM context. 40k chars × 30 files leaves headroom for the
// prompt itself in a 1M context.
const MAX_FILE_CHARS = 40_000;

const GITHUB_API = 'https://api.github.com';

// Tree entries the GitHub Git Data API accepts. `mode: '100644'` is a regular
// non-executable file. For deletes, `sha: null` removes the path.
type TreeEntry =
  | { path: string; mode: '100644'; type: 'blob'; sha: string }
  | { path: string; mode: '100644'; type: 'blob'; sha: null };

@Injectable()
export class GithubMrService {
  private readonly logger = new Logger(GithubMrService.name);

  // Resolve config lazily so the env can be set after construction (NestJS
  // initialises modules eagerly; in dev the operator may toggle GITHUB_*
  // without restarting).
  private config(): GithubConfig {
    const token = process.env.GITHUB_TOKEN;
    const owner = process.env.GITHUB_REPO_OWNER;
    const repo = process.env.GITHUB_REPO_NAME;
    const baseBranch = process.env.GITHUB_BASE_BRANCH ?? 'main';
    if (!token || !owner || !repo) {
      throw new ServiceUnavailableException(
        'GitHub MR opening not configured. Set GITHUB_TOKEN, GITHUB_REPO_OWNER, GITHUB_REPO_NAME (and optionally GITHUB_BASE_BRANCH) on the API.',
      );
    }
    return { token, owner, repo, baseBranch };
  }

  // Open a single-commit branch + PR from the LLM-generated patch.
  // Uses the Git Data API (blobs → tree → commit → ref → pull) instead of
  // the Contents API, so all file edits land as one atomic commit.
  async openPrFromPatch(args: {
    planId: string;
    title: string;
    bodyMd: string;
    patch: UpgradePatch;
  }): Promise<OpenedMr> {
    const cfg = this.config();
    const { planId, title, bodyMd, patch } = args;

    if (patch.files.length === 0) {
      throw new BadGatewayException('Patch has no file changes; nothing to commit.');
    }

    // 1. Resolve the base ref → commit SHA → tree SHA.
    const baseRef = await this.gh<RefResponse>(
      cfg,
      `/repos/${cfg.owner}/${cfg.repo}/git/ref/heads/${encodeURIComponent(cfg.baseBranch)}`,
    );
    const baseCommitSha = baseRef.object.sha;
    const baseCommit = await this.gh<CommitResponse>(
      cfg,
      `/repos/${cfg.owner}/${cfg.repo}/git/commits/${baseCommitSha}`,
    );
    const baseTreeSha = baseCommit.tree.sha;

    // 2. Build tree entries: blobs for create/update, sha:null for delete.
    const entries: TreeEntry[] = [];
    for (const file of patch.files) {
      if (file.action === 'delete') {
        entries.push({ path: file.path, mode: '100644', type: 'blob', sha: null });
        continue;
      }
      if (file.newContent === null) {
        throw new BadGatewayException(
          `Patch file "${file.path}" is action=${file.action} but newContent is null.`,
        );
      }
      const blob = await this.gh<BlobResponse>(cfg, `/repos/${cfg.owner}/${cfg.repo}/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({
          content: Buffer.from(file.newContent, 'utf8').toString('base64'),
          encoding: 'base64',
        }),
      });
      entries.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
    }

    // 3. Create a new tree based on the base tree + our entries.
    const tree = await this.gh<TreeResponse>(cfg, `/repos/${cfg.owner}/${cfg.repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: baseTreeSha, tree: entries }),
    });

    // 4. Commit the tree on top of the base commit.
    const commit = await this.gh<{ sha: string }>(
      cfg,
      `/repos/${cfg.owner}/${cfg.repo}/git/commits`,
      {
        method: 'POST',
        body: JSON.stringify({
          message: `feat(upgrade): ${title}\n\nGenerated from upgrade plan ${planId}.\n\n${patch.summary}`,
          tree: tree.sha,
          parents: [baseCommitSha],
        }),
      },
    );

    // 5. Create the branch ref. Suffix with timestamp on collision so
    // re-runs from the UI don't 422 on a stale branch.
    const branchName = await this.createBranch(cfg, planId, commit.sha);

    // 6. Open the PR.
    const pr = await this.gh<PullResponse>(cfg, `/repos/${cfg.owner}/${cfg.repo}/pulls`, {
      method: 'POST',
      body: JSON.stringify({
        title: `[upgrade] ${title}`,
        head: branchName,
        base: cfg.baseBranch,
        body: buildPrBody(planId, bodyMd, patch),
      }),
    });

    this.logger.log(`opened MR ${pr.html_url} for plan ${planId}`);
    return { url: pr.html_url, number: pr.number, branch: branchName };
  }

  // Read repo files at HEAD of the base branch so the patch-generation
  // pass can use them as the base for `update` edits. Missing paths
  // resolve to content=null so the LLM can decide to create them or skip.
  async fetchRepoFiles(paths: string[]): Promise<Array<{ path: string; content: string | null }>> {
    const cfg = this.config();
    const seen = new Set<string>();
    const unique = paths.filter((p) => {
      const norm = p.trim().replace(/^\/+/, '');
      if (!norm || seen.has(norm)) return false;
      seen.add(norm);
      return true;
    });

    const results: Array<{ path: string; content: string | null }> = [];
    for (const path of unique) {
      try {
        const res = await this.gh<ContentsResponse>(
          cfg,
          `/repos/${cfg.owner}/${cfg.repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(cfg.baseBranch)}`,
        );
        if (res.encoding !== 'base64' || typeof res.content !== 'string') {
          results.push({ path, content: null });
          continue;
        }
        let decoded = Buffer.from(res.content, 'base64').toString('utf8');
        if (decoded.length > MAX_FILE_CHARS) {
          decoded = `${decoded.slice(0, MAX_FILE_CHARS)}\n\n... (truncated at ${MAX_FILE_CHARS} chars)`;
        }
        results.push({ path, content: decoded });
      } catch (err) {
        if (err instanceof Error && /404|not found/i.test(err.message)) {
          results.push({ path, content: null });
          continue;
        }
        throw err;
      }
    }
    return results;
  }

  private async createBranch(
    cfg: GithubConfig,
    planId: string,
    commitSha: string,
  ): Promise<string> {
    const baseName = `auto/upgrade-${planId}`;
    const tryNames = [baseName, `${baseName}-${Date.now()}`];
    let lastErr: unknown;
    for (const name of tryNames) {
      try {
        await this.gh(cfg, `/repos/${cfg.owner}/${cfg.repo}/git/refs`, {
          method: 'POST',
          body: JSON.stringify({ ref: `refs/heads/${name}`, sha: commitSha }),
        });
        return name;
      } catch (err) {
        lastErr = err;
        if (
          err instanceof BadGatewayException &&
          err.message.includes('Reference already exists')
        ) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr instanceof Error
      ? lastErr
      : new BadGatewayException('failed to create branch (unknown error)');
  }

  private async gh<T>(cfg: GithubConfig, path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${cfg.token}`);
    headers.set('Accept', 'application/vnd.github+json');
    headers.set('X-GitHub-Api-Version', '2022-11-28');
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(`${GITHUB_API}${path}`, { ...init, headers });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const message = parseGithubError(body) ?? `${res.status} ${res.statusText}`;
      throw new BadGatewayException(`GitHub API: ${message}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
}

// GitHub Contents API requires path segments URL-encoded but slashes preserved.
function encodePath(path: string): string {
  return path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function parseGithubError(raw: string): string | null {
  try {
    const obj = JSON.parse(raw) as { message?: string };
    return typeof obj.message === 'string' ? obj.message : null;
  } catch {
    return raw.slice(0, 300) || null;
  }
}

function buildPrBody(planId: string, planMd: string, patch: UpgradePatch): string {
  const fileList = patch.files
    .map((f) => `- \`${f.action}\` \`${f.path}\` — ${f.reason}`)
    .join('\n');
  return `> 🤖 This MR was opened automatically from upgrade plan \`${planId}\`. Review every file before merging — the bot does not run tests or lint.

**Patch summary:** ${patch.summary}

**Files (${patch.files.length}):**
${fileList}

---

## Plan

${planMd}`;
}
