# Edit Employee Information from the Directory

**Released:** 2026-04-29
**For:** HR team, system admins
**Where to find it:** Profile menu → Employee directory

## What's new

HR and admin users can now update an employee's information directly from the
employee directory. Previously, only the "Reports to" manager could be changed
inline — everything else had to be fixed in the database. Now there's a
dedicated edit panel for each person, with all the fields you'd normally need.

## What you can edit

Click the pencil icon at the end of any row in the directory to open the edit
panel. From there you can update:

- **Full name**
- **Email** — see the note below about login
- **Phone number** *(optional, new field)*
- **Job grade** — choose from the grades configured under Admin → Job grades
- **Employment status** — Permanent, Probation, Contract 1–5, or Internship
- **Cost center** *(optional)* — choose from the configured cost centers
- **Join date**
- **Separation date** *(optional)* — leave empty if the person is still active
- **Bank name** *(optional)*
- **Country code** *(optional)* — e.g. `ID`, `VN`
- **Active** — uncheck to mark someone as inactive without deleting them

The "Reports to" inline editor on the directory row is unchanged — you can
still change a manager from the table without opening the edit panel.

## A few things to know

- **Changing email also updates the person's login.** If you change someone's
  email here, the same email is updated on their user account so they can keep
  signing in. There is no need to ask them to re-register.
- **Email must be unique.** If the new email is already used by another
  employee or another login, you will get a clear error and no change is made.
- **Reporting cycles are blocked.** As before, you cannot make someone report
  to themselves, or to someone who already reports up to them.
- **Phone number is a brand-new field.** Existing employees will show no phone
  until you add one — there is nothing to backfill, just edit as you go.
- **Inactive employees stay in the system.** Marking someone inactive removes
  them from active workflows but keeps their history (payslips, claims, etc.)
  intact for audit purposes.

## What employees will notice

- Nothing changes in the employee app itself.
- If HR updates an employee's email, they will sign in with the new email
  going forward. The old email stops working.

## Questions or issues

If a save fails with an unclear message, take a screenshot of the edit panel
(including the red error text) and forward it to engineering — the message is
designed to tell you exactly which field is the problem.
