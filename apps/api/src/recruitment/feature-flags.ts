export function isRecruitmentLifecycleV2Enabled(): boolean {
  return process.env.RECRUITMENT_LIFECYCLE_V2 === 'true';
}
