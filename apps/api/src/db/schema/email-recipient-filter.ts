/**
 * Email recipient filter schema (HR-44).
 *
 * email_recipient_filter — admin-managed allow/deny list of email addresses and domains.
 * email_filter_audit_log — append-only audit trail of every add/remove (ISO 27001 A.12.4.1).
 */
import { pgTable, text, timestamp, uuid, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * One row per filter entry.
 * `pattern` is stored normalized (trimmed + lowercase).
 * `listType` is either 'whitelist' or 'blacklist'.
 * Unique index on (pattern, listType) prevents duplicates.
 */
export const emailRecipientFilter = pgTable(
  'email_recipient_filter',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    pattern: text('pattern').notNull(),
    listType: text('list_type').notNull(),
    note: text('note'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (table) => ({
    patternListTypeUnique: uniqueIndex('email_recipient_filter_pattern_list_type_unique').on(
      table.pattern,
      table.listType,
    ),
  }),
);

/**
 * Append-only audit trail. Never delete rows from this table.
 * `action` records 'add' or 'remove'.
 */
export const emailFilterAuditLog = pgTable('email_filter_audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  action: text('action').notNull(),
  pattern: text('pattern').notNull(),
  listType: text('list_type').notNull(),
  actorUserId: text('actor_user_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});
