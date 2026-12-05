import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsObject, IsString, MaxLength } from 'class-validator';

/** Upper bound on a single ACTION: stream line before we refuse to parse it. */
export const MAX_ACTION_LINE_LENGTH = 8_000;

export const AGENT_ACTION_KINDS = [
  'create_leave',
  'create_reimbursement',
  'create_travel',
] as const;

export type AgentActionKind = (typeof AGENT_ACTION_KINDS)[number];

export const ACTION_ROUTE_KEYS: Record<AgentActionKind, string> = {
  create_leave: 'leave.new',
  create_reimbursement: 'reimbursement.new',
  create_travel: 'travel.new',
};

export const ACTION_SUCCESS_ROUTES: Record<AgentActionKind, '/leave' | '/reimbursement' | '/travel'> = {
  create_leave: '/leave',
  create_reimbursement: '/reimbursement',
  create_travel: '/travel',
};

export interface AgentActionDraft {
  type: 'agent_action';
  actionId: string;
  kind: AgentActionKind;
  title: string;
  summary: string;
  routeAfterSuccess: '/leave' | '/reimbursement' | '/travel';
  fields: Record<string, unknown>;
  missingFields: string[];
  warnings?: string[];
}

export class ExecuteAgentActionDto {
  @ApiProperty({ enum: AGENT_ACTION_KINDS })
  @IsString()
  @IsIn(AGENT_ACTION_KINDS as unknown as string[])
  kind!: AgentActionKind;

  @ApiProperty({ type: Object })
  @IsObject()
  fields!: Record<string, unknown>;

  @ApiProperty({
    description:
      'Stable client-generated id for this action draft. Used to dedupe repeated submits of the same proposal.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  clientActionId!: string;
}

export interface ExecuteAgentActionResponse {
  ok: true;
  kind: AgentActionKind;
  entityId: string;
  status: string;
  message: string;
  route: '/leave' | '/reimbursement' | '/travel';
}

export type StreamLineParseResult =
  | { type: 'prefill'; data: object }
  | { type: 'action'; data: AgentActionDraft }
  | { type: 'delta'; text: string };

export function parseAgentActionLine(line: string): AgentActionDraft | null {
  if (line.length > MAX_ACTION_LINE_LENGTH) return null;
  const trimmed = line.trimStart();
  if (!trimmed.startsWith('ACTION:')) return null;

  try {
    const parsed = JSON.parse(trimmed.slice('ACTION:'.length)) as Partial<AgentActionDraft>;
    if (
      parsed.type !== 'agent_action' ||
      typeof parsed.actionId !== 'string' ||
      !AGENT_ACTION_KINDS.includes(parsed.kind as AgentActionKind) ||
      typeof parsed.title !== 'string' ||
      typeof parsed.summary !== 'string' ||
      !['/leave', '/reimbursement', '/travel'].includes(parsed.routeAfterSuccess ?? '') ||
      parsed.fields == null ||
      typeof parsed.fields !== 'object' ||
      Array.isArray(parsed.fields) ||
      !Array.isArray(parsed.missingFields)
    ) {
      return null;
    }
    return parsed as AgentActionDraft;
  } catch {
    return null;
  }
}
