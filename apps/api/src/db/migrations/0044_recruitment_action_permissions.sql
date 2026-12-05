-- Grant HR explicit action-level permissions for HR-18 recruitment lifecycle mutations.
-- system_admin bypasses RoutePermissionGuard, but receives the same rows for permission-matrix visibility.
INSERT INTO role_route_permissions (role, route_key)
VALUES
  ('hr', 'recruitment.candidate.moveToInterviewing'),
  ('hr', 'recruitment.candidate.scheduleRound'),
  ('hr', 'recruitment.candidate.sendOffer'),
  ('hr', 'recruitment.candidate.acceptOffer'),
  ('hr', 'recruitment.candidate.declineOffer'),
  ('hr', 'recruitment.candidate.reject'),
  ('hr', 'recruitment.candidate.withdraw'),
  ('hr', 'recruitment.candidate.createEmployeeDraft'),
  ('hr', 'recruitment.employee.captureEmployment'),
  ('hr', 'recruitment.employee.capturePayroll'),
  ('hr', 'recruitment.employee.activate'),
  ('system_admin', 'recruitment.candidate.moveToInterviewing'),
  ('system_admin', 'recruitment.candidate.scheduleRound'),
  ('system_admin', 'recruitment.candidate.sendOffer'),
  ('system_admin', 'recruitment.candidate.acceptOffer'),
  ('system_admin', 'recruitment.candidate.declineOffer'),
  ('system_admin', 'recruitment.candidate.reject'),
  ('system_admin', 'recruitment.candidate.withdraw'),
  ('system_admin', 'recruitment.candidate.createEmployeeDraft'),
  ('system_admin', 'recruitment.employee.captureEmployment'),
  ('system_admin', 'recruitment.employee.capturePayroll'),
  ('system_admin', 'recruitment.employee.activate')
ON CONFLICT (role, route_key) DO NOTHING;
