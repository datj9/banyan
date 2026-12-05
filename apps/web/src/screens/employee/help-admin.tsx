import { Link } from '@tanstack/react-router';
import {
  UserPlus,
  Building2,
  GitBranch,
  Calculator,
  PlayCircle,
  Shield,
  AlertTriangle,
  MessageCircleQuestion,
  ArrowRight,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export function HelpAdmin() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
          Help center
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-green-700">
          For HR &amp; system admins
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          A walkthrough of every admin tool — from inviting a new hire to closing a pay run.
        </p>
      </header>

      <Section title="Onboard a new employee" icon={UserPlus}>
        <Step n={1} title="Invite the user">
          <NavLink to="/admin/invite">Invite user</NavLink> — enter email, full name, role, job
          grade, and country. The country field is critical: it determines which payroll formulas
          apply and creates an empty payroll profile under the hood.
        </Step>
        <Step n={2} title="Set their salary">
          Open <NavLink to="/admin/payroll/profiles">Payroll → Employee profiles</NavLink>, find the
          new employee, and enter their base salary, PTKP status (ID) or region (VN), bank account,
          and tax ID. The salary and bank fields are encrypted at rest.
        </Step>
        <Step n={3} title="Confirm they can sign in">
          The user receives the email + temporary password you set. They'll be forced to change it
          on first login.
        </Step>
        <Tip>
          If you skip step 2, the next pay run will skip this employee with a
          <Code>no payroll profile configured</Code> error in the run detail view. Safe to fix and
          recalculate.
        </Tip>
      </Section>

      <Section title="Manage master data" icon={Building2}>
        <p className="text-sm text-neutral-600">
          These configure the dropdowns and rules everyone else uses. Set them up once, edit as the
          business changes.
        </p>
        <ul className="space-y-1.5 text-sm text-neutral-700">
          <li>
            <b>
              <NavLink to="/admin/job-grades">Job grades</NavLink>
            </b>{' '}
            — career levels (e.g. Associate, Senior, Director). Used by approval routing.
          </li>
          <li>
            <b>
              <NavLink to="/admin/cost-centers">Cost centers</NavLink>
            </b>{' '}
            — finance buckets shown on every claim form.
          </li>
          <li>
            <b>
              <NavLink to="/admin/claim-categories">Claim categories</NavLink>
            </b>{' '}
            — the categories employees pick when filing reimbursements (Transport, Meals, etc.).
            Bilingual EN+ID names, with a color.
          </li>
          <li>
            <b>
              <NavLink to="/admin/per-diem-rates">Per-diem rates</NavLink>
            </b>{' '}
            — daily allowance for travel; separate rates per country and for vehicle (km).
          </li>
        </ul>
        <Tip>
          Set master data <i>before</i> you invite users in bulk — otherwise their first claim forms
          will be missing options and they'll be stuck.
        </Tip>
      </Section>

      <Section title="Build approval workflows" icon={GitBranch}>
        <p className="text-sm text-neutral-600">
          Each request type (reimbursement, leave, travel) gets one or more workflow templates. Each
          template has steps; each step picks an approver.
        </p>
        <Step n={1} title="Define the template">
          <NavLink to="/admin/workflows">Approval workflows</NavLink> → New template. Pick a request
          type, name it, and set conditions (e.g. <i>amount &gt; 5,000,000 IDR</i>).
        </Step>
        <Step n={2} title="Add steps in order">
          Each step has a <b>name</b>, an <b>approver type</b>, and (optional) an SLA in hours
          before escalation. Approver types include:
          <ul className="ml-4 mt-1 list-disc space-y-0.5">
            <li>
              <b>job_grade_at_least</b> — anyone at or above the grade you specify
            </li>
            <li>
              <b>specific_user</b> — a named approver
            </li>
            <li>
              <b>line_manager</b> — the submitter's direct manager
            </li>
          </ul>
        </Step>
        <Step n={3} title="Set fallbacks">
          Configure a <b>fallback approver</b> per template so SLA-expired steps get
          auto-reassigned. When that fails too, items land in
          <NavLink to="/admin/unassigned-approvals"> Unassigned approvals</NavLink> for you to
          manually resolve.
        </Step>
        <Tip>
          Test a new template by submitting a real request as yourself with one of the conditions
          you set. If it doesn't route as expected, the conditions JSON is the usual culprit.
        </Tip>
      </Section>

      <Section title="Set up payroll for a country" icon={Calculator}>
        <p className="text-sm text-neutral-600">
          Indonesia (ID) and Vietnam (VN) are seeded with statutory formulas. To add a new country
          or override seeded ones, follow this order — each step depends on the previous.
        </p>
        <Step n={1} title="Country">
          <NavLink to="/admin/payroll/countries">Payroll countries</NavLink> — register the country
          code, currency, and fiscal year start.
        </Step>
        <Step n={2} title="Constants">
          <NavLink to="/admin/payroll/constants">Payroll constants</NavLink> — versioned numbers
          like PTKP amounts, BPJS caps, minimum wages. Effective-dated so old runs stay correct.
        </Step>
        <Step n={3} title="Tax brackets">
          <NavLink to="/admin/payroll/brackets">Tax brackets</NavLink> — marginal tables (PPh21,
          PIT) and flat lookups. Each table has a code other components reference.
        </Step>
        <Step n={4} title="Components">
          <NavLink to="/admin/payroll/components">Payroll components</NavLink> — the actual
          formulas. Each component is one of: <i>earning</i>, <i>deduction</i>, <i>employer cost</i>
          , or
          <i> computed</i> (intermediate). Formulas are JSON-AST and reference constants, brackets,
          and other components by code. Use the formula editor's <b>Preview</b> button to dry-run
          against a synthetic employee before saving.
        </Step>
        <Tip>
          The order of components doesn't matter — the engine topo-sorts them at run time. If you
          create a circular dependency, the next pay run will fail loudly.
        </Tip>
      </Section>

      <Section title="Run payroll" icon={PlayCircle}>
        <p className="text-sm text-neutral-600">
          Pay runs go through a strict lifecycle:
          <Code>draft → calculated → released → posted</Code>.
        </p>
        <Step n={1} title="Create the run">
          <NavLink to="/admin/payroll/runs">Pay runs</NavLink> → New run. Pick country and period
          (e.g. <i>2026-04</i>). Idempotent — clicking twice for the same country+period returns the
          existing draft.
        </Step>
        <Step n={2} title="Calculate">
          Click <b>Calculate</b>. The engine pulls every active employee in the country, decrypts
          their salary, runs the formulas, and writes payslips + lines. Errors per employee are
          visible in the run detail page.
        </Step>
        <Step n={3} title="Verify, then release">
          Open the run detail. Spot-check a few payslips. If anything's wrong, fix the underlying
          data (component formula, employee profile) and click <b>Reset</b> → <b>Calculate</b>{' '}
          again. Once happy, click <b>Release</b> — employees can now see their payslip on /payslip.
        </Step>
        <Step n={4} title="Export bank file + journal">
          From the run detail, download the bank file (BCA, Vietcombank, or generic CSV) and the
          accounting journal CSV. Send the bank file to your bank, hand the journal to finance.
        </Step>
        <Step n={5} title="Post (final)">
          Click <b>Post</b> when finance has booked the journal. Posted runs are immutable.
        </Step>
        <Tip>
          Configure payer bank settings via
          <NavLink to="/admin/payroll/settings"> Payroll → Bank settings</NavLink> (per country)
          before attempting a bank export, or you'll get a 400 error.
        </Tip>
      </Section>

      <Section title="Audit access to salary data" icon={Shield}>
        <p className="text-sm text-neutral-600">
          <NavLink to="/admin/audit/salary">Salary access log</NavLink> records every read, write,
          decrypt, admin view, and export. Use it for SOX-style compliance reviews. Each row shows
          actor, target employee, action, and reason code.
        </p>
        <Tip>
          Audit writes are best-effort and never block the underlying operation. If you see gaps,
          check that <Code>AuditModule</Code> is wired into the relevant Nest module.
        </Tip>
      </Section>

      <Section title="Common pitfalls" icon={AlertTriangle}>
        <Faq q="Pay run shows 0 payslips after calculate.">
          Most common cause: the run was calculated <i>before</i> employee profiles were set up. Use
          the new <b>Reset</b> button to flip the run back to draft, then recalculate. Second most
          common: employees missing a <Code>country_code</Code> on the employees table.
        </Faq>
        <Faq q='"no payroll profile configured" errors in calculate output.'>
          Those employees were created before the payroll module existed. Either set their salary
          via the admin UI, or run the one-shot
          <Code>backfill-payroll-profiles.ts</Code> script (already shipped in the api image —
          encrypts a placeholder of 0).
        </Faq>
        <Faq q="Bank export 400s with 'Configure payer bank account…'">
          Open <NavLink to="/admin/payroll/settings">Payroll → Bank settings</NavLink>, pick the
          country, and fill in <b>Bank name</b>, <b>Bank account</b>, and <b>Bank code</b>. The
          export will succeed once all three are saved.
        </Faq>
        <Faq q="A formula is broken — what's safe to change?">
          Components, constants, and brackets are versioned/effective-dated, so editing them does
          not affect already-calculated runs (they snapshot at calculate time). Edit freely, then
          recalculate the open draft.
        </Faq>
        <Faq q="An approval is stuck and the assigned approver is on leave.">
          Two paths: (1) configure a fallback on the workflow template so SLA escalation handles it
          automatically next time; (2) manually reassign now via
          <NavLink to="/admin/unassigned-approvals"> Unassigned approvals</NavLink>.
        </Faq>
      </Section>

      <Section title="More questions" icon={MessageCircleQuestion}>
        <Faq q="Where do I find the API docs?">
          Swagger is available at <Code>/docs</Code> on the api host (e.g.
          <Code>https://hr.example.com/docs</Code>). Bearer auth required — use the same token
          you use for the web app.
        </Faq>
        <Faq q="Can I export the full audit trail?">
          Not from the UI yet. Run a SQL query against <Code>salary_access_log</Code> directly, or
          open a feature request.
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
