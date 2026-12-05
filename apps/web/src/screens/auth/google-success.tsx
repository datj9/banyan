import { useEffect } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { setAccessToken } from '@/lib/api';
import { useAuth } from '@/providers/auth';

export function GoogleSuccessScreen() {
  const { refresh } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    const hash = window.location.hash.substring(1);
    const params = new URLSearchParams(hash);
    const token = params.get('token');

    if (token) {
      setAccessToken(token);
      window.history.replaceState(null, '', window.location.pathname);
      refresh().then(() => {
        void navigate({ to: '/home' });
      });
    } else {
      void navigate({ to: '/login' });
    }
  }, [refresh, navigate]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50">
      <p className="text-sm text-neutral-500">Completing sign in…</p>
    </main>
  );
}
