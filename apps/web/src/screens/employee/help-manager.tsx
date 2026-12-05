import { Link } from '@tanstack/react-router';
import { Inbox, Users, ClipboardCheck, MessageCircleQuestion, ArrowRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export function HelpManager() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          Help center
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-green-700">For managers</h1>
        <p className="mt-1 text-sm text-neutral-600">
          You approve your team's claims, leave, and travel. Here's how the inbox works and what to
          expect.
        </p>
      </header>

      <Section title="Approve a request" icon={ClipboardCheck}>
        <Step n={1} title="Open your inbox">
          <NavLink to="/approvals">Approvals</NavLink> in the left nav lists every request waiting
          on you. Items disappear once you decide.
        </Step>
        <Step n={2} title="Read the context">
          Tap a row to open the decision view. You'll see:
          <ul className="ml-4 mt-1 list-disc space-y-0.5">
            <li>
              The full <b>approval chain</b> — every step, who's assigned, who already decided
            </li>
            <li>
              The current step is marked <StatusPill>your turn</StatusPill>
            </li>
            <li>The submitter's name and the subject (amount for claims, dates for leave)</li>
          </ul>
        </Step>
        <Step n={3} title="Approve or reject">
          Add a comment if you want — useful when rejecting so the submitter knows why. The decision
          is recorded and the next step (if any) fires automatically.
        </Step>
        <Tip>
          The <b>Home</b> screen shows your top 3 pending items. Click any of them to jump straight
          to the inbox.
        </Tip>
      </Section>

      <Section title="What you can see" icon={Users}>
        <p className="text-sm text-neutral-600">
          The <NavLink to="/team">Team</NavLink> tab lists your direct reports so you know who's
          available. Each card shows job grade and employment status.
        </p>
        <Tip>
          Only employees with <b>manager_id</b> set to your account appear here. If someone is
          missing, ask HR to update their employee record.
        </Tip>
      </Section>

      <Section title="When you're stuck" icon={Inbox}>
        <Faq q="A request never reached me — why?">
          The workflow may not include your role for that request type, or it routes to a peer.
          Check with HR; they own <Code>/admin/workflows</Code>.
        </Faq>
        <Faq q="I'm out of office. Who covers my approvals?">
          Each workflow template has a <b>fallback approver</b>. If yours has one configured, your
          requests auto-reroute when SLA expires (default 30 min for the system to escalate).
          Otherwise HR can manually reassign from <b>Unassigned approvals</b>.
        </Faq>
        <Faq q="Can I delegate or pre-approve?">
          Not yet. For now, ask HR to temporarily change the workflow or reassign individual
          instances.
        </Faq>
        <Faq q="What does each status mean?">
          <ul className="space-y-1">
            <li>
              <StatusPill>pending</StatusPill> waiting on the current approver
            </li>
            <li>
              <StatusPill kind="ok">approved</StatusPill> all steps decided yes; the request is
              final
            </li>
            <li>
              <StatusPill kind="bad">rejected</StatusPill> any step decided no — the chain stops
            </li>
          </ul>
        </Faq>
      </Section>

      <Section title="Common questions" icon={MessageCircleQuestion}>
        <Faq q="Can I approve in bulk?">
          Not currently. Each item needs its own decision so the audit trail is clean.
        </Faq>
        <Faq q="Will rejected submitters be notified?">
          Yes — when you reject, the submitter sees the status change and your comment on their
          claim/leave/travel detail page.
        </Faq>
        <Faq q="I see a wrong amount on a claim. Should I approve or reject?">
          Reject with a comment explaining what's wrong. The submitter can cancel and resubmit with
          the corrected amount.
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
        <div className="mt-0.5 text-sm text-neutral-600">{children}</div>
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
