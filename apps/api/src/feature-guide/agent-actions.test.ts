import { describe, expect, it } from 'vitest';
import { parseStreamLine } from '@/feature-guide/feature-guide.controller';
import { MAX_ACTION_LINE_LENGTH } from '@/feature-guide/agent-actions';

describe('agent action stream parsing', () => {
  it('parses valid ACTION JSON as an action event', () => {
    const result = parseStreamLine(
      'ACTION:{"type":"agent_action","actionId":"a1","kind":"create_leave","title":"Review leave request","summary":"Annual leave","routeAfterSuccess":"/leave","fields":{"leaveType":"annual","startDate":"2026-06-03","endDate":"2026-06-04"},"missingFields":[]}\n',
    );

    expect(result.type).toBe('action');
    expect(result).toEqual({
      type: 'action',
      data: {
        type: 'agent_action',
        actionId: 'a1',
        kind: 'create_leave',
        title: 'Review leave request',
        summary: 'Annual leave',
        routeAfterSuccess: '/leave',
        fields: {
          leaveType: 'annual',
          startDate: '2026-06-03',
          endDate: '2026-06-04',
        },
        missingFields: [],
      },
    });
  });

  it('falls back to delta for malformed ACTION JSON', () => {
    const line = 'ACTION:{bad json}\n';
    expect(parseStreamLine(line)).toEqual({ type: 'delta', text: line });
  });

  it('falls back to delta for an oversized ACTION line', () => {
    const padding = 'x'.repeat(MAX_ACTION_LINE_LENGTH + 1);
    const line = `ACTION:{"type":"agent_action","summary":"${padding}"}\n`;
    expect(parseStreamLine(line)).toEqual({ type: 'delta', text: line });
  });
});
