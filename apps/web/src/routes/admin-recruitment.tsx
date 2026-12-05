import { createRoute } from '@tanstack/react-router';
import { adminLayoutRoute } from '../router';
import { AdminJobOpenings } from '@/screens/admin/recruitment/admin-job-openings';
import { AdminCandidates } from '@/screens/admin/recruitment/admin-candidates';
import { AdminCandidateDetail } from '@/screens/admin/recruitment/admin-candidate-detail';
import { AdminInterviews } from '@/screens/admin/recruitment/admin-interviews';
import { AdminInterviewFeedback } from '@/screens/admin/recruitment/admin-interview-feedback';
import { AdminPipeline } from '@/screens/admin/recruitment/admin-pipeline';
import { AdminRoundTemplates } from '@/screens/admin/recruitment/admin-round-templates';

export const adminJobOpeningsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/job-openings',
  component: AdminJobOpenings,
});

export const adminCandidatesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/candidates',
  component: AdminCandidates,
});

export const adminCandidateDetailRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/candidates/$id',
  component: AdminCandidateDetail,
});

export const adminInterviewsRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/interviews',
  component: AdminInterviews,
});

export const adminInterviewFeedbackRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/interviews/$id/feedback',
  component: AdminInterviewFeedback,
});

export const adminPipelineRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/pipeline',
  component: AdminPipeline,
});

export const adminRoundTemplatesRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/round-templates',
  component: AdminRoundTemplates,
});
