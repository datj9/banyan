import { z } from 'zod';

export * from './enums';

export const Role = z.enum(['employee', 'manager', 'hr', 'director', 'system_admin', 'finance', 'interviewer']);
export type Role = z.infer<typeof Role>;

export const Lang = z.enum(['en', 'id', 'vi']);
export type Lang = z.infer<typeof Lang>;

export const Claim = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  category: z.string(),
  amountIdr: z.number().int().positive(),
  description: z.string().optional(),
  status: z.enum(['pending', 'hr_approved', 'approved', 'rejected']),
});
export type Claim = z.infer<typeof Claim>;

export const ClaimCreate = Claim.pick({
  category: true,
  amountIdr: true,
  description: true,
});
export type ClaimCreate = z.infer<typeof ClaimCreate>;

export const CLAIM_CATEGORIES = [
  'transportation',
  'accommodation',
  'freight_courier',
  'meal_meeting',
  'office_supply',
  'office_equipment',
  'laptop_equipment',
  'it_service',
  'marketing',
  'advertising',
  'office_comm',
  'legal',
  'other',
] as const;

export const LoginInput = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});
export type LoginInput = z.infer<typeof LoginInput>;

export const AuthTokens = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number().int(),
});
export type AuthTokens = z.infer<typeof AuthTokens>;

// ─── Recruitment / Interview management ─────────────────────────────────────

export const CandidateStage = z.enum([
  'applied',
  'screening',
  'interview',
  'offer',
  'hired',
  'rejected',
]);
export type CandidateStage = z.infer<typeof CandidateStage>;

export const InterviewType = z.enum(['phone', 'video', 'onsite']);
export type InterviewType = z.infer<typeof InterviewType>;

export const FeedbackRecommendation = z.enum(['hire', 'no_hire', 'maybe']);
export type FeedbackRecommendation = z.infer<typeof FeedbackRecommendation>;

export const Candidate = z.object({
  id: z.string().uuid(),
  fullName: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional(),
  positionApplied: z.string().min(1),
  source: z.string().optional(),
  notes: z.string().optional(),
  stage: CandidateStage,
});
export type Candidate = z.infer<typeof Candidate>;

export const CandidateCreate = Candidate.pick({
  fullName: true,
  email: true,
  phone: true,
  positionApplied: true,
  source: true,
  notes: true,
});
export type CandidateCreate = z.infer<typeof CandidateCreate>;

export const CvSummary = z.object({
  id: z.string().uuid(),
  candidateFileId: z.string().uuid(),
  candidateId: z.string().uuid(),
  keySkills: z.array(z.string()),
  experienceYears: z.number().int().nullable(),
  education: z
    .array(
      z.object({
        degree: z.string(),
        institution: z.string(),
        year: z.string().optional(),
      }),
    )
    .nullable(),
  languages: z.array(z.string()).nullable(),
  achievements: z.array(z.string()).nullable(),
  rawSummary: z.string().nullable(),
  modelUsed: z.string(),
  status: z.enum(['pending', 'completed', 'failed']),
  errorMessage: z.string().nullable(),
});
export type CvSummary = z.infer<typeof CvSummary>;

export const Interview = z.object({
  id: z.string().uuid(),
  candidateId: z.string().uuid(),
  scheduledAt: z.string(),
  durationMinutes: z.number().int().positive(),
  interviewType: InterviewType,
  location: z.string().optional(),
  notes: z.string().optional(),
});
export type Interview = z.infer<typeof Interview>;

export const InterviewCreate = Interview.omit({ id: true });
export type InterviewCreate = z.infer<typeof InterviewCreate>;

export const InterviewFeedback = z.object({
  id: z.string().uuid(),
  interviewId: z.string().uuid(),
  interviewerUserId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  strengths: z.string().optional(),
  weaknesses: z.string().optional(),
  recommendation: FeedbackRecommendation,
  comments: z.string().optional(),
});
export type InterviewFeedback = z.infer<typeof InterviewFeedback>;

export const InterviewFeedbackSubmit = InterviewFeedback.pick({
  rating: true,
  strengths: true,
  weaknesses: true,
  recommendation: true,
  comments: true,
});
export type InterviewFeedbackSubmit = z.infer<typeof InterviewFeedbackSubmit>;

export type { RouteGroup, RouteEntry, RouteKey, AppRole } from './routes';
export { ROUTE_CATALOG, CATALOG_KEY_SET, DEFAULT_ROLE_ROUTES } from './routes';

// API response types
export * from './api-responses';
