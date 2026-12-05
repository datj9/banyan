import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Receipt,
  Calendar,
  Plane,
  ChevronRight,
  ChevronLeft,
  Check,
  X,
  Inbox,
  AlertTriangle,
  MessageSquare,
  Layers,
  History,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatAmount } from '@/lib/currency';
import { formatDate, useDateFormat } from '@/lib/date-format';
import { useT, useViewMode } from '@/providers/ui-prefs';
import { useAuth } from '@/providers/auth';
import { mapBackendRole, isAdminRole } from '@/components/app-shell';
import {
  UnassignedApprovalsPanel,
  useUnassignedCount,
} from '@/components/unassigned-approvals-panel';
import { ReceiptsList, type ApiReceiptFile } from '@/components/reimbursement/receipts-list';
import { getUserMessage } from '@/lib/errors';

interface Pending {
  id: string;
  requestType: 'reimbursement' | 'leave' | 'travel' | string;
  subjectId: string;
  templateId: string;
  currentStepOrder: number;
  createdAt: string;
  subjectLabel: string;
  subjectAmount: number | null;
  subjectCurrency: string | null;
  submitterName: string | null;
}

type ApprovalTab = 'mine' | 'history' | 'attention' | 'all';
type ApprovalRequestType = 'leave' | 'reimbursement' | 'travel';
type DecisionFilter = 'approved' | 'rejected' | 'change_requested';

interface DecisionHistoryItem extends Pending {
  decisionId: string;
  stepOrder: number;
  decision: DecisionFilter;
  comment: string | null;
  decidedAt: string;
  workflowStatus: string;
}

function decisionClassName(decision: DecisionFilter): string {
  if (decision === 'approved') return 'bg-success-bg text-success';
  if (decision === 'rejected') return 'bg-danger-bg text-danger';
  return 'bg-amber-bg text-amber';
}

