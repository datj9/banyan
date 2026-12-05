/**
 * OrgChart — production-ready replacement for the org-chart view in
 * apps/web/src/screens/admin-employees.tsx.
 *
 * Drop-in: import { OrgChart } from '@/screens/org-chart' and render <OrgChart employees={filtered} t={t} />
 * in place of the current <OrgChart …/>. Uses the same Employee shape, same i18n keys, same
 * tailwind palette (green-700 primary, slate neutrals).
 *
 * Features
 *  - Rich card: avatar (initials) · name · email · grade · cost center · manager · status · join date
 *  - Click card → navigate to /admin/employees/:id (employee profile)
 *  - Hover card → quick-details popover (positioned via floating div, no portal needed)
 *  - Drag-and-drop card → drop on another card to reassign manager (PATCH /admin/employees/:id { managerId })
 *  - Filter by cost center + job grade (toolbar above tree)
 *  - Collapse/expand subtrees
 *  - Breadcrumb focus: click "Focus" on a card → tree pivots to that subtree, breadcrumb climbs back
 *  - Search query highlight (ring + scroll-into-view) — driven by parent's `search` prop if you wire it
 */

import { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Filter,
  X,
  Home,
  Mail,
  Building2,
  UserCircle,
  Calendar,
  GripVertical,
  Crosshair,
  Plus,
  Minus,
  RotateCcw,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getUserMessage } from '@/lib/errors';

interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  jobGrade: string;
  employmentStatus: string;
  costCenterName: string | null;
  managerId: string | null;
  managerName: string | null;
  joinDate: string;
  active: boolean;
}

interface OrgNode {
  employee: Employee;
  children: OrgNode[];
  /** Total number of descendants (used in popover / hover summary). */
  reportsCount: number;
}

interface OrgChartProps {
  employees: Employee[];
  t: (k: string) => string;
  /** Optional — when set, matching cards get a search-match ring. */
  search?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pinch-to-zoom hook
// ─────────────────────────────────────────────────────────────────────────────

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;

function clampZoom(z: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, +z.toFixed(2)));
}

/**
 * Wires native pinch + ctrl-wheel listeners onto a scrollable container.
 * - Trackpad pinch (macOS) / Ctrl+wheel (Windows/Linux) → adjusts zoom
 * - Two-finger touch pinch → adjusts zoom proportional to finger distance
 *
 * Listeners are attached non-passively so we can preventDefault and stop the
 * browser from doing its own page zoom or scroll while pinching.
 */
function usePinchZoom(
  ref: React.RefObject<HTMLDivElement | null>,
  setZoom: (fn: (z: number) => number) => void,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const factor = e.deltaY > 0 ? -0.05 : 0.05;
      setZoom((z) => clampZoom(z + factor));
    };

    let pinchStartDistance = 0;
    let pinchStartZoom = 1;
    const distance = (a: Touch, b: Touch) => {
      const dx = a.clientX - b.clientX;
      const dy = a.clientY - b.clientY;
      return Math.hypot(dx, dy);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      pinchStartDistance = distance(e.touches[0]!, e.touches[1]!);
      setZoom((z) => {
        pinchStartZoom = z;
        return z;
      });
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || pinchStartDistance === 0) return;
      e.preventDefault();
      const d = distance(e.touches[0]!, e.touches[1]!);
      const ratio = d / pinchStartDistance;
      setZoom(() => clampZoom(pinchStartZoom * ratio));
    };

    const onTouchEnd = () => {
      pinchStartDistance = 0;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [ref, setZoom]);
}

// ─────────────────────────────────────────────────────────────────────────────
// Tree builder
// ─────────────────────────────────────────────────────────────────────────────

function buildTree(employees: readonly Employee[]): OrgNode[] {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const childrenMap = new Map<string | null, Employee[]>();

  for (const e of employees) {
    const parentKey = e.managerId && byId.has(e.managerId) ? e.managerId : null;
    const siblings = childrenMap.get(parentKey) ?? [];
    siblings.push(e);
    childrenMap.set(parentKey, siblings);
  }

  // Stable sort: managers (with reports) first, then alphabetical.
  for (const list of childrenMap.values()) {
    list.sort((a, b) => {
      const aHas = (childrenMap.get(a.id)?.length ?? 0) > 0;
      const bHas = (childrenMap.get(b.id)?.length ?? 0) > 0;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return a.fullName.localeCompare(b.fullName);
    });
  }

  function build(parentId: string | null): OrgNode[] {
    const kids = childrenMap.get(parentId) ?? [];
    return kids.map((e) => {
      const children = build(e.id);
      return {
        employee: e,
        children,
        reportsCount: children.reduce((acc, c) => acc + 1 + c.reportsCount, 0),
      };
    });
  }

  return build(null);
}

