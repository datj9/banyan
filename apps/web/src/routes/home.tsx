import { createRoute, redirect } from '@tanstack/react-router';
import { appLayoutRoute } from '../router';
import { HomeScreen } from '@/screens/employee/home';

export const indexRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/home' });
  },
});

export const homeRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/home',
  component: HomeScreen,
});
