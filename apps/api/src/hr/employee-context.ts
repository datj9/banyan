import { eq } from 'drizzle-orm';
import { type Db } from '@/db/db.module';
import { employees } from '@/db/schema';

export type EmployeeRow = typeof employees.$inferSelect;

export async function ensureEmployee(db: Db, email: string) {
  if (!email) throw new Error('email required');
  const [existing] = await db.select().from(employees).where(eq(employees.email, email)).limit(1);
  if (existing) return existing;

  const code = 'RKS-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  try {
    const [row] = await db
      .insert(employees)
      .values({
        employeeCode: code,
        fullName: email.split('@')[0] ?? 'User',
        email,
        jobGrade: 'associate',
        employmentStatus: 'permanent',
        joinDate: new Date(),
        countryCode: 'ID',
        salaryCurrency: 'IDR',
      })
      .returning();
    return row!;
  } catch (error: unknown) {
    const [again] = await db.select().from(employees).where(eq(employees.email, email)).limit(1);
    if (again) return again;
    throw new Error('ensureEmployee failed', { cause: error });
  }
}