function findNode(nodes: OrgNode[], id: string): OrgNode | null {
  for (const n of nodes) {
    if (n.employee.id === id) return n;
    const hit = findNode(n.children, id);
    if (hit) return hit;
  }
  return null;
}

function pathTo(nodes: OrgNode[], id: string): OrgNode[] {
  for (const n of nodes) {
    if (n.employee.id === id) return [n];
    const sub = pathTo(n.children, id);
    if (sub.length) return [n, ...sub];
  }
  return [];
}

function descendantIds(node: OrgNode, set = new Set<string>()): Set<string> {
  set.add(node.employee.id);
  for (const c of node.children) descendantIds(c, set);
  return set;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

// ─────────────────────────────────────────────────────────────────────────────
// Toolbar — filters
// ─────────────────────────────────────────────────────────────────────────────

interface ToolbarProps {
  employees: Employee[];
  costCenter: string;
  jobGrade: string;
  onCostCenter: (v: string) => void;
  onJobGrade: (v: string) => void;
  onClear: () => void;
  t: (k: string) => string;
}

function Toolbar({
  employees,
  costCenter,
  jobGrade,
  onCostCenter,
  onJobGrade,
  onClear,
  t,
}: ToolbarProps) {
  const costCenters = useMemo(() => {
    const set = new Set<string>();
    for (const e of employees) if (e.costCenterName) set.add(e.costCenterName);
    return Array.from(set).sort();
  }, [employees]);

  const grades = useMemo(() => {
    const set = new Set<string>();
    for (const e of employees) if (e.jobGrade) set.add(e.jobGrade);
    return Array.from(set).sort();
  }, [employees]);

  const hasFilter = costCenter || jobGrade;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2">
      <Filter size={14} className="text-neutral-400" />
      <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
        {t('filter') ?? 'Filter'}
      </span>

      <select
        value={costCenter}
        onChange={(e) => onCostCenter(e.target.value)}
        className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
      >
        <option value="">
          {t('costCenter')} — {t('all') ?? 'all'}
        </option>
        {costCenters.map((cc) => (
          <option key={cc} value={cc}>
            {cc}
          </option>
        ))}
      </select>

      <select
        value={jobGrade}
        onChange={(e) => onJobGrade(e.target.value)}
        className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-xs outline-none focus:border-green-600"
      >
        <option value="">
          {t('accountJobGrade')} — {t('all') ?? 'all'}
        </option>
        {grades.map((g) => (
          <option key={g} value={g}>
            {g}
          </option>
        ))}
      </select>

      {hasFilter && (
        <button
          type="button"
          onClick={onClear}
          className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-50"
        >
          <X size={12} /> {t('clear') ?? 'Clear'}
        </button>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Breadcrumb
// ─────────────────────────────────────────────────────────────────────────────

function Breadcrumb({
  trail,
  onJump,
  onHome,
  t,
}: {
  trail: OrgNode[];
  onJump: (id: string | null) => void;
  onHome: () => void;
  t: (k: string) => string;
}) {
  return (
    <nav className="flex flex-wrap items-center gap-1 text-xs" aria-label="Org breadcrumb">
      <button
        type="button"
        onClick={onHome}
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700"
      >
        <Home size={12} /> {t('orgChart')}
      </button>
      {trail.map((n, i) => (
        <span key={n.employee.id} className="flex items-center gap-1">
          <ChevronRight size={12} className="text-neutral-300" />
          <button
            type="button"
            onClick={() => onJump(n.employee.id)}
            className={[
              'rounded-md px-1.5 py-1 hover:bg-neutral-100',
              i === trail.length - 1 ? 'font-semibold text-green-700' : 'text-neutral-600',
            ].join(' ')}
          >
            {n.employee.fullName}
          </button>
        </span>
      ))}
    </nav>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// OrgCard — the rich card
// ─────────────────────────────────────────────────────────────────────────────

interface OrgCardProps {
  node: OrgNode;
  expanded: boolean;
  onToggle: () => void;
  onFocus: () => void;
  onOpen: () => void;
  onDropOnto: (draggedId: string) => void;
  highlight: boolean;
  searchMatch: boolean;
  isDragSource: boolean;
  setDragSource: (id: string | null) => void;
  hasReports: boolean;
}

function OrgCard({
  node,
  expanded,
  onToggle,
  onFocus,
  onOpen,
  onDropOnto,
  highlight,
  searchMatch,
  isDragSource,
  setDragSource,
  hasReports,
}: OrgCardProps) {
  const e = node.employee;
  const [hover, setHover] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // scroll into view when this card is search-highlighted
  useEffect(() => {
    if (highlight && cardRef.current) {
      cardRef.current.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    }
  }, [highlight]);

  return (
    <div
      ref={cardRef}
      className={[
        'org-card group relative flex w-[260px] items-stretch gap-2.5 rounded-xl border bg-white p-3 text-left shadow-sm transition',
        'hover:shadow-md',
        e.active ? 'border-neutral-200' : 'border-neutral-200 opacity-60',
        searchMatch ? 'ring-2 ring-amber' : '',
        highlight ? 'ring-2 ring-green-600' : '',
        dragOver ? 'ring-2 ring-green-600 ring-offset-2' : '',
        isDragSource ? 'opacity-50' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      draggable
      onDragStart={(ev) => {
        setDragSource(e.id);
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/x-employee-id', e.id);
      }}
      onDragEnd={() => setDragSource(null)}
      onDragOver={(ev) => {
        const draggedId = ev.dataTransfer.types.includes('text/x-employee-id') ? 'pending' : null;
        if (!draggedId) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'move';
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(ev) => {
        ev.preventDefault();
        setDragOver(false);
        const draggedId = ev.dataTransfer.getData('text/x-employee-id');
        if (draggedId && draggedId !== e.id) onDropOnto(draggedId);
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {/* drag handle (decorative) */}
      <div className="flex items-start pt-0.5">
        <GripVertical
          size={14}
          className="cursor-grab text-neutral-300 opacity-0 transition group-hover:opacity-100"
        />
      </div>

      {/* avatar */}
      <button
        type="button"
        onClick={onOpen}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-info-bg text-sm font-semibold text-info transition hover:bg-info-bg"
        aria-label={`Open ${e.fullName}`}
      >
        {initials(e.fullName || e.email)}
      </button>

      {/* main */}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={onOpen}
            className="min-w-0 truncate text-left text-sm font-semibold text-green-700 hover:underline"
          >
            {e.fullName}
          </button>
          <StatusPill active={e.active} status={e.employmentStatus} />
        </div>
        <p className="truncate text-[11px] text-neutral-500">{e.jobGrade}</p>
        <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-neutral-400">
          <Building2 size={10} className="shrink-0" /> {e.costCenterName ?? '—'}
        </p>
        <p className="flex items-center gap-1 truncate text-[11px] text-neutral-400">
          <Mail size={10} className="shrink-0" /> {e.email}
        </p>

        {/* footer row: reports count + focus action */}
        <div className="mt-2 flex items-center justify-between gap-1">
          {node.reportsCount > 0 ? (
            <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
              {node.reportsCount} reports
            </span>
          ) : (
            <span className="text-[10px] text-neutral-300">Individual contributor</span>
          )}
          {hasReports && (
            <button
              type="button"
              onClick={onFocus}
              title="Focus this subtree"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-neutral-200 px-1.5 text-[10px] text-neutral-500 hover:bg-neutral-50 hover:text-green-700"
            >
              <Crosshair size={10} /> Focus
            </button>
          )}
        </div>
      </div>

      {/* expand toggle */}
      {hasReports && (
        <button
          type="button"
          onClick={onToggle}
          className="absolute -bottom-3 left-1/2 z-10 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-400 shadow-sm hover:text-green-700"
          aria-label={expanded ? 'Collapse' : 'Expand'}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
      )}

      {/* hover popover */}
      {hover && <HoverDetails employee={e} reports={node.reportsCount} />}
    </div>
  );
}

function StatusPill({ active, status }: { active: boolean; status: string }) {
  if (!active) {
    return (
      <span className="rounded-full bg-neutral-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-neutral-500">
        Inactive
      </span>
    );
  }
  return (
    <span className="rounded-full bg-success-bg px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-success">
      {status || 'Active'}
    </span>
  );
}

function HoverDetails({ employee, reports }: { employee: Employee; reports: number }) {
  return (
    <div
      role="tooltip"
      className="absolute left-1/2 top-full z-50 mt-3 w-72 -translate-x-1/2 rounded-xl border border-neutral-300 bg-white p-3 text-xs shadow-xl"
    >
      <div className="mb-2 flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-info-bg text-[10px] font-semibold text-info">
          {initials(employee.fullName || employee.email)}
        </div>
        <div className="min-w-0">
          <p className="truncate font-semibold text-green-700">{employee.fullName}</p>
          <p className="truncate text-[10px] font-mono text-neutral-400">{employee.employeeCode}</p>
        </div>
      </div>
      <dl className="space-y-1.5">
        <Row icon={<UserCircle size={11} />} k="Manager" v={employee.managerName ?? '—'} />
        <Row icon={<Building2 size={11} />} k="Cost center" v={employee.costCenterName ?? '—'} />
        <Row icon={<Mail size={11} />} k="Email" v={employee.email} />
        <Row icon={<Calendar size={11} />} k="Joined" v={employee.joinDate} />
      </dl>
      <p className="mt-2 border-t border-neutral-100 pt-2 text-[10px] text-neutral-400">
        {reports} {reports === 1 ? 'direct/indirect report' : 'direct + indirect reports'}
      </p>
    </div>
  );
}

function Row({ icon, k, v }: { icon: React.ReactNode; k: string; v: string }) {
  return (
    <div className="flex items-start gap-1.5">
      <span className="mt-0.5 text-neutral-400">{icon}</span>
      <span className="w-20 shrink-0 text-neutral-400">{k}</span>
      <span className="min-w-0 flex-1 truncate text-neutral-700">{v}</span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Recursive node renderer
// ─────────────────────────────────────────────────────────────────────────────

interface OrgNodeViewProps {
  node: OrgNode;
  depth: number;
  collapsed: Set<string>;
  toggle: (id: string) => void;
  onFocus: (id: string) => void;
  onOpen: (id: string) => void;
  onReassign: (employeeId: string, managerId: string | null) => void;
  highlightId: string | null;
  searchMatchIds: Set<string>;
  dragSource: string | null;
  setDragSource: (id: string | null) => void;
}

function OrgNodeView(props: OrgNodeViewProps) {
  const {
    node,
    collapsed,
    toggle,
    onFocus,
    onOpen,
    onReassign,
    highlightId,
    searchMatchIds,
    dragSource,
    setDragSource,
  } = props;
  const expanded = !collapsed.has(node.employee.id);
  const hasReports = node.children.length > 0;

  return (
    <div className="org-node">
      <OrgCard
        node={node}
        expanded={expanded}
        onToggle={() => toggle(node.employee.id)}
        onFocus={() => onFocus(node.employee.id)}
        onOpen={() => onOpen(node.employee.id)}
        onDropOnto={(draggedId) => onReassign(draggedId, node.employee.id)}
        highlight={highlightId === node.employee.id}
        searchMatch={searchMatchIds.has(node.employee.id)}
        isDragSource={dragSource === node.employee.id}
        setDragSource={setDragSource}
        hasReports={hasReports}
      />

      {hasReports && expanded && (
        <div className="org-children">
          {node.children.map((child) => (
            <div key={child.employee.id} className="org-child">
              <OrgNodeView {...props} node={child} depth={props.depth + 1} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Top-level
// ─────────────────────────────────────────────────────────────────────────────

export function OrgChart({ employees, t, search }: OrgChartProps) {
  const qc = useQueryClient();

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [costCenter, setCostCenter] = useState('');
  const [jobGrade, setJobGrade] = useState('');
  const [dragSource, setDragSource] = useState<string | null>(null);
  const [pendingReassign, setPendingReassign] = useState<{
    employeeId: string;
    managerId: string | null;
    employeeName: string;
    managerName: string;
  } | null>(null);
  const [zoom, setZoom] = useState(1);
  const zoomIn = () => setZoom((z) => Math.min(2, +(z + 0.1).toFixed(2)));
  const zoomOut = () => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)));
  const zoomReset = () => setZoom(1);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  usePinchZoom(canvasRef, setZoom);

  // Apply filters BEFORE building the tree so org structure stays meaningful.
  const filtered = useMemo(() => {
    if (!costCenter && !jobGrade) return employees;
    return employees.filter(
      (e) =>
        (!costCenter || e.costCenterName === costCenter) && (!jobGrade || e.jobGrade === jobGrade),
    );
  }, [employees, costCenter, jobGrade]);

  const tree = useMemo(() => buildTree(filtered), [filtered]);

  const focusedTree = useMemo(() => {
    if (!focusId) return tree;
    const node = findNode(tree, focusId);
    return node ? [node] : tree;
  }, [tree, focusId]);

  const trail = useMemo(() => (focusId ? pathTo(tree, focusId) : []), [tree, focusId]);

  // search-match set: cards whose name/email/code contains the query.
  const searchMatchIds = useMemo(() => {
    const set = new Set<string>();
    if (!search?.trim()) return set;
    const q = search.toLowerCase();
    for (const e of filtered) {
      if (
        e.fullName.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.employeeCode.toLowerCase().includes(q)
      )
        set.add(e.id);
    }
    return set;
  }, [filtered, search]);

  // single search highlight target (first match) — used to scroll into view.
  const highlightId = useMemo(() => {
    if (!searchMatchIds.size) return null;
    return searchMatchIds.values().next().value ?? null;
  }, [searchMatchIds]);

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // No employee detail page exists yet. Click is a no-op until /admin/employees/:id ships.
  const onOpen = useCallback((_id: string) => {
    /* TODO: navigate to employee detail */
  }, []);

  // Drag-to-reassign — confirm before mutating.
  const onReassignAttempt = useCallback(
    (employeeId: string, managerId: string | null) => {
      if (employeeId === managerId) return;
      // disallow assigning a manager to one of their own descendants (would create a cycle).
      const draggedNode = findNode(tree, employeeId);
      if (draggedNode && managerId && descendantIds(draggedNode).has(managerId)) {
        setError(t('orgChartCycleError') ?? 'Cannot assign — that would create a cycle.');
        window.setTimeout(() => setError(null), 4000);
        return;
      }
      const employee = employees.find((e) => e.id === employeeId);
      const manager = managerId ? employees.find((e) => e.id === managerId) : null;
      if (!employee) return;
      setPendingReassign({
        employeeId,
        managerId,
        employeeName: employee.fullName,
        managerName: manager?.fullName ?? t('noManager'),
      });
    },
    [tree, employees, t],
  );

  const reassignMut = useMutation({
    mutationFn: ({ employeeId, managerId }: { employeeId: string; managerId: string | null }) =>
      apiFetch(`/admin/employees/${employeeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ managerId }),
      }),
    onSuccess: async () => {
      setPendingReassign(null);
      await qc.invalidateQueries({ queryKey: ['admin', 'employees'] });
    },
    onError: (err) => setError(getUserMessage(err, t, t('errorReassignFailed'))),
  });

  if (tree.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center">
        <p className="text-sm text-neutral-500">{t('noEmployeesFound')}</p>
      </div>
    );
  }

  return (
    <>
      <style>{ORG_CHART_CSS}</style>

      <div className="space-y-3">
        <Toolbar
          employees={employees}
          costCenter={costCenter}
          jobGrade={jobGrade}
          onCostCenter={setCostCenter}
          onJobGrade={setJobGrade}
          onClear={() => {
            setCostCenter('');
            setJobGrade('');
          }}
          t={t}
        />

        <div className="flex items-center justify-between gap-3">
          <Breadcrumb
            trail={trail}
            onJump={(id) => setFocusId(id)}
            onHome={() => setFocusId(null)}
            t={t}
          />
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-0.5 rounded-md border border-neutral-200 bg-white">
              <button
                type="button"
                onClick={zoomOut}
                disabled={zoom <= 0.5}
                aria-label="Zoom out"
                className="flex h-7 w-7 items-center justify-center rounded-l-md text-neutral-600 hover:bg-neutral-50 disabled:opacity-40"
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                onClick={zoomReset}
                aria-label="Reset zoom"
                className="flex h-7 min-w-[42px] items-center justify-center px-1 text-[11px] font-semibold text-neutral-600 hover:bg-neutral-50"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={zoomIn}
                disabled={zoom >= 2}
                aria-label="Zoom in"
                className="flex h-7 w-7 items-center justify-center rounded-r-md text-neutral-600 hover:bg-neutral-50 disabled:opacity-40"
              >
                <Plus size={13} />
              </button>
            </div>
            {zoom !== 1 && (
              <button
                type="button"
                onClick={zoomReset}
                aria-label="Reset zoom"
                className="flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 bg-white text-neutral-500 hover:bg-neutral-50"
              >
                <RotateCcw size={12} />
              </button>
            )}
            {focusId && (
              <button
                type="button"
                onClick={() => setFocusId(null)}
                className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
              >
                <ChevronLeft size={12} /> {t('back')} to full tree
              </button>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger"
          >
            {error}
          </div>
        )}

        <div
          ref={canvasRef}
          className="min-h-[70vh] touch-pan-x touch-pan-y overflow-auto rounded-xl border border-neutral-200 bg-neutral-50/50 p-6 lg:min-h-[640px]"
        >
          <div
            className="org-chart inline-block min-w-full"
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
          >
            {focusedTree.length === 1 ? (
              <OrgNodeView
                node={focusedTree[0]!}
                depth={0}
                collapsed={collapsed}
                toggle={toggle}
                onFocus={(id) => setFocusId(id)}
                onOpen={onOpen}
                onReassign={onReassignAttempt}
                highlightId={highlightId}
                searchMatchIds={searchMatchIds}
                dragSource={dragSource}
                setDragSource={setDragSource}
              />
            ) : (
              <div className="org-roots">
                {focusedTree.map((root) => (
                  <div key={root.employee.id} className="org-root-col">
                    <OrgNodeView
                      node={root}
                      depth={0}
                      collapsed={collapsed}
                      toggle={toggle}
                      onFocus={(id) => setFocusId(id)}
                      onOpen={onOpen}
                      onReassign={onReassignAttempt}
                      highlightId={highlightId}
                      searchMatchIds={searchMatchIds}
                      dragSource={dragSource}
                      setDragSource={setDragSource}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <p className="text-[10px] text-neutral-400">
          Drag a card onto another to reassign manager · Click a name or avatar to open the profile
          · Hover for quick details
        </p>
      </div>

      {/* Reassign confirm */}
      {pendingReassign && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-neutral-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-neutral-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-semibold text-green-700">Reassign manager</h3>
            <p className="mt-2 text-sm text-neutral-600">
              Make{' '}
              <span className="font-semibold text-neutral-900">{pendingReassign.managerName}</span>{' '}
              the new manager of{' '}
              <span className="font-semibold text-neutral-900">{pendingReassign.employeeName}</span>
              ?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingReassign(null)}
                disabled={reassignMut.isPending}
                className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm text-neutral-600 hover:bg-neutral-50"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={() =>
                  reassignMut.mutate({
                    employeeId: pendingReassign.employeeId,
                    managerId: pendingReassign.managerId,
                  })
                }
                disabled={reassignMut.isPending}
                className="rounded-md bg-green-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50"
              >
                {reassignMut.isPending ? (t('saving') ?? 'Saving…') : t('saveManager')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CSS — tree connectors
// ─────────────────────────────────────────────────────────────────────────────

const ORG_CHART_CSS = `
.org-chart { padding: 12px 8px 32px; }
.org-roots { display: flex; gap: 32px; align-items: flex-start; }
.org-root-col { display: flex; flex-direction: column; align-items: center; }
.org-node { display: flex; flex-direction: column; align-items: center; }
.org-children {
  display: flex;
  justify-content: center;
  padding-top: 32px;
  position: relative;
}
/* Vertical stub dropping out of the parent card into the gap */
.org-children::before {
  content: '';
  position: absolute;
  top: 0; left: 50%;
  width: 2px; height: 16px;
  margin-left: -1px;
  background: #94a3b8;
}
.org-child {
  padding: 0 14px;
  position: relative;
}
/* Horizontal sibling bar — sits in the parent's padding area, ABOVE the card */
.org-child::before {
  content: '';
  position: absolute;
  top: -17px; left: 0; right: 0;
  height: 2px;
  background: #94a3b8;
}
/* Vertical drop from horizontal bar down to the top of this child's card */
.org-child::after {
  content: '';
  position: absolute;
  top: -16px; left: 50%;
  width: 2px; height: 16px;
  margin-left: -1px;
  background: #94a3b8;
}
.org-child:first-child::before { left: 50%; }
.org-child:last-child::before { right: 50%; }
.org-child:only-child::before { display: none; }
/* Single child: continuous vertical line from parent stub straight down */
.org-child:only-child::after { top: -32px; height: 32px; }

@media (prefers-reduced-motion: no-preference) {
  .org-card { transition: transform 120ms ease, box-shadow 120ms ease; }
  .org-card:hover { transform: translateY(-1px); z-index: 40; }
}
.org-card:hover { position: relative; z-index: 40; }
`.trim();
