import { createRoute } from '@tanstack/react-router';
import { adminLayoutRoute } from '../router';
import { Invite } from '@/screens/auth/invite';

export const adminInviteRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/invite',
  component: Invite,
});
