export function isRecruitmentLifecycleV2Enabled(): boolean {
  return import.meta.env.VITE_RECRUITMENT_LIFECYCLE_V2 === 'true';
}
