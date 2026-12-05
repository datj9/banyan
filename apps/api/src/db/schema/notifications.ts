/**
 * Notification settings schema (HR-43 WS6).
 *
 * notification_settings  — per-key enabled/disabled toggle (default = enabled).
 * notification_audit_log — immutable audit trail of every toggle (ISO 27001 A.12.4.1).
 */
import { pgTable, text, boolean, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * One row per notification key.
 * Absence of a row means the notification is enabled (fail-open default).
 * `key` is the primary key — no auto-increment UUID, the key IS the identity.
 */
export const notificationSettings = pgTable('notification_settings', {
  key: text('key').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

/**
 * Append-only audit trail. Never delete rows from this table.
 * `enabled` records the new state after each toggle.
 */
export const notificationAuditLog = pgTable('notification_audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull(),
  enabled: boolean('enabled').notNull(),
  actorUserId: text('actor_user_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});
