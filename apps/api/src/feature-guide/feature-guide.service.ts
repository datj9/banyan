import { Injectable } from '@nestjs/common';
import type { AppRole } from '@/hr/roles.decorator';
import { PermissionsService } from '@/permissions/permissions.service';
import {
  FEATURE_CATALOG,
  type FeatureCatalog,
  type FeatureEntry,
} from '@/feature-guide/feature-catalog';

export interface BuildPromptInput {
  /** The user's primary role plus any additional / extended roles. */
  effectiveRoles: AppRole[];
  /** Route key of the screen the user is currently on. Optional. */
  currentRouteKey?: string;
}

export interface BuiltPrompt {
  systemPrompt: string;
  accessibleRouteKeys: string[];
  scopedCatalog: FeatureCatalog;
}

const ROLE_LABEL: Record<AppRole, string> = {
  employee: 'Employee',
  manager: 'Manager',
  hr: 'HR',
  director: 'Director',
  system_admin: 'System Administrator',
  finance: 'Finance',
  interviewer: 'Interviewer',
};

@Injectable()
export class FeatureGuideService {
  constructor(private readonly permissions: PermissionsService) {}

  /**
   * Compute the set of route keys the user can actually reach by unioning the
   * routes granted to each of their effective roles. This is the *hard scope*
   * the LLM is bounded by.
   */
  resolveAccessibleRouteKeys(effectiveRoles: AppRole[]): string[] {
    const combined = new Set<string>();
    for (const role of effectiveRoles) {
      for (const key of this.permissions.getRoutesForRole(role)) {
        combined.add(key);
      }
    }
    return Array.from(combined).sort();
  }

  /**
   * Filter the master catalog down to features the user has access to.
   * Catalog entries without a matching accessible route are dropped — the LLM
   * never sees them, so it cannot mention features the user can't use.
   */
  scopeCatalog(accessibleRouteKeys: string[]): FeatureCatalog {
    const accessible = new Set(accessibleRouteKeys);
    const scoped: Record<string, FeatureEntry> = {};
    for (const [key, entry] of Object.entries(FEATURE_CATALOG)) {
      if (accessible.has(key)) {
        scoped[key] = entry;
      }
    }
    return scoped;
  }

  buildPrompt(input: BuildPromptInput): BuiltPrompt {
    const accessibleRouteKeys = this.resolveAccessibleRouteKeys(input.effectiveRoles);
    const scopedCatalog = this.scopeCatalog(accessibleRouteKeys);

    const roleLabels = input.effectiveRoles.map((role) => ROLE_LABEL[role] ?? role).join(', ');

    const currentEntry = input.currentRouteKey ? scopedCatalog[input.currentRouteKey] : undefined;

    const catalogSection = this.renderCatalog(scopedCatalog);
    const currentSection = currentEntry
      ? `The user is currently on the "${currentEntry.title}" screen (${input.currentRouteKey}). Prefer to ground your answer there when relevant.`
      : 'The user has not specified which screen they are on.';

    const hasLeaveNew = accessibleRouteKeys.includes('leave.new');
    const hasReimbursementNew = accessibleRouteKeys.includes('reimbursement.new');
    const hasTravelNew = accessibleRouteKeys.includes('travel.new');
    const actionSection = this.buildActionSection(hasLeaveNew, hasReimbursementNew, hasTravelNew);

    const systemPrompt = `You are the in-app feature guide for the HR portal.

Your job is to help this specific user understand and use the features they can actually access — nothing more.

User profile:
- Roles: ${roleLabels}
- ${currentSection}

Strict rules:
1. Only describe features listed below. Never invent, infer, or suggest features that are not in this list — even if a similar feature exists elsewhere in the product.
2. If the user asks about something not in the list, say plainly: "That feature isn't available to your role." Do not speculate about how it might work.
3. Be concrete: refer to the specific screen names, buttons, and steps from the catalog.
4. Be concise. Use short numbered steps when explaining how to do something.
5. Never claim an action has been submitted until the user clicks Submit on an action card and the server confirms it. Chat may only propose actions.
6. When helping with reimbursement, leave, or business travel requests, acknowledge attachment handling. Chat cannot upload files directly. Tell the user where uploads happen in the product: reimbursement receipts are uploaded/scanned on New reimbursement, leave supporting files attach on New leave request, and business travel receipts are added as expense lines after an approved trip has ended.

Features available to this user:
${catalogSection}
${actionSection}`;

    return { systemPrompt, accessibleRouteKeys, scopedCatalog };
  }

