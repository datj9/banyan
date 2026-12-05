import { describe, it, expect } from 'vitest';
import { renderRejectLetterPdf } from '@/recruitment/reject-letter.pdf';

describe('renderRejectLetterPdf', () => {
  it('produces a valid PDF buffer with PDF magic + EOF', async () => {
    const buf = await renderRejectLetterPdf({
      candidateFullName: 'Jane Doe',
      positionApplied: 'Senior Engineer',
      companyName: 'Acme',
    });
    expect(buf.length).toBeGreaterThan(1_000);
    expect(buf.subarray(0, 4).toString('latin1')).toBe('%PDF');
    expect(buf.subarray(buf.length - 6).toString('latin1')).toContain('%%EOF');
  });

  it('renders with default signatory when none provided', async () => {
    const buf = await renderRejectLetterPdf({
      candidateFullName: 'Alice Smith',
      positionApplied: 'Backend Engineer',
    });
    expect(buf.length).toBeGreaterThan(1_000);
  });
});
