import { useQuery } from '@tanstack/react-query';
import type { Lang } from '@/lib/i18n';
import { apiFetch } from '@/lib/api';

export interface ClaimCategory {
  id: string;
  code: string;
  nameEn: string;
  nameId: string;
  color: string;
  sortOrder: number;
  active: boolean;
}

export function useClaimCategories() {
  return useQuery({
    queryKey: ['admin', 'claimCategories'],
    queryFn: () => apiFetch<{ categories: ClaimCategory[] }>('/lookups/claim-categories'),
  });
}

export function nameFor(
  c: Pick<ClaimCategory, 'nameEn' | 'nameId'> | undefined,
  lang: Lang,
): string {
  if (!c) return '—';
  if (lang === 'id') return c.nameId;
  return c.nameEn;
}

export function findByCode(
  list: ClaimCategory[] | undefined,
  code: string,
): ClaimCategory | undefined {
  return list?.find((c) => c.code === code);
}
