/**
 * NotificationGateService — per-key email notification on/off gate (HR-43 WS6).
 *
 * `isEnabled(key)` is the hot path called by every notification sender.
 * Default: enabled (returns true) when no row exists in notification_settings.
 *
 * Every toggle is audit-logged (ISO 27001 A.12.4.1).
 * Unknown keys are rejected with a clear error.
 */
import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { notificationSettings, notificationAuditLog } from '@/db/schema';
import { NOTIFICATION_CATALOG, NOTIFICATION_KEYS } from '@/notifications/notification-catalog';

@Injectable()
export class NotificationGateService {
  private readonly logger = new Logger(NotificationGateService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Returns true if the notification key is enabled.
   * Default = true when no settings row exists.
   * Unknown keys are treated as enabled (fail-open) and logged.
   */
  async isEnabled(key: string): Promise<boolean> {
    if (!NOTIFICATION_KEYS.has(key)) {
      this.logger.warn({ event: 'notification_unknown_key', key }, 'unknown notification key');
      return true;
    }
    const [row] = await this.db
      .select({ enabled: notificationSettings.enabled })
      .from(notificationSettings)
      .where(eq(notificationSettings.key, key))
      .limit(1);
    return row?.enabled ?? true;
  }

  /**
   * Enable or disable a single notification key.
   * Rejects unknown keys. Audit-logs every change.
   */
  async setEnabled(key: string, enabled: boolean, updatedBy: string): Promise<void> {
    if (!NOTIFICATION_KEYS.has(key)) {
      throw new BadRequestException(`unknown notification key: '${key}'`);
    }

    await this.db
      .insert(notificationSettings)
      .values({ key, enabled, updatedBy, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: notificationSettings.key,
        set: { enabled, updatedBy, updatedAt: new Date() },
      });

    await this.db.insert(notificationAuditLog).values({
      key,
      enabled,
      actorUserId: updatedBy,
    });

    this.logger.log({
      event: 'notification_toggled',
      key,
      enabled,
      actorUserId: updatedBy,
    });
  }

  /**
   * Disable or enable every known catalog key in a single operation.
   * Each change is individually audit-logged.
   */
  async setAll(enabled: boolean, updatedBy: string): Promise<void> {
    const keys = Array.from(NOTIFICATION_KEYS);

    // Upsert all rows in one batch.
    const rows = keys.map((key) => ({ key, enabled, updatedBy, updatedAt: new Date() }));
    await this.db
      .insert(notificationSettings)
      .values(rows)
      .onConflictDoUpdate({
        target: notificationSettings.key,
        set: { enabled, updatedBy, updatedAt: new Date() },
      });

    // Audit-log each key individually.
    const auditRows = keys.map((key) => ({ key, enabled, actorUserId: updatedBy }));
    await this.db.insert(notificationAuditLog).values(auditRows);

    this.logger.log({
      event: 'notification_set_all',
      enabled,
      keyCount: keys.length,
      actorUserId: updatedBy,
    });
  }

  /**
   * Returns the full catalog merged with current enabled state.
   * Missing rows default to enabled=true.
   */
  async getCatalogWithState(): Promise<
    Array<{
      key: string;
      enabled: boolean;
      name: string;
      description: string;
      trigger: string;
      category: string;
      channel: string;
    }>
  > {
    const rows = await this.db.select().from(notificationSettings);
    const stateMap = new Map<string, boolean>(rows.map((r) => [r.key, r.enabled]));

    return NOTIFICATION_CATALOG.map((entry) => ({
      key: entry.key,
      name: entry.name,
      description: entry.description,
      trigger: entry.trigger,
      category: entry.category,
      channel: entry.channel,
      enabled: stateMap.get(entry.key) ?? true,
    }));
  }
}
