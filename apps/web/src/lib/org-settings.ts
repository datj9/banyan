import { useQuery } from '@tanstack/react-query';

interface OrgSettings {
  companyName: string;
  logoUrl: string | null;
  allowGoogleLogin: boolean;
  googleLoginUrl: string | null;
}

// Uses plain fetch (not apiFetch) because this is needed on the login page
// BEFORE the user has a JWT token.
export function useOrgSettings() {
  return useQuery({
    queryKey: ['org', 'settings'],
    queryFn: async (): Promise<OrgSettings> => {
      const res = await fetch('/api/org/settings');
      if (!res.ok)
        return {
          companyName: 'Your Company',
          logoUrl: null,
          allowGoogleLogin: false,
          googleLoginUrl: null,
        };
      return res.json();
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}
