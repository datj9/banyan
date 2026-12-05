/**
 * EmailRecipientFilterService — admin-managed email allow/deny list (HR-44).
 *
 * Gate: every outbound email is filtered through this service.
 * - Whitelist non-empty → only matching addresses may be emailed (allow-list mode).
 * - Blacklist → never email a matching address.
 * - Blacklist wins: a match on the blacklist suppresses even if whitelisted.
 * - Fail-closed: if the DB query throws, ALL addresses are treated as blocked.
 *
 * Matching: case-insensitive; pattern matches full address OR a domain
 * (`@domain` or bare `domain` → matches any `*@domain`).
 *
 * Every add/remove is audit-logged (ISO 27001 A.12.4.1).
 */
import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '@/db/db.module';
import { emailRecipientFilter, emailFilterAuditLog } from '@/db/schema';

export type ListType = 'whitelist' | 'blacklist';

export interface FilterEntry {
  id: string;
  pattern: string;
  listType: ListType;
  note: string | null;
  createdBy: string;
  createdAt: Date;
}

export interface FilterListResult {
  whitelist: FilterEntry[];
  blacklist: FilterEntry[];
}

export interface FilterRecipientsResult {
  allowed: string[];
  blocked: string[];
}

const VALID_LIST_TYPES: ReadonlySet<string> = new Set<ListType>(['whitelist', 'blacklist']);

@Injectable()
export class EmailRecipientFilterService {
  private readonly logger = new Logger(EmailRecipientFilterService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Normalizes a raw pattern: trim + lowercase.
   * Accepts: `alice@x.com`, `@x.com`, `x.com`.
   */
  static normalizePattern(raw: string): string {
    return raw.trim().toLowerCase();
  }

  /**
   * Pure matcher: returns true if `address` matches `pattern`.
   * - If pattern has no local part (no `@`, OR starts with `@`):
   *   domain pattern → matches when address domain equals it (strip leading `@`).
   * - Otherwise: exact full-address match.
   * Both address and pattern are normalized before comparison.
   */
  static matches(address: string, pattern: string): boolean {
    const normalizedAddress = EmailRecipientFilterService.normalizePattern(address);
    const normalizedPattern = EmailRecipientFilterService.normalizePattern(pattern);

    if (!normalizedAddress || !normalizedPattern) return false;

    const isDomainPattern = !normalizedPattern.includes('@') || normalizedPattern.startsWith('@');

    if (isDomainPattern) {
      const domainToMatch = normalizedPattern.startsWith('@')
        ? normalizedPattern.slice(1)
        : normalizedPattern;
      const atIndex = normalizedAddress.lastIndexOf('@');
      if (atIndex === -1) return false;
      const addressDomain = normalizedAddress.slice(atIndex + 1);
      return addressDomain === domainToMatch;
    }

    return normalizedAddress === normalizedPattern;
  }

  /**
   * Loads all filter rows from the DB (both whitelist and blacklist).
   * Internal helper — exposed for testing via spy.
   */
  private async listAll(): Promise<FilterEntry[]> {
    const rows = await this.db.select().from(emailRecipientFilter);
    return rows as unknown as FilterEntry[];
  }

  /**
   * Filters a list of recipient addresses.
   *
   * Returns `{ allowed, blocked }` based on whitelist/blacklist rules.
   * Fail-closed: if the DB query throws, ALL addresses are blocked.
   */
  async filterRecipients(addresses: string[]): Promise<FilterRecipientsResult> {
    let allEntries: FilterEntry[];

    try {
      allEntries = await this.listAll();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        { event: 'email_filter_db_error', message },
        'email filter DB error — failing closed',
      );
      return { allowed: [], blocked: [...addresses] };
    }

    const whitelistPatterns = allEntries
      .filter((entry) => entry.listType === 'whitelist')
      .map((entry) => entry.pattern);

    const blacklistPatterns = allEntries
      .filter((entry) => entry.listType === 'blacklist')
      .map((entry) => entry.pattern);

    const hasWhitelist = whitelistPatterns.length > 0;

    const allowed: string[] = [];
    const blocked: string[] = [];

    for (const address of addresses) {
      const isBlacklisted = blacklistPatterns.some((pattern) =>
        EmailRecipientFilterService.matches(address, pattern),
      );

      if (isBlacklisted) {
        blocked.push(address);
        continue;
      }

      if (hasWhitelist) {
        const isWhitelisted = whitelistPatterns.some((pattern) =>
          EmailRecipientFilterService.matches(address, pattern),
        );
        if (isWhitelisted) {
          allowed.push(address);
        } else {
          blocked.push(address);
        }
      } else {
        allowed.push(address);
      }
    }

    return { allowed, blocked };
  }

  /**
   * Adds a new filter entry.
   * Normalizes the pattern before storing.
   * Throws ConflictException (409) if (pattern, listType) already exists.
   * Audit-logs the addition atomically (ISO 27001 A.12.4.1).
   */
  async addEntry(
    rawPattern: string,
    listType: ListType,
    actorUserId: string,
    note?: string,
  ): Promise<FilterEntry> {
    if (!VALID_LIST_TYPES.has(listType)) {
      throw new BadRequestException(`invalid list type: '${listType}'`);
    }

    const normalizedPattern = EmailRecipientFilterService.normalizePattern(rawPattern);

    let inserted: FilterEntry;

    try {
      inserted = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(emailRecipientFilter)
          .values({
            pattern: normalizedPattern,
            listType,
            createdBy: actorUserId,
            note: note ?? null,
          })
          .returning();

        await tx.insert(emailFilterAuditLog).values({
          action: 'add',
          pattern: normalizedPattern,
          listType,
          actorUserId,
        });

        return row as unknown as FilterEntry;
      });
    } catch (error: unknown) {
      const pgError = error as { code?: string };
      if (pgError.code === '23505') {
        throw new ConflictException(`pattern already exists in ${listType}`);
      }
      throw error;
    }

    this.logger.log({
      event: 'email_filter_added',
      pattern: normalizedPattern,
      listType,
      actorUserId,
    });

    return inserted;
  }

  /**
   * Removes a filter entry by ID.
   * Audit-logs the removal atomically (ISO 27001 A.12.4.1).
   */
  async removeEntry(id: string, actorUserId: string): Promise<void> {
    const [existing] = await this.db
      .select()
      .from(emailRecipientFilter)
      .where(eq(emailRecipientFilter.id, id))
      .limit(1);

    if (!existing) {
      throw new BadRequestException(`email filter entry not found: '${id}'`);
    }

    const entry = existing as unknown as FilterEntry;

    await this.db.transaction(async (tx) => {
      await tx.delete(emailRecipientFilter).where(eq(emailRecipientFilter.id, id));

      await tx.insert(emailFilterAuditLog).values({
        action: 'remove',
        pattern: entry.pattern,
        listType: entry.listType,
        actorUserId,
      });
    });

    this.logger.log({
      event: 'email_filter_removed',
      id,
      pattern: entry.pattern,
      listType: entry.listType,
      actorUserId,
    });
  }

  /**
   * Returns all filter entries grouped by list type.
   */
  async list(): Promise<FilterListResult> {
    const rows = await this.db.select().from(emailRecipientFilter);
    const allEntries = rows as unknown as FilterEntry[];

    const whitelist = allEntries.filter((entry) => entry.listType === 'whitelist');
    const blacklist = allEntries.filter((entry) => entry.listType === 'blacklist');

    return { whitelist, blacklist };
  }
}