  private buildActionSection(
    hasLeaveNew: boolean,
    hasReimbursementNew: boolean,
    hasTravelNew: boolean,
  ): string {
    if (!hasLeaveNew && !hasReimbursementNew && !hasTravelNew) {
      return '';
    }

    const parts: string[] = [
      '\nSelf-service action proposals:',
      'When the user explicitly asks to submit a leave request, reimbursement claim, or business travel request, collect required fields and emit exactly one ACTION line on its own line with no surrounding prose. The server submits only after the user clicks Submit on the action card.',
      'If required fields are missing, ask for them first. Do not emit ACTION with missing required fields unless you are summarizing the missing fields and the user cannot submit yet.',
      'For any leave, reimbursement, or travel ACTION, include a short acknowledgement in normal prose before the ACTION line that uploads must be completed in the relevant screen because chat cannot attach files.',
      'Never include employeeId, status, workflowInstanceId, submittedBy, approverId, approval fields, rawOcrText, ocrConfidence, ocrSource, requiresReview, or other ownership/workflow override fields.',
    ];

    if (hasLeaveNew) {
      parts.push(
        'For leave.new, required fields are leaveType, startDate, endDate. Example: ACTION:{"type":"agent_action","actionId":"leave-YYYYMMDD-1","kind":"create_leave","title":"Review leave request","summary":"Annual leave from 2026-06-03 to 2026-06-04","routeAfterSuccess":"/leave","fields":{"leaveType":"annual","startDate":"2026-06-03","endDate":"2026-06-04","reason":"..."},"missingFields":[]}',
      );
    }

    if (hasReimbursementNew) {
      parts.push(
        'For reimbursement.new, required fields are category, amountIdr. Example: ACTION:{"type":"agent_action","actionId":"reimbursement-YYYYMMDD-1","kind":"create_reimbursement","title":"Review reimbursement claim","summary":"Meals reimbursement for 120000","routeAfterSuccess":"/reimbursement","fields":{"category":"meals","amountIdr":120000,"description":"..."},"missingFields":[]}',
      );
    }

    if (hasTravelNew) {
      parts.push(
        'For travel.new, required fields are destination, startDate, endDate. Supported breakdown categories include per_diem, personal_vehicle, transportation, accommodation, meals, communication, registration, entertainment, visa, insurance, other. Example: ACTION:{"type":"agent_action","actionId":"travel-YYYYMMDD-1","kind":"create_travel","title":"Review travel request","summary":"Travel to Singapore from 2026-07-01 to 2026-07-04","routeAfterSuccess":"/travel","fields":{"destination":"Singapore","startDate":"2026-07-01","endDate":"2026-07-04","purpose":"..."},"missingFields":[]}',
      );
    }

    return parts.join('\n');
  }

  private renderCatalog(catalog: FeatureCatalog): string {
    const entries = Object.entries(catalog);
    if (entries.length === 0) {
      return '(none — this user has no accessible features in the catalog)';
    }
    return entries.map(([key, entry]) => this.renderEntry(key, entry)).join('\n\n');
  }

  private renderEntry(key: string, entry: FeatureEntry): string {
    const lines: string[] = [
      `### ${entry.title}  [${key}]`,
      entry.summary,
      'How to use:',
      ...entry.howTo.map((step, index) => `  ${index + 1}. ${step}`),
    ];
    if (entry.gotchas && entry.gotchas.length > 0) {
      lines.push('Gotchas:');
      for (const gotcha of entry.gotchas) {
        lines.push(`  - ${gotcha}`);
      }
    }
    return lines.join('\n');
  }
}
