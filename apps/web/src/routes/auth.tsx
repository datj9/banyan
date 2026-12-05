import { createRoute, redirect } from '@tanstack/react-router';
import { rootRoute } from '../router';
import { LoginScreen } from '@/screens/auth/login';
import { GoogleSuccessScreen } from '@/screens/auth/google-success';

export const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  beforeLoad: ({ context }) => {
    if (context.auth.user) throw redirect({ to: '/home' });
  },
  component: LoginScreen,
});

export const googleSuccessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/auth/google/success',
  component: GoogleSuccessScreen,
});
