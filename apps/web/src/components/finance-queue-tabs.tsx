import { useT } from '@/providers/ui-prefs';

export type FinanceQueueTab = 'mine' | 'awaiting';

interface FinanceQueueTabsProps {
  activeTab: FinanceQueueTab;
  onSelect: (tab: FinanceQueueTab) => void;
}

/**
 * Two-tab strip shown to finance / system_admin users on the reimbursement and
 * travel list screens — switches between own requests and the cross-employee
 * awaiting-payment queue.
 */
export function FinanceQueueTabs({ activeTab, onSelect }: FinanceQueueTabsProps) {
  const t = useT();
  return (
    <div className="flex gap-1 rounded-lg border border-neutral-200 bg-neutral-50 p-1 text-sm">
      <button
        onClick={() => onSelect('mine')}
        className={`flex-1 rounded-md px-3 py-1.5 font-semibold ${activeTab === 'mine' ? 'bg-white text-green-700 shadow-sm' : 'text-neutral-500'}`}
      >
        {t('tabMine')}
      </button>
      <button
        onClick={() => onSelect('awaiting')}
        className={`flex-1 rounded-md px-3 py-1.5 font-semibold ${activeTab === 'awaiting' ? 'bg-white text-green-700 shadow-sm' : 'text-neutral-500'}`}
      >
        {t('tabAwaitingPayment')}
      </button>
    </div>
  );
}
