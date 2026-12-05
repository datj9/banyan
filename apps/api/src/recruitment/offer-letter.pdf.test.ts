/**
 * Smoke tests for the offer-letter PDF renderer. We can't easily extract
 * rendered text from the binary (pdfkit uses its own font encoding), so we
 * cover what we can: PDF magic, non-trivial size, and a smaller body when
 * the optional bonus row is omitted.
 */
import { describe, it, expect } from 'vitest';
import { renderOfferLetterPdf } from '@/recruitment/offer-letter.pdf';

describe('renderOfferLetterPdf', () => {
  it('produces a valid PDF buffer', async () => {
    const buf = await renderOfferLetterPdf({
      candidateFullName: 'Jane Doe',
      positionApplied: 'Senior Engineer',
      salaryAmount: 120_000_000,
      salaryCurrency: 'IDR',
      bonusAmount: 10_000_000,
      startDate: '2026-06-01',
      companyName: 'Acme',
    });
    expect(buf.length).toBeGreaterThan(2_000);
    expect(buf.subarray(0, 4).toString('latin1')).toBe('%PDF');
    // PDF should terminate with the EOF marker
    expect(buf.subarray(buf.length - 6).toString('latin1')).toContain('%%EOF');
  });

  it('renders a smaller PDF when the bonus row is omitted', async () => {
    const withBonus = await renderOfferLetterPdf({
      candidateFullName: 'Alice Smith',
      positionApplied: 'Backend Engineer',
      salaryAmount: 80_000_000,
      salaryCurrency: 'IDR',
      bonusAmount: 5_000_000,
      startDate: '2026-07-15',
    });
    const withoutBonus = await renderOfferLetterPdf({
      candidateFullName: 'Alice Smith',
      positionApplied: 'Backend Engineer',
      salaryAmount: 80_000_000,
      salaryCurrency: 'IDR',
      bonusAmount: null,
      startDate: '2026-07-15',
    });
    expect(withoutBonus.length).toBeLessThan(withBonus.length);
  });
});
