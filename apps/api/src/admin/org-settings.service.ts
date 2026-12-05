import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { DB, type Db } from '@/db/db.module';
import { organizationSettings } from '@/db/schema';
import { S3ClientService } from '@/common/s3-client.service';
import { validateUpload } from '@/common/upload/validate-upload';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']);

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

const MAX_LOGO_SIZE = 2 * 1024 * 1024; // 2 MB
const AI_BUDGET_TYPES = ['per_user', 'org_pool'] as const;
type AiBudgetType = (typeof AI_BUDGET_TYPES)[number];

interface AiBudgetUpdate {
  aiBudgetType?: AiBudgetType;
  aiBudgetUsdCentsPerUserMonth?: number;
  aiBudgetUsdCentsOrgMonth?: number;
}

@Injectable()
export class OrgSettingsService {
  private readonly logger = new Logger(OrgSettingsService.name);
  private readonly bucket = process.env.S3_BUCKET ?? 'hr-receipts';

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly s3: S3ClientService,
  ) {}

  /** Return the single org-settings row or defaults. */
  async getSettings() {
    const [row] = await this.db.select().from(organizationSettings).limit(1);
    return (
      row ?? {
        companyName: 'Your Company',
        logoKey: null,
        logoContentType: null,
        allowGoogleLogin: false,
        aiBudgetType: 'per_user' as const,
        aiBudgetUsdCentsPerUserMonth: 50,
        aiBudgetUsdCentsOrgMonth: 5000,
        updatedAt: new Date(),
      }
    );
  }

  /** Public-facing settings (no internal S3 key exposed). */
  async getPublicSettings(): Promise<{
    companyName: string;
    logoUrl: string | null;
    allowGoogleLogin: boolean;
    googleLoginUrl: string | null;
  }> {
    const settings = await this.getSettings();
    const v = settings.updatedAt ? settings.updatedAt.getTime() : Date.now();
    return {
      companyName: settings.companyName,
      logoUrl: settings.logoKey ? `/api/org/logo?v=${v}` : null,
      allowGoogleLogin: settings.allowGoogleLogin ?? false,
      googleLoginUrl: settings.allowGoogleLogin ? '/api/auth/google' : null,
    };
  }

  /** Update the organization display name. */
  async updateCompanyName(companyName: string, actorId: string) {
    const trimmed = companyName.trim();
    if (!trimmed) {
      throw new BadRequestException('Company name is required');
    }
    if (trimmed.length > 120) {
      throw new BadRequestException('Company name must be 120 characters or fewer');
    }

    const [row] = await this.db.select().from(organizationSettings).limit(1);
    if (row) {
      const [updated] = await this.db
        .update(organizationSettings)
        .set({
          companyName: trimmed,
          updatedBy: actorId,
          updatedAt: new Date(),
        })
        .where(eq(organizationSettings.id, row.id))
        .returning();
      return updated;
    }

    const [inserted] = await this.db
      .insert(organizationSettings)
      .values({
        companyName: trimmed,
        updatedBy: actorId,
      })
      .returning();
    return inserted;
  }

  /** Toggle Google login on/off. */
  async updateAllowGoogleLogin(value: boolean, actorId: string) {
    const [row] = await this.db.select().from(organizationSettings).limit(1);
    if (row) {
      const [updated] = await this.db
        .update(organizationSettings)
        .set({ allowGoogleLogin: value, updatedBy: actorId, updatedAt: new Date() })
        .where(eq(organizationSettings.id, row.id))
        .returning();
      return updated;
    }
    const [inserted] = await this.db
      .insert(organizationSettings)
      .values({ allowGoogleLogin: value, updatedBy: actorId })
      .returning();
    return inserted;
  }

  /** Update AI budget mode/caps in USD cents. 0 disables AI for the selected mode. */
  async updateAiBudget(values: AiBudgetUpdate, actorId: string) {
    const setValues: Partial<{
      aiBudgetType: AiBudgetType;
      aiBudgetUsdCentsPerUserMonth: number;
      aiBudgetUsdCentsOrgMonth: number;
    }> = {};

    if (values.aiBudgetType !== undefined) {
      if (!AI_BUDGET_TYPES.includes(values.aiBudgetType)) {
        throw new BadRequestException('AI budget type must be per_user or org_pool');
      }
      setValues.aiBudgetType = values.aiBudgetType;
    }
    if (values.aiBudgetUsdCentsPerUserMonth !== undefined) {
      this.assertBudgetCents(values.aiBudgetUsdCentsPerUserMonth);
      setValues.aiBudgetUsdCentsPerUserMonth = values.aiBudgetUsdCentsPerUserMonth;
    }
    if (values.aiBudgetUsdCentsOrgMonth !== undefined) {
      this.assertBudgetCents(values.aiBudgetUsdCentsOrgMonth);
      setValues.aiBudgetUsdCentsOrgMonth = values.aiBudgetUsdCentsOrgMonth;
    }

    const [row] = await this.db.select().from(organizationSettings).limit(1);
    if (row) {
      const [updated] = await this.db
        .update(organizationSettings)
        .set({ ...setValues, updatedBy: actorId, updatedAt: new Date() })
        .where(eq(organizationSettings.id, row.id))
        .returning();
      return updated;
    }
    const [inserted] = await this.db
      .insert(organizationSettings)
      .values({ ...setValues, updatedBy: actorId })
      .returning();
    return inserted;
  }

  private assertBudgetCents(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 100_000) {
      throw new BadRequestException('AI budget must be an integer between 0 and 100000 cents');
    }
  }

  /** Upload a new logo image. Replaces any existing logo. */
  async uploadLogo(buffer: Buffer, contentType: string, _originalName: string, actorId: string) {
    if (buffer.length > MAX_LOGO_SIZE) {
      throw new BadRequestException('Logo must be under 2 MB');
    }

    // Magic-byte validation (allowMagicLess for SVG since it's text-based)
    const sniffedMime = await validateUpload(buffer, ALLOWED_IMAGE_TYPES, {
      code: 'UPLOAD_MIME_INVALID',
      field: 'logo',
      allowMagicLess: true,
    });

    // If file-type returned octet-stream (magic-less), check if it's actually SVG
    let finalMime = sniffedMime;
    if (sniffedMime === 'application/octet-stream') {
      const text = buffer.toString('utf8', 0, Math.min(buffer.length, 4096)).trim();
      if (text.startsWith('<svg') || text.startsWith('<?xml') || text.includes('<svg')) {
        finalMime = 'image/svg+xml';
      } else {
        throw new BadRequestException('Unsupported image format — upload PNG, JPEG, WebP, or SVG');
      }
    }

    const ext = MIME_TO_EXT[finalMime] ?? 'bin';
    const key = `org-settings/logo-${randomUUID()}.${ext}`;

    // Upload new logo to S3
    await this.s3.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: finalMime,
      }),
    );

    // Delete old logo if present
    const existing = await this.getSettings();
    if (existing.logoKey) {
      try {
        await this.s3.client.send(
          new DeleteObjectCommand({ Bucket: this.bucket, Key: existing.logoKey }),
        );
      } catch (err) {
        this.logger.warn({ err, key: existing.logoKey }, 'failed to delete old logo');
      }
    }

    // Upsert the single settings row
    const [row] = await this.db.select().from(organizationSettings).limit(1);
    if (row) {
      const [updated] = await this.db
        .update(organizationSettings)
        .set({
          logoKey: key,
          logoContentType: finalMime,
          updatedBy: actorId,
          updatedAt: new Date(),
        })
        .where(eq(organizationSettings.id, row.id))
        .returning();
      return { settings: updated, logoUrl: '/api/org/logo' };
    }
    const [inserted] = await this.db
      .insert(organizationSettings)
      .values({
        logoKey: key,
        logoContentType: finalMime,
        updatedBy: actorId,
      })
      .returning();
    return { settings: inserted, logoUrl: '/api/org/logo' };
  }

  /** Remove the current logo. */
  async deleteLogo(actorId: string) {
    const existing = await this.getSettings();
    if (existing.logoKey) {
      try {
        await this.s3.client.send(
          new DeleteObjectCommand({ Bucket: this.bucket, Key: existing.logoKey }),
        );
      } catch (err) {
        this.logger.warn({ err, key: existing.logoKey }, 'failed to delete logo from S3');
      }
    }

    const [row] = await this.db.select().from(organizationSettings).limit(1);
    if (row) {
      await this.db
        .update(organizationSettings)
        .set({
          logoKey: null,
          logoContentType: null,
          updatedBy: actorId,
          updatedAt: new Date(),
        })
        .where(eq(organizationSettings.id, row.id));
    }
    return { removed: true };
  }

  /** Return a streamable logo from S3 or null if no logo set. */
  async getLogoStream(): Promise<{
    stream: NodeJS.ReadableStream;
    contentType: string;
  } | null> {
    const settings = await this.getSettings();
    if (!settings.logoKey) return null;

    try {
      const resp = await this.s3.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: settings.logoKey }),
      );
      if (!resp.Body) return null;
      return {
        stream: resp.Body as unknown as NodeJS.ReadableStream,
        contentType: settings.logoContentType ?? 'application/octet-stream',
      };
    } catch (err) {
      this.logger.warn({ err, key: settings.logoKey }, 'failed to stream logo');
      return null;
    }
  }
}
