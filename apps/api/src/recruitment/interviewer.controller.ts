import { Controller, Get, UseGuards, Inject } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { eq, and, isNull, sql } from 'drizzle-orm';
import { Req } from '@nestjs/common';
import type { Request } from 'express';
import { DB, type Db } from '@/db/db.module';
import {
  interviewInterviewers,
  interviews,
  candidates,
  jobOpenings,
  users,
  employees,
  interviewFeedback,
} from '@/db/schema';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';
import { RequiresRoute } from '@/permissions/requires-route.decorator';
import type { AppRole } from '@/hr/roles.decorator';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: AppRole };
}

export interface MyInterview {
  id: string;
  scheduledAt: string;
  durationMinutes: number;
  interviewType: string;
  location: string | null;
  sequencePosition: number | null;
  roundOutcome: string;
  // candidate info
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  positionApplied: string;
  // job opening
  jobOpeningTitle: string | null;
  // panel members (excluding excused)
  panelMembers: { userId: string; fullName: string; email: string }[];
  // did this interviewer already submit feedback?
  feedbackSubmitted: boolean;
}

@ApiTags('interviewer')
@ApiBearerAuth()
@RequiresRoute('interviewer.myInterviews')
@Controller('interviewer/my-interviews')
@UseGuards(JwtAuthGuard, RolesGuard, RoutePermissionGuard)
@Roles('interviewer', 'system_admin')
export class InterviewerController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async myInterviews(@Req() req: AuthedRequest) {
    const userId = req.user.id;

    // Non-excused panel memberships for this user
    const memberships = await this.db
      .select({ interviewId: interviewInterviewers.interviewId })
      .from(interviewInterviewers)
      .where(
        and(eq(interviewInterviewers.userId, userId), isNull(interviewInterviewers.excusedAt)),
      );

    if (memberships.length === 0) {
      return { interviews: [] };
    }

    const interviewIds = memberships.map((m) => m.interviewId);

    // Fetch interview + candidate + job opening in one shot
    const rows = await this.db
      .select({
        id: interviews.id,
        scheduledAt: interviews.scheduledAt,
        durationMinutes: interviews.durationMinutes,
        interviewType: interviews.interviewType,
        location: interviews.location,
        sequencePosition: interviews.sequencePosition,
        roundOutcome: interviews.roundOutcome,
        candidateId: candidates.id,
        candidateName: candidates.fullName,
        candidateEmail: candidates.email,
        candidatePosition: candidates.positionApplied,
        jobOpeningTitle: jobOpenings.title,
        createdByUserId: interviews.createdByUserId,
      })
      .from(interviews)
      .innerJoin(candidates, eq(candidates.id, interviews.candidateId))
      .leftJoin(jobOpenings, eq(jobOpenings.id, candidates.jobOpeningId))
      .where(sql`${interviews.id} = ANY(${interviewIds})`);

    // Batch-fetch panel members for all interviews
    const allPanels = await this.db
      .select({
        interviewId: interviewInterviewers.interviewId,
        userId: interviewInterviewers.userId,
        fullName: employees.fullName,
        email: employees.email,
      })
      .from(interviewInterviewers)
      .innerJoin(users, eq(users.id, interviewInterviewers.userId))
      .innerJoin(employees, eq(employees.id, users.employeeId))
      .where(
        and(
          sql`${interviewInterviewers.interviewId} = ANY(${interviewIds})`,
          isNull(interviewInterviewers.excusedAt),
        ),
      );

    // Batch-fetch feedback statuses for this user across all interviews
    const feedbackRows = await this.db
      .select({ interviewId: interviewFeedback.interviewId })
      .from(interviewFeedback)
      .where(
        and(
          eq(interviewFeedback.interviewerUserId, userId),
          sql`${interviewFeedback.interviewId} = ANY(${interviewIds})`,
        ),
      );

    const submittedSet = new Set(feedbackRows.map((f) => f.interviewId));

    // Group panel members by interviewId
    const panelsByInterview = new Map<
      string,
      { userId: string; fullName: string; email: string }[]
    >();
    for (const p of allPanels) {
      const list = panelsByInterview.get(p.interviewId) ?? [];
      list.push({ userId: p.userId, fullName: p.fullName, email: p.email });
      panelsByInterview.set(p.interviewId, list);
    }

    const result: MyInterview[] = rows.map((r) => ({
      id: r.id,
      scheduledAt: r.scheduledAt.toISOString(),
      durationMinutes: r.durationMinutes,
      interviewType: r.interviewType,
      location: r.location,
      sequencePosition: r.sequencePosition,
      roundOutcome: r.roundOutcome,
      candidateId: r.candidateId,
      candidateName: r.candidateName,
      candidateEmail: r.candidateEmail,
      positionApplied: r.candidatePosition,
      jobOpeningTitle: r.jobOpeningTitle,
      panelMembers: panelsByInterview.get(r.id) ?? [],
      feedbackSubmitted: submittedSet.has(r.id),
    }));

    // Sort: upcoming first (by scheduledAt asc), then past (by scheduledAt desc)
    const now = new Date();
    result.sort((a, b) => {
      const aUp = a.scheduledAt >= now.toISOString();
      const bUp = b.scheduledAt >= now.toISOString();
      if (aUp && !bUp) return -1;
      if (!aUp && bUp) return 1;
      if (aUp) return a.scheduledAt.localeCompare(b.scheduledAt);
      return b.scheduledAt.localeCompare(a.scheduledAt);
    });

    return { interviews: result };
  }
}
