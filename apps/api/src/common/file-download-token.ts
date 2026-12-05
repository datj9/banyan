// Short-lived signed-token capability for file downloads. Lets a browser
// hit the download endpoint via a plain navigation (no Authorization header),
// while keeping the link unguessable and fast-expiring.
//
// The token IS the capability — it carries bucket + key directly so the
// download endpoint needs no resource lookup. Mint endpoints stay JWT-guarded
// and gate access to the underlying resource before issuing a token.
//
// HR-42: the token also carries the *audit context* (who minted it, the
// subject, the sensitive category) so the egress endpoint can write a
// fail-closed audit row attributing the real download — a leaked token is a
// sensitive read and must leave a trail, not just the mint moment.

import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { SensitiveCategory } from '@/payroll/audit.service';

const TOKEN_KIND = 'file-download' as const;

export const DOWNLOAD_TOKEN_TTL_SECONDS = 60;

/** Audit context embedded in a download token so egress can attribute the read. */
export interface DownloadAuditContext {
  /** The user id that minted the token — the actor credited at egress. */
  actorId: string;
  /** Subject the file belongs to (employee/candidate UUID), or '*' for bulk. */
  employeeId: string;
  category: SensitiveCategory;
  fieldName: string;
  reasonCode: string;
  /** True when the minter owns the data (self-service download). */
  viewerIsSelf: boolean;
  /** IP that requested the mint — recorded for egress-vs-mint comparison. */
  mintIp?: string;
}

export interface DownloadTokenPayload extends DownloadAuditContext {
  bucket: string;
  key: string;
  contentType: string;
  originalName: string;
  kind: typeof TOKEN_KIND;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} not set`);
  return v;
}

@Injectable()
export class FileDownloadTokenService {
  constructor(private readonly jwt: JwtService) {}

  /** Sign a one-shot capability for a specific S3 object. Expires in 60s. */
  async sign(
    input: Omit<DownloadTokenPayload, 'kind'>,
  ): Promise<{ token: string; expiresAt: number }> {
    const payload: DownloadTokenPayload = { ...input, kind: TOKEN_KIND };
    const token = await this.jwt.signAsync(payload, {
      secret: required('JWT_ACCESS_SECRET'),
      expiresIn: DOWNLOAD_TOKEN_TTL_SECONDS,
    });
    return {
      token,
      expiresAt: Math.floor(Date.now() / 1000) + DOWNLOAD_TOKEN_TTL_SECONDS,
    };
  }

  /**
   * Verify a download token. Throws if expired, malformed, or signed with a
   * different `kind` (e.g. someone trying to reuse an access token here).
   */
  async verify(token: string): Promise<DownloadTokenPayload> {
    const decoded = await this.jwt.verifyAsync<DownloadTokenPayload & { exp: number }>(token, {
      secret: required('JWT_ACCESS_SECRET'),
    });
    if (decoded.kind !== TOKEN_KIND) {
      throw new Error(`token kind mismatch: expected ${TOKEN_KIND}, got ${String(decoded.kind)}`);
    }
    return decoded;
  }
}