export function ApprovalInbox() {
  const t = useT();
  const dateFormat = useDateFormat();
  const viewMode = useViewMode();
  const { user, hasRoute } = useAuth();
  const role = user ? mapBackendRole(user.role) : 'employee';
  const extraRoles = user?.extraRoles?.map(mapBackendRole);
  const isAdmin = isAdminRole(role, extraRoles);
  const canApprove = hasRoute('approvals');
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<ApprovalTab>('mine');
  const [allCategory, setAllCategory] = useState<ApprovalRequestType>('leave');
  const [allPages, setAllPages] = useState<Record<ApprovalRequestType, number>>({
    leave: 1,
    reimbursement: 1,
    travel: 1,
  });
  const [historyCategory, setHistoryCategory] = useState<ApprovalRequestType | 'all'>('all');
  const [historyDecision, setHistoryDecision] = useState<DecisionFilter | 'all'>('all');
  const [historyPage, setHistoryPage] = useState(1);
  const { data, isLoading, error } = useQuery({
    queryKey: ['workflow', 'pending'],
    queryFn: () => apiFetch<{ pending: Pending[] }>('/workflow/pending'),
    enabled: canApprove,
  });
  const all = data?.pending ?? [];
  const allPage = allPages[allCategory];
  const {
    data: adminAllData,
    isLoading: adminAllLoading,
    error: adminAllError,
  } = useQuery({
    queryKey: ['workflow', 'admin', 'pending', allCategory, allPage],
    queryFn: () =>
      apiFetch<{
        pending: Pending[];
        pagination: { page: number; pageSize: number; total: number; totalPages: number };
      }>(`/workflow/admin/pending?type=${allCategory}&page=${allPage}&pageSize=10`),
    enabled: isAdmin && tab === 'all',
  });
  const adminAll = adminAllData?.pending ?? [];
  const adminPagination = adminAllData?.pagination ?? {
    page: allPage,
    pageSize: 10,
    total: 0,
    totalPages: 1,
  };
  const {
    data: historyData,
    isLoading: historyLoading,
    error: historyError,
  } = useQuery({
    queryKey: ['workflow', 'my-decisions', historyCategory, historyDecision, historyPage],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(historyPage),
        pageSize: '10',
      });
      if (historyCategory !== 'all') params.set('type', historyCategory);
      if (historyDecision !== 'all') params.set('decision', historyDecision);
      return apiFetch<{
        decisions: DecisionHistoryItem[];
        pagination: { page: number; pageSize: number; total: number; totalPages: number };
      }>(`/workflow/my-decisions?${params.toString()}`);
    },
    enabled: canApprove && tab === 'history',
  });
  const historyItems = historyData?.decisions ?? [];
  const historyPagination = historyData?.pagination ?? {
    page: historyPage,
    pageSize: 10,
    total: 0,
    totalPages: 1,
  };
  const listVisible = tab === 'mine';
  const activeItems = tab === 'all' ? adminAll : all;
  const activeLoading = tab === 'all' ? adminAllLoading : isLoading;
  const activeError = tab === 'all' ? adminAllError : error;
  const attentionCount = useUnassignedCount(isAdmin);

  if (openId) return <Decision instanceId={openId} onBack={() => setOpenId(null)} />;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold tracking-tight text-green-700">{t('approvals')}</h1>
      {canApprove && (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setTab('mine')}
            className={[
              'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold',
              tab === 'mine'
                ? 'border-green-700 bg-green-700 text-white'
                : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
            ].join(' ')}
          >
            <Inbox size={14} /> {t('myQueue')} ({all.length})
          </button>
          <button
            onClick={() => setTab('history')}
            className={[
              'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold',
              tab === 'history'
                ? 'border-green-700 bg-green-700 text-white'
                : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
            ].join(' ')}
          >
            <History size={14} /> {t('decisionHistory')}
          </button>
          {isAdmin && (
            <button
              onClick={() => setTab('attention')}
              className={[
                'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold',
                tab === 'attention'
                  ? 'border-amber-border bg-amber-bg text-amber-strong'
                  : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
              ].join(' ')}
            >
              <AlertTriangle size={14} /> {t('needsAttention')}
              {attentionCount > 0 && (
                <span className="rounded-full bg-amber px-1.5 text-[10px] font-bold text-amber-strong">
                  {attentionCount}
                </span>
              )}
            </button>
          )}
          {isAdmin && (
            <button
              onClick={() => setTab('all')}
              className={[
                'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold',
                tab === 'all'
                  ? 'border-green-700 bg-green-700 text-white'
                  : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
              ].join(' ')}
            >
              <Layers size={14} /> {t('allCategories')}
            </button>
          )}
        </div>
      )}

      {isAdmin && tab === 'attention' && <UnassignedApprovalsPanel />}

      {isAdmin && tab === 'all' && (
        <div className="flex flex-wrap gap-2">
          {[
            ['leave', 'Leave'],
            ['reimbursement', 'Reimbursement'],
            ['travel', 'Travel'],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => {
                const next = key as 'leave' | 'reimbursement' | 'travel';
                setAllCategory(next);
                setAllPages((prev) => ({ ...prev, [next]: 1 }));
              }}
              className={[
                'rounded-lg border px-3 py-2 text-sm font-semibold',
                allCategory === key
                  ? 'border-green-700 bg-green-50 text-green-800'
                  : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
              ].join(' ')}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              {t('category')}
            </p>
            <div className="flex flex-wrap gap-2">
              {[
                ['all', t('all')],
                ['leave', t('leave')],
                ['reimbursement', t('reimbursement')],
                ['travel', t('travel')],
              ].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => {
                    setHistoryCategory(key as ApprovalRequestType | 'all');
                    setHistoryPage(1);
                  }}
                  className={[
                    'rounded-lg border px-3 py-2 text-sm font-semibold',
                    historyCategory === key
                      ? 'border-green-700 bg-green-50 text-green-800'
                      : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
                  ].join(' ')}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              {t('decision')}
            </p>
            <div className="flex flex-wrap gap-2">
              {[
                ['all', t('all')],
                ['approved', t('approved')],
                ['rejected', t('rejected')],
                ['change_requested', t('change_requested')],
              ].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => {
                    setHistoryDecision(key as DecisionFilter | 'all');
                    setHistoryPage(1);
                  }}
                  className={[
                    'rounded-lg border px-3 py-2 text-sm font-semibold',
                    historyDecision === key
                      ? 'border-green-700 bg-green-50 text-green-800'
                      : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50',
                  ].join(' ')}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'history' && historyLoading && (
        <p className="text-sm text-neutral-500">{t('loading')}</p>
      )}
      {tab === 'history' && historyError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(historyError, t)}
        </p>
      )}
      {tab === 'history' && !historyLoading && historyItems.length === 0 && (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center">
          <p className="text-sm text-neutral-500">{t('noDecisionHistory')}</p>
        </div>
      )}
      {tab === 'history' && historyItems.length > 0 && viewMode === 'table' && (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-2.5 text-left">{t('type')}</th>
                <th className="px-4 py-2.5 text-left">{t('submitter')}</th>
                <th className="hidden px-4 py-2.5 text-left md:table-cell">{t('subject')}</th>
                <th className="px-4 py-2.5 text-right">{t('amount')}</th>
                <th className="px-4 py-2.5 text-left">{t('decision')}</th>
                <th className="hidden px-4 py-2.5 text-left md:table-cell">{t('status')}</th>
                <th className="px-4 py-2.5 text-right">{t('decidedAt')}</th>
              </tr>
            </thead>
            <tbody>
              {historyItems.map((a) => (
                <tr
                  key={a.decisionId}
                  onClick={() => setOpenId(a.id)}
                  className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50"
                >
                  <td className="px-4 py-3 capitalize text-neutral-600">{a.requestType}</td>
                  <td className="px-4 py-3 font-medium text-green-700">{a.submitterName ?? '—'}</td>
                  <td className="hidden px-4 py-3 truncate text-neutral-500 md:table-cell">
                    {a.subjectLabel}
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-green-700">
                    {a.subjectAmount != null
                      ? formatAmount(a.subjectAmount, a.subjectCurrency ?? 'IDR')
                      : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={[
                        'rounded-full px-2 py-1 text-[11px] font-semibold',
                        decisionClassName(a.decision),
                      ].join(' ')}
                    >
                      {t(a.decision)}
                    </span>
                  </td>
                  <td className="hidden px-4 py-3 capitalize text-neutral-500 md:table-cell">
                    {t(a.workflowStatus)}
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-neutral-500">
                    {formatDate(a.decidedAt, dateFormat)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'history' && historyItems.length > 0 && viewMode === 'card' && (
        <div className="space-y-2">
          {historyItems.map((a) => (
            <button
              key={a.decisionId}
              onClick={() => setOpenId(a.id)}
              className="flex w-full items-center gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-left hover:border-neutral-300"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-100 text-green-700">
                {a.requestType === 'reimbursement' && <Receipt size={18} />}
                {a.requestType === 'leave' && <Calendar size={18} />}
                {a.requestType === 'travel' && <Plane size={18} />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-green-700">
                  {a.submitterName ?? a.subjectId.slice(0, 8)}
                </p>
                <p className="truncate text-xs text-neutral-500">
                  {a.subjectLabel} · {formatDate(a.decidedAt, dateFormat)}
                </p>
              </div>
              <span
                className={[
                  'shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold',
                  decisionClassName(a.decision),
                ].join(' ')}
              >
                {t(a.decision)}
              </span>
              <ChevronRight size={18} className="text-neutral-400" />
            </button>
          ))}
        </div>
      )}
      {tab === 'history' && historyPagination.totalPages > 1 && (
        <div className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-600 sm:flex-row sm:items-center sm:justify-between">
          <span>
            Page {historyPagination.page} of {Math.max(historyPagination.totalPages, 1)} (
            {historyPagination.total} total)
          </span>
          <div className="flex gap-2">
            <button
              onClick={() => setHistoryPage((prev) => Math.max(1, prev - 1))}
              disabled={historyPagination.page <= 1}
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 px-3 py-2 font-semibold text-neutral-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ChevronLeft size={14} /> Previous
            </button>
            <button
              onClick={() => setHistoryPage((prev) => prev + 1)}
              disabled={historyPagination.page >= Math.max(historyPagination.totalPages, 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 px-3 py-2 font-semibold text-neutral-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}

      {(listVisible || tab === 'all') && activeLoading && (
        <p className="text-sm text-neutral-500">{t('loading')}</p>
      )}
      {(listVisible || tab === 'all') && activeError && (
        <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
          {getUserMessage(activeError, t)}
        </p>
      )}

      {(listVisible || tab === 'all') && !activeLoading && activeItems.length === 0 && (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center">
          <p className="text-sm text-neutral-500">{t('nothingAwaitingYourApproval')}</p>
        </div>
      )}

      {(listVisible || tab === 'all') && activeItems.length > 0 && viewMode === 'table' && (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-2.5 text-left">{t('type')}</th>
                <th className="px-4 py-2.5 text-left">{t('submitter')}</th>
                <th className="hidden px-4 py-2.5 text-left md:table-cell">{t('subject')}</th>
                <th className="px-4 py-2.5 text-right">{t('amount')}</th>
                <th className="px-4 py-2.5 text-right">{t('step')}</th>
              </tr>
            </thead>
            <tbody>
              {activeItems.map((a) => (
                <tr
                  key={a.id}
                  onClick={() => setOpenId(a.id)}
                  className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50"
                >
                  <td className="px-4 py-3 capitalize text-neutral-600">{a.requestType}</td>
                  <td className="px-4 py-3 font-medium text-green-700">{a.submitterName ?? '—'}</td>
                  <td className="hidden px-4 py-3 truncate text-neutral-500 md:table-cell">
                    {a.subjectLabel}
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-green-700">
                    {a.subjectAmount
                      ? formatAmount(a.subjectAmount, a.subjectCurrency ?? 'IDR')
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-neutral-500">
                    #{a.currentStepOrder}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(listVisible || tab === 'all') && activeItems.length > 0 && viewMode === 'card' && (
        <div className="space-y-2">
          {activeItems.map((a) => (
            <button
              key={a.id}
              onClick={() => setOpenId(a.id)}
              className="flex w-full items-center gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-left hover:border-neutral-300"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-neutral-100 text-green-700">
                {a.requestType === 'reimbursement' && <Receipt size={18} />}
                {a.requestType === 'leave' && <Calendar size={18} />}
                {a.requestType === 'travel' && <Plane size={18} />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-green-700">
                  {a.submitterName ?? a.subjectId.slice(0, 8)}
                </p>
                <p className="truncate text-xs text-neutral-500">
                  {a.subjectLabel} · step {a.currentStepOrder}
                </p>
              </div>
              <div className="text-right">
                {a.subjectAmount && (
                  <p className="text-sm font-bold text-green-700">
                    {formatAmount(a.subjectAmount, a.subjectCurrency ?? 'IDR')}
                  </p>
                )}
              </div>
              <ChevronRight size={18} className="text-neutral-400" />
            </button>
          ))}
        </div>
      )}

      {isAdmin && tab === 'all' && adminPagination.totalPages > 1 && (
        <div className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-600 sm:flex-row sm:items-center sm:justify-between">
          <span>
            Page {adminPagination.page} of {Math.max(adminPagination.totalPages, 1)} (
            {adminPagination.total} total)
          </span>
          <div className="flex gap-2">
            <button
              onClick={() =>
                setAllPages((prev) => ({
                  ...prev,
                  [allCategory]: Math.max(1, prev[allCategory] - 1),
                }))
              }
              disabled={adminPagination.page <= 1}
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 px-3 py-2 font-semibold text-neutral-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ChevronLeft size={14} /> Previous
            </button>
            <button
              onClick={() =>
                setAllPages((prev) => ({
                  ...prev,
                  [allCategory]: prev[allCategory] + 1,
                }))
              }
              disabled={adminPagination.page >= Math.max(adminPagination.totalPages, 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 px-3 py-2 font-semibold text-neutral-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface StepRow {
  id: string;
  stepOrder: number;
  name: string;
  approverType: string;
  approverValue: string | null;
}

interface DecisionRow {
  id: string;
  stepOrder: number;
  decision: 'approved' | 'rejected' | 'change_requested' | 'resubmitted';
  comment: string | null;
  decidedAt: string;
}

interface InstanceDetail {
  instance: {
    id: string;
    requestType: string;
    subjectId: string;
    currentStepOrder: number;
    status: 'pending' | 'approved' | 'rejected';
  } | null;
  template: { name: string } | null;
  steps: StepRow[];
  decisions: DecisionRow[];
  approverProfiles?: Record<string, { email: string; fullName: string | null }>;
}

interface ApiReimbClaim {
  id: string;
  employeeId: string;
  category: string;
  amountIdr: string | number;
  currency: string;
  description: string | null;
  status: string;
  submittedAt: string;
  originalCurrency?: string | null;
  originalAmount?: string | null;
  convertedCurrency?: string | null;
  convertedAmount?: string | null;
  payoutAmount?: string | null;
  payoutCurrency?: string | null;
}

interface ApiTripDetail {
  id: string;
  employeeId: string;
  destination: string;
  isInternational: boolean;
  startDate: string;
  endDate: string;
  kmEstimate: number | null;
  currency: string;
  payoutAmount: string | null;
  payoutCurrency: string | null;
  status: string;
  submittedAt: string;
}

interface ApiTravelBreakdownItem {
  id: string;
  tripId: string;
  category: string;
  description: string | null;
  itemDate: string | null;
  amount: string;
  currency: string;
  position: number;
}

interface ApiTravelDetailForApprover {
  trip: ApiTripDetail;
  breakdownItems: ApiTravelBreakdownItem[];
}

function formatTravelBreakdownTotals(items: ApiTravelBreakdownItem[]): string {
  const totals = items.reduce<Record<string, number>>((acc, item) => {
    const currency = item.currency || 'IDR';
    acc[currency] = (acc[currency] ?? 0) + Number(item.amount || 0);
    return acc;
  }, {});
  const parts = Object.entries(totals)
    .filter(([, amount]) => Number.isFinite(amount) && amount > 0)
    .map(([currency, amount]) => formatAmount(amount, currency));
  return parts.length > 0 ? parts.join(' + ') : '—';
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-neutral-100 px-3 py-2.5 last:border-b-0">
      <span className="text-xs font-medium uppercase tracking-wide text-neutral-500">{label}</span>
      <span className="truncate text-sm font-medium text-neutral-900">{value}</span>
    </div>
  );
}

function ReimbursementSubjectDetail({ claimId }: { claimId: string }) {
  const t = useT();
  const dateFormat = useDateFormat();
  const claimQ = useQuery({
    queryKey: ['reimbursement', claimId],
    queryFn: () => apiFetch<{ claim: ApiReimbClaim }>(`/reimbursement/${claimId}`),
  });
  const filesQ = useQuery({
    queryKey: ['reimbursement', claimId, 'files'],
    queryFn: () => apiFetch<{ files: ApiReceiptFile[] }>(`/files/receipts/${claimId}`),
  });

  if (claimQ.isLoading) {
    return <p className="text-sm text-neutral-500">{t('loading')}</p>;
  }
  if (claimQ.error) {
    return (
      <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
        {getUserMessage(claimQ.error, t)}
      </p>
    );
  }
  const claim = claimQ.data?.claim;
  if (!claim) return null;

  return (
    <>
      <div className="rounded-xl border border-neutral-200 bg-white p-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {t('amount')}
        </p>
        <p className="mt-1 text-3xl font-bold text-green-700">
          {formatAmount(Number(claim.amountIdr), claim.currency)}
        </p>
        {claim.convertedAmount != null && claim.convertedCurrency && (
          <p className="mt-1 text-sm text-neutral-500">
            {t('convertedAmount')}:{' '}
            {formatAmount(Number(claim.convertedAmount), claim.convertedCurrency)}
          </p>
        )}
        <p className="mt-1 text-sm text-neutral-500">
          {t('payoutAmount')}:{' '}
          {claim.payoutAmount != null && claim.payoutCurrency
            ? formatAmount(Number(claim.payoutAmount), claim.payoutCurrency)
            : '—'}
        </p>
      </div>
      <div className="space-y-0 rounded-xl border border-neutral-200 bg-white p-2">
        <DetailRow label={t('description')} value={claim.description ?? '—'} />
        <DetailRow label={t('submittedOn')} value={formatDate(claim.submittedAt, dateFormat)} />
      </div>
      <ReceiptsList claimId={claimId} files={filesQ.data?.files ?? []} loading={filesQ.isLoading} />
    </>
  );
}

function TravelSubjectDetail({ tripId }: { tripId: string }) {
  const t = useT();
  const dateFormat = useDateFormat();
  const tripQ = useQuery({
    queryKey: ['travel', tripId],
    queryFn: () => apiFetch<ApiTravelDetailForApprover>(`/travel/${tripId}`),
  });

  if (tripQ.isLoading) {
    return <p className="text-sm text-neutral-500">{t('loading')}</p>;
  }
  if (tripQ.error) {
    return (
      <p className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
        {getUserMessage(tripQ.error, t)}
      </p>
    );
  }
  const trip = tripQ.data?.trip;
  const breakdownItems = tripQ.data?.breakdownItems ?? [];
  if (!trip) return null;

  return (
    <>
      <div className="space-y-0 rounded-xl border border-neutral-200 bg-white p-2">
        <DetailRow
          label={t('destination')}
          value={`${trip.destination} · ${trip.isInternational ? t('international') : t('domestic')}`}
        />
        <DetailRow label={t('startDate')} value={formatDate(trip.startDate, dateFormat)} />
        <DetailRow label={t('endDate')} value={formatDate(trip.endDate, dateFormat)} />
        <DetailRow
          label={`${t('vehicle')} (${t('km')})`}
          value={trip.kmEstimate != null ? String(trip.kmEstimate) : '—'}
        />
        <DetailRow label={t('payoutAmount')} value={formatTravelBreakdownTotals(breakdownItems)} />
        <DetailRow label={t('submittedOn')} value={formatDate(trip.submittedAt, dateFormat)} />
      </div>
      {breakdownItems.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <header className="border-b border-neutral-200 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
              {t('itemizedBreakdown')} ({breakdownItems.length})
            </p>
          </header>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-100 text-left text-xs">
              <thead className="bg-neutral-50 text-neutral-500">
                <tr>
                  <th className="px-4 py-2 font-semibold uppercase tracking-wide">
                    {t('breakdownCategory')}
                  </th>
                  <th className="px-4 py-2 font-semibold uppercase tracking-wide">
                    {t('breakdownDescription')}
                  </th>
                  <th className="px-4 py-2 font-semibold uppercase tracking-wide">
                    {t('breakdownDate')}
                  </th>
                  <th className="px-4 py-2 text-right font-semibold uppercase tracking-wide">
                    {t('breakdownAmount')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-neutral-700">
                {breakdownItems.map((item) => (
                  <tr key={item.id}>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold">{item.category}</td>
                    <td className="px-4 py-3">{item.description ?? '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                      {item.itemDate ? formatDate(item.itemDate, dateFormat) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-bold text-green-700">
                      {formatAmount(Number(item.amount), item.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function Decision({ instanceId, onBack }: { instanceId: string; onBack: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [comment, setComment] = useState('');
  const [commentRequired, setCommentRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['workflow', 'detail', instanceId],
    queryFn: () => apiFetch<InstanceDetail>(`/workflow/${instanceId}`),
  });
  const decide = useMutation({
    mutationFn: (decision: 'approved' | 'rejected' | 'change_requested') =>
      apiFetch(`/workflow/${instanceId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, comment: comment || undefined }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['workflow'] });
      void qc.invalidateQueries({ queryKey: ['reimbursement'] });
      void qc.invalidateQueries({ queryKey: ['leave'] });
      void qc.invalidateQueries({ queryKey: ['travel'] });
      onBack();
    },
    onError: (e) => setError(getUserMessage(e, t, t('decisionFailed'))),
  });

  const handleRequestChanges = () => {
    if (!comment.trim()) {
      setCommentRequired(true);
      return;
    }
    setCommentRequired(false);
    decide.mutate('change_requested');
  };

  const inst = q.data?.instance;
  const steps = q.data?.steps ?? [];
  const decisions = q.data?.decisions ?? [];
  const profiles = q.data?.approverProfiles ?? {};
  const labelForApproverValue = (type: string, value: string | null): string => {
    if (!value) return '';
    if (type === 'specific_user') {
      const p = profiles[value];
      if (p) return p.fullName ? `${p.fullName} (${p.email})` : p.email;
    }
    return value;
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-neutral-100"
          aria-label={t('back')}
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <p className="text-xs text-neutral-500">
            {q.data?.template?.name ?? t('approvalFallback')}
          </p>
          <h1 className="text-lg font-bold tracking-tight text-green-700 capitalize">
            {inst?.requestType ?? '—'} · {inst?.subjectId.slice(0, 8) ?? ''}
          </h1>
        </div>
      </div>

      {inst?.requestType === 'reimbursement' && inst.subjectId && (
        <ReimbursementSubjectDetail claimId={inst.subjectId} />
      )}
      {inst?.requestType === 'travel' && inst.subjectId && (
        <TravelSubjectDetail tripId={inst.subjectId} />
      )}

      <div className="rounded-xl border border-neutral-200 bg-white p-5">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          {t('approvalSteps')}
        </p>
        <ol className="space-y-2">
          {steps.map((s) => {
            const dec = decisions.find((d) => d.stepOrder === s.stepOrder);
            const current = inst?.currentStepOrder === s.stepOrder && inst.status === 'pending';
            return (
              <li key={s.id} className="flex items-center gap-3">
                <span
                  className={[
                    'inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold',
                    dec?.decision === 'approved'
                      ? 'bg-success-bg text-success'
                      : dec?.decision === 'rejected'
                        ? 'bg-danger-bg text-danger'
                        : dec?.decision === 'change_requested'
                          ? 'bg-amber-bg text-amber'
                          : current
                            ? 'bg-amber-bg text-amber'
                            : 'bg-neutral-100 text-neutral-600',
                  ].join(' ')}
                >
                  {s.stepOrder}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-green-700">{s.name}</p>
                  <p className="text-xs text-neutral-500">
                    {s.approverType.replace(/_/g, ' ')}
                    {s.approverValue
                      ? ` · ${labelForApproverValue(s.approverType, s.approverValue)}`
                      : ''}
                    {dec?.comment ? ` · "${dec.comment}"` : ''}
                  </p>
                </div>
                {dec?.decision === 'approved' && <Check size={16} className="text-success" />}
                {dec?.decision === 'rejected' && <X size={16} className="text-danger" />}
                {dec?.decision === 'change_requested' && (
                  <MessageSquare size={16} className="text-amber" />
                )}
                {current && (
                  <span className="rounded-full bg-amber-bg px-2 py-0.5 text-[10px] font-semibold text-amber">
                    {t('yourTurn')}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {inst?.status === 'pending' && (
        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-neutral-600">
            {commentRequired ? (
              <span className="text-danger">{t('commentRequired')} *</span>
            ) : (
              t('commentOptional')
            )}
          </label>
          <textarea
            rows={2}
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
              if (e.target.value.trim()) setCommentRequired(false);
            }}
            className={[
              'w-full resize-none rounded-lg border p-3 text-sm outline-none',
              commentRequired ? 'border-danger-border' : 'border-neutral-200 bg-white',
            ].join(' ')}
          />
          {error && (
            <p className="mt-3 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}
          <div className="mt-4 flex gap-2">
            <button
              disabled={decide.isPending}
              onClick={() => decide.mutate('approved')}
              className="flex-1 rounded-lg bg-success px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 enabled:hover:bg-success"
            >
              {t('approve')}
            </button>
            <button
              disabled={decide.isPending}
              onClick={handleRequestChanges}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-border bg-white px-5 py-2.5 text-sm font-semibold text-amber disabled:opacity-50 enabled:hover:bg-amber-bg"
            >
              <MessageSquare size={14} /> {t('requestChanges')}
            </button>
            <button
              disabled={decide.isPending}
              onClick={() => decide.mutate('rejected')}
              className="flex-1 rounded-lg border border-danger-border bg-white px-5 py-2.5 text-sm font-semibold text-danger disabled:opacity-50 enabled:hover:bg-danger-bg"
            >
              {t('reject')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
