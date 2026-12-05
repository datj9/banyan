// data.jsx — sample data for the HR portal

const CLAIM_CATEGORIES = [
  { id: 'transport', key: 'catTransport', icon: 'car' },
  { id: 'accom', key: 'catAccom', icon: 'bed' },
  { id: 'meal', key: 'catMeal', icon: 'meal' },
  { id: 'office', key: 'catOffice', icon: 'supplies' },
  { id: 'comm', key: 'catComm', icon: 'wifi' },
  { id: 'other', key: 'catOther', icon: 'dots' },
];

const COST_CENTERS = ['Data', 'Finance', 'Legal Compliance', 'Sales', 'Marketing', 'Product', 'Operations', 'General'];

const LEAVE_TYPES = [
  { id: 'annual', label: { en: 'Annual leave', id: 'Cuti tahunan', vi: 'Phép năm' }, balance: 9, used: 3, total: 12 },
  { id: 'sick_doc', label: { en: "Sick (w/ doctor's note)", id: 'Sakit (dengan surat dokter)', vi: 'Ốm (có giấy bác sĩ)' }, balance: 2, used: 0, total: 2 },
  { id: 'sick', label: { en: 'Sick (no note)', id: 'Sakit (tanpa surat)', vi: 'Ốm (không giấy)' }, balance: 1, used: 0, total: 1 },
  { id: 'marriage', label: { en: 'Marriage leave', id: 'Cuti menikah', vi: 'Nghỉ cưới' }, balance: 3, used: 0, total: 3 },
  { id: 'bereave', label: { en: 'Bereavement', id: 'Duka cita', vi: 'Tang chế' }, balance: 2, used: 0, total: 2 },
];

// Sample reimbursements for the current user
const MY_CLAIMS = [
  { id: 'RMB-0421', category: 'transport', amount: 185000, date: 'Apr 15, 2026', merchant: 'Bluebird (GRAB-BLUE-2839)', status: 'pending', approver: 'Sam Rivera', desc: 'Client visit — PT. Acme → Sudirman' },
  { id: 'RMB-0418', category: 'meal', amount: 650000, date: 'Apr 12, 2026', merchant: 'Sushi Tei Plaza Senayan', status: 'approved', approver: 'Ilya Kravtsov', desc: 'Partner dinner — Q2 planning' },
  { id: 'RMB-0412', category: 'comm', amount: 320000, date: 'Apr 5, 2026', merchant: 'Telkomsel postpaid', status: 'approved', approver: 'Sam Rivera', desc: 'Monthly work mobile plan' },
  { id: 'RMB-0408', category: 'office', amount: 1240000, date: 'Apr 2, 2026', merchant: 'Tokopedia — Logitech MX', status: 'rejected', approver: 'Sam Rivera', desc: 'Replacement mouse — reject: request via IT form' },
];

// Approvals queue for manager
const APPROVAL_QUEUE = [
  { id: 'RMB-0441', type: 'reimbursement', employee: 'Rina Wijaya', role: 'Associate · Sales', amount: 420000, date: 'Apr 17', desc: 'Grab to client meeting', category: 'transport' },
  { id: 'LVE-0088', type: 'leave', employee: 'Ahmad Fauzi', role: 'Executive · Product', days: 3, date: 'Apr 22 – Apr 24', desc: 'Annual leave — family trip' },
  { id: 'TRV-0017', type: 'travel', employee: 'Maria Santos', role: 'People Partner', days: 4, date: 'Apr 28 – May 1', desc: 'Hanoi — recruiting & onboarding' },
  { id: 'RMB-0440', type: 'reimbursement', employee: 'Putri Handayani', role: 'Manager · Marketing', amount: 2850000, date: 'Apr 17', desc: 'Campaign dinner — 8 pax', category: 'meal' },
  { id: 'RMB-0439', type: 'reimbursement', employee: 'Kevin Tanoto', role: 'Executive · Data', amount: 185000, date: 'Apr 16', desc: 'Taxi after late deploy', category: 'transport' },
];

const RECENT_ACTIVITY = [
  { id: 1, kind: 'leave_approved', text: 'Leave request approved', sub: 'Apr 22 – 24 · 3 days', time: '2h ago' },
  { id: 2, kind: 'claim_submitted', text: 'Reimbursement submitted', sub: 'RMB-0421 · IDR 185,000', time: '5h ago' },
  { id: 3, kind: 'payslip', text: 'March payslip available', sub: 'Net IDR 18,450,000', time: 'Apr 1' },
];

// Admin overview
const ADMIN_STATS = {
  headcount: 104,
  onLeaveToday: 6,
  pendingClaims: 23,
  pendingLeave: 8,
  payrollNext: 'Apr 25',
  payrollStatus: 'ready',
};

const TEAM_MEMBERS = [
  { name: 'Rina Wijaya', role: 'Associate · Sales', status: 'working', avatar: 'RW' },
  { name: 'Ahmad Fauzi', role: 'Executive · Product', status: 'leave', avatar: 'AF' },
  { name: 'Kevin Tanoto', role: 'Executive · Data', status: 'working', avatar: 'KT' },
  { name: 'Putri Handayani', role: 'Manager · Marketing', status: 'travel', avatar: 'PH' },
  { name: 'Dewi Lestari', role: 'Associate · Operations', status: 'working', avatar: 'DL' },
  { name: 'Bagus Pratama', role: 'Senior · Finance', status: 'working', avatar: 'BP' },
];

// current user
const ME = {
  name: 'Alex Morgan',
  role: 'C&B and L&D Specialist',
  dept: 'People Ops',
  avatar: 'ZI',
  employeeId: 'RKS-0147',
  email: 'alex@example.com',
  manager: 'Sam Rivera',
  costCenter: 'General',
};

// payslip
const PAYSLIP = {
  period: 'March 2026',
  netPay: 18450000,
  earnings: [
    { key: 'basicSalary', amount: 22000000 },
    { key: 'overtime', amount: 0 },
    { key: 'incentive', amount: 1500000 },
  ],
  deductions: [
    { key: 'bpjsEmp', amount: 440000 },
    { key: 'bpjsHealth', amount: 120000 },
    { key: 'incomeTax', amount: 4490000 },
  ],
};

Object.assign(window, {
  CLAIM_CATEGORIES, COST_CENTERS, LEAVE_TYPES, MY_CLAIMS, APPROVAL_QUEUE,
  RECENT_ACTIVITY, ADMIN_STATS, TEAM_MEMBERS, ME, PAYSLIP,
});
