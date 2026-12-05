import { Injectable, Logger } from '@nestjs/common';
import { generateText, generateObject, type FlexibleSchema } from 'ai';
import { z } from 'zod';
import { LlmService } from '@/llm/llm.service';

export interface FeedbackInput {
  id: string;
  title: string;
  body: string;
  submittedByRole: string;
}

export interface PlanDraftResult {
  title: string;
  planMd: string;
}

// Phase 3 patch shape. Kept narrow on purpose: the LLM produces a list
// of file edits with full new content, not unified diffs. That makes
// review and application unambiguous (no patch-fuzzing) at the cost of
// being chatty for big files.
const patchSchema = z.object({
  summary: z.string().describe('One sentence on what this patch does'),
  files: z.array(
    z.object({
      path: z.string().describe('Repo-relative file path, POSIX separators'),
      action: z.enum(['create', 'update', 'delete']),
      newContent: z.string().nullable().describe('Full new content; null only when action=delete'),
      reason: z.string().describe('Why this file changes'),
    }),
  ),
});

export type UpgradePatch = z.infer<typeof patchSchema>;

// Pass 1 of patch generation: ask the LLM which files it needs to read
// before it can produce safe `update` actions with full new content. We
// fetch those files from GitHub on the side and feed them back in pass 2.
const neededFilesSchema = z.object({
  paths: z.array(z.string()).max(40).describe('Repo-relative POSIX paths to read; up to 40'),
  rationale: z.string().describe('One sentence on why these files'),
});

export interface RepoFile {
  path: string;
  // null = path not found at HEAD; the LLM should treat it as a brand-new file.
  content: string | null;
}

@Injectable()
export class UpgradePlansService {
  private readonly logger = new Logger(UpgradePlansService.name);

  constructor(private readonly llm: LlmService) {}

  async draftPlan(items: FeedbackInput[]): Promise<PlanDraftResult> {
    const model = await this.llm.defaultModel();
    const prompt = buildPlanPrompt(items);
    const { text } = await generateText({ model, prompt });
    return splitTitleAndBody(text);
  }

  async listNeededFiles(planMd: string): Promise<{ paths: string[]; rationale: string }> {
    const model = await this.llm.defaultModel();
    const schema = neededFilesSchema as unknown as FlexibleSchema<
      z.infer<typeof neededFilesSchema>
    >;
    const { object } = await generateObject({
      model,
      schema,
      prompt: buildNeededFilesPrompt(planMd),
    });
    return object;
  }

  async generatePatch(planMd: string, files: RepoFile[]): Promise<UpgradePatch> {
    const model = await this.llm.defaultModel();
    const schema = patchSchema as unknown as FlexibleSchema<UpgradePatch>;
    const { object } = await generateObject({
      model,
      schema,
      prompt: buildPatchPrompt(planMd, files),
    });
    return object;
  }
}

function buildPlanPrompt(items: FeedbackInput[]): string {
  const numbered = items
    .map(
      (it, i) =>
        `${i + 1}. [${it.submittedByRole}] ${it.title}\n   ${it.body.replace(/\n/g, '\n   ')}`,
    )
    .join('\n\n');

  return `You are an engineering tech lead synthesizing user feedback into an upgrade plan for an HR portal (Node/Nest API + React/TanStack web app).

The feedback items below have been curated by an admin as real pain points worth fixing. Produce a concise, actionable plan in Markdown.

Required output shape:
- First line: a short one-line title prefixed exactly with "# ". This is the plan title.
- Then a blank line, then the rest of the plan in Markdown sections: "## Goals", "## Affected areas", "## Proposed changes", "## Risks", "## Verification".
- Be specific: name files, endpoints, components when possible. Group related feedback into single changes when they overlap.
- If a feedback item is unclear or out of scope for code changes, say so under "## Out of scope".

Do not invent feedback that wasn't given. Stay grounded in the items listed.

Curated feedback (${items.length} item${items.length === 1 ? '' : 's'}):

${numbered}`;
}

// Repo orientation shared by both passes so the LLM has a consistent
// mental model.
const REPO_ORIENTATION = `Repo layout (relevant parts):
- apps/api: NestJS backend, Drizzle ORM, Postgres
- apps/web: React + TanStack Router, Tailwind
- apps/api/src/db/schema.ts: Drizzle schema (single file with all tables)
- apps/api/src/db/migrations/NNNN_*.sql: hand-written SQL migrations, numbered 0001..
- apps/api/src/db/migrations/meta/_journal.json: must add an entry whenever a new migration file is added
- apps/api/src/<feature>/: NestJS module + controller + service per feature
- apps/web/src/screens/*.tsx: page-level React screens
- apps/web/src/components/*.tsx: reusable components
- apps/web/src/lib/i18n.ts: en/id/vi translation dictionaries (all three must be updated together)
- apps/web/src/router.tsx: TanStack Router routes wired here`;

function buildNeededFilesPrompt(planMd: string): string {
  return `You are about to turn an upgrade plan into a concrete code patch for an HR portal monorepo. Before you can safely write \`update\` edits, you need to see the current file contents.

${REPO_ORIENTATION}

Task:
- Read the plan below.
- Return up to 40 repo-relative POSIX file paths whose current contents you need to see to produce a safe patch.
- Include the files you intend to UPDATE, plus any sibling files that show conventions (e.g. existing controller/module/screen examples to match style).
- Include apps/api/src/db/schema.ts and the highest-numbered file in apps/api/src/db/migrations/ if the plan touches the schema.
- Include apps/web/src/lib/i18n.ts if any UI strings change.
- Include apps/web/src/router.tsx if any new screens are added.
- Do NOT include files for brand-new \`create\` actions where you don't need a template.
- Do NOT produce the patch yet — only the path list.

Plan:

${planMd}`;
}

function buildPatchPrompt(planMd: string, files: RepoFile[]): string {
  const filesBlock =
    files.length === 0
      ? '(No existing files were fetched. Treat all paths as new.)'
      : files
          .map((f) => {
            const header =
              f.content === null
                ? `--- ${f.path} (NOT FOUND at HEAD; treat as new)`
                : `--- ${f.path}`;
            const body = f.content ?? '';
            return `${header}\n${body}`;
          })
          .join('\n\n');

  return `You are turning a confirmed upgrade plan into a concrete code patch for an HR portal monorepo.

${REPO_ORIENTATION}

Rules:
- Output exactly one structured patch describing the file edits required.
- For each file: action (create | update | delete), path (repo-relative, POSIX), full newContent (null only when deleting), and a one-line reason.
- For \`update\` actions: newContent MUST be the FULL file content with your edits applied — not a diff, not a snippet.
- For schema changes, include both the Drizzle schema edit AND a new SQL migration file at the next available index AND the journal entry update.
- For UI string changes, update all three dictionaries (en, id, vi) in apps/web/src/lib/i18n.ts.
- Keep edits small and focused. Do not refactor unrelated code.
- If the plan needs more than ~10 files, prefer a smaller first cut and note the rest in the summary.

You have been given the current contents of the relevant files. Use them as the base for your edits.

== EXISTING FILES ==

${filesBlock}

== END EXISTING FILES ==

Confirmed plan:

${planMd}`;
}

function splitTitleAndBody(raw: string): PlanDraftResult {
  const trimmed = raw.trim();
  const lines = trimmed.split('\n');
  const first = lines[0] ?? '';
  if (first.startsWith('# ')) {
    return {
      title: first.slice(2).trim() || 'Upgrade plan',
      planMd: trimmed,
    };
  }
  return { title: 'Upgrade plan', planMd: trimmed };
}
