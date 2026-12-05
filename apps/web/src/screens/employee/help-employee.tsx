import { Link } from '@tanstack/react-router';
import {
  Receipt,
  Calendar,
  Plane,
  Wallet,
  KeyRound,
  MessageCircleQuestion,
  ArrowRight,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export function HelpEmployee() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          Help center
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-green-700">For employees</h1>
        <p className="mt-1 text-sm text-neutral-600">
          A quick guide to the tools you use every month — claims, leave, travel, and payslip.
        </p>
      </header>

      <Section title="Getting started" icon={KeyRound}>
        <Step n={1} title="Sign in">
          Use the email and temporary password your HR team sent you. You'll be asked to change your
          password on first login under <Code>Profile → Change password</Code>.
        </Step>
        <Step n={2} title="Pick your language">
          Top-right of any screen, switch between <b>EN / ID / VI</b>. The setting is saved per
          device.
        </Step>
        <Step n={3} title="Check your profile">
          Open <NavLink to="/profile">Profile</NavLink> to confirm your job grade, employment
          status, and salary currency. If anything looks wrong, ask HR to fix it — you can't edit
          these directly.
        </Step>
      </Section>

      <Section title="Submit a reimbursement" icon={Receipt}>
        <p className="text-sm text-neutral-600">
          For meals, transport, supplies — anything you paid for that the company should pay back.
        </p>
        <ol className="space-y-2 text-sm text-neutral-700">
          <li>
            <b>Step 1:</b> <NavLink to="/reimbursement/new">New claim</NavLink> → pick a category
            (Transport, Meals, etc.)
          </li>
          <li>
            <b>Step 2:</b> Enter amount + currency, date, merchant, optional cost center
          </li>
          <li>
            <b>Step 3:</b> Attach receipt (JPG / PNG / PDF, ≤ 10 MB each)
          </li>
          <li>
            <b>Step 4:</b> Review and submit — you'll see a green confirmation
          </li>
        </ol>
        <Tip>
          The claim goes through your team's approval workflow. You'll see status as
          <StatusPill>pending</StatusPill> → <StatusPill kind="ok">approved</StatusPill> /
          <StatusPill kind="bad">rejected</StatusPill>. While it's pending, you can cancel it from
          the claim detail page.
        </Tip>
      </Section>

      <Section title="Request leave" icon={Calendar}>
        <p className="text-sm text-neutral-600">
          Annual, sick, parental, unpaid — your balances show at the top of the
          <NavLink to="/leave"> Leave</NavLink> page.
        </p>
        <ol className="space-y-2 text-sm text-neutral-700">
          <li>
            Tap <b>Request leave</b>, choose type and dates
          </li>
          <li>
            Toggle <b>Half day</b> if applicable
          </li>
          <li>Add a reason (optional but useful for your approver)</li>
        </ol>
        <Tip>
          Half-day requests still count toward your balance as 0.5 days. You can cancel a pending
          request from the list before your manager decides.
        </Tip>
      </Section>

      <Section title="Submit a travel request" icon={Plane}>
        <p className="text-sm text-neutral-600">For business trips with per-diem allowance.</p>
        <ol className="space-y-2 text-sm text-neutral-700">
          <li>
            Open <NavLink to="/travel">Travel</NavLink> → <b>New trip</b>
          </li>
          <li>
            Enter destination, dates, choose <b>Domestic</b> or <b>International</b>
          </li>
          <li>Optional: enter km if you're driving</li>
          <li>The per-diem total auto-calculates based on the rates HR has configured</li>
        </ol>
        <Tip>
          The estimated allowance you see is for reference only — actual reimbursement happens after
          the trip via a separate claim.
        </Tip>
      </Section>

      <Section title="View your payslip" icon={Wallet}>
        <p className="text-sm text-neutral-600">
          Open <NavLink to="/payslip">Payslip</NavLink> any time. Past months are listed in the
          period dropdown.
        </p>
        <ul className="space-y-2 text-sm text-neutral-700">
          <li>
            <b>Net pay</b> tile at the top is what lands in your bank account
          </li>
          <li>
            <b>Earnings</b> and <b>Deductions</b> are split side-by-side
          </li>
          <li>
            <b>Employer cost</b> is collapsed by default — these are the company's contributions on
            top of your gross, not taken from your pay
          </li>
        </ul>
        <Tip>
          If the period dropdown is empty, your first payslip hasn't been released yet. Reach out to
          HR if you expect one.
        </Tip>
      </Section>

      <Section title="Common questions" icon={MessageCircleQuestion}>
        <Faq q="Why can't I see Travel in the bottom navigation?">
          Travel is reached via the <b>New trip</b> quick action on Home, or by going directly to
          <NavLink to="/travel"> /travel</NavLink>. We'll add a dedicated tab if usage justifies it.
        </Faq>
        <Faq q="Who approves my requests?">
          Approval routing is configured by HR. Each request type can have multiple steps — your
          line manager, then HR, then finance for big amounts. The approval inbox shows the chain.
        </Faq>
        <Faq q="I made a mistake on a claim — can I edit it?">
          You can't edit a submitted claim. Cancel it (from the detail page, while still pending),
          then create a new one with the corrections.
        </Faq>
        <Faq q="My salary on the payslip looks wrong.">
          Email HR. They can check your payroll profile in the admin panel and adjust before the
          next run is calculated.
        </Faq>
      </Section>
    </div>
  );
}

function Section({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-5">
      <div className="mb-4 flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-700 text-white">
          <Icon size={18} />
        </div>
        <h2 className="text-lg font-bold tracking-tight text-green-700">{title}</h2>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-xs font-bold text-green-700">
        {n}
      </span>
      <div className="flex-1">
        <p className="text-sm font-semibold text-green-700">{title}</p>
        <p className="mt-0.5 text-sm text-neutral-600">{children}</p>
      </div>
    </div>
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-info-border bg-info-bg/60 px-3 py-2 text-xs text-info-strong">
      <b>Tip:</b> {children}
    </div>
  );
}

function Faq({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-lg border border-neutral-200 bg-white px-3 py-2 open:border-neutral-300">
      <summary className="cursor-pointer list-none text-sm font-semibold text-green-700">
        <span className="inline-flex items-center gap-1.5">
          <ArrowRight size={14} className="transition group-open:rotate-90" />
          {q}
        </span>
      </summary>
      <div className="mt-2 pl-5 text-sm text-neutral-600">{children}</div>
    </details>
  );
}

function NavLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      className="font-medium text-info underline underline-offset-2 hover:text-info-strong"
    >
      {children}
    </Link>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-xs text-neutral-700">
      {children}
    </code>
  );
}

function StatusPill({
  kind = 'pending',
  children,
}: {
  kind?: 'pending' | 'ok' | 'bad';
  children?: React.ReactNode;
}) {
  const cls =
    kind === 'ok'
      ? 'bg-success-bg text-success'
      : kind === 'bad'
        ? 'bg-danger-bg text-danger'
        : 'bg-amber-bg text-amber';
  return (
    <span
      className={`mx-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase ${cls}`}
    >
      {children}
    </span>
  );
}
