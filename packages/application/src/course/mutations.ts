import {
  courseRolloverDays,
  courseUpdateSchema,
  shiftCourseDate,
  type CourseRollover,
} from "@nojv/core";
import { courseScheduleRevision } from "./schedule-revision";
import { ensurePublicProblemImageInventories } from "../shared/uploaded-image";
import { assertEffectiveTimeWindow } from "../shared/effective-time-window";
import { assertLateSubmissionPolicy } from "../shared/late-submission-policy";
import { saveActivityGrading } from "../scoring/activity-grading";
import {
  assessmentProblemRepo,
  assessmentRepo,
  courseMembershipRepo,
  courseRepo,
  examProblemRepo,
  examRepo,
  Prisma,
  runTransaction,
  prismaAdapterClient,
} from "@nojv/db";
import type { CourseAssignmentFormData, CourseCreate, CourseUpdate } from "@nojv/core";

import type { ActorContext } from "../shared/actor-context";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../shared/errors";
import { assertCourseWritable } from "../shared/course-writable";
import { assertCourseManager, canCreateCourse } from "../shared/permissions";
import { requireCourse, requireUser } from "../shared/require";
import { resolveActivityProblems } from "../problem/fork";
import { publishAssignmentInTransaction } from "../assignment/publish";
import { lockCourseForStaffMutation } from "./problem-library";
import { assignmentDueSoonInput } from "../shared/lifecycle-input";
import { getDomainOrchestration } from "../shared/orchestration";

function assertCanCreateCourse(actor: ActorContext) {
  if (!canCreateCourse(actor.platformRole)) {
    throw new ForbiddenError("Only teachers and admins can create courses.");
  }
}

export async function createCourseRecord(actor: ActorContext, payload: CourseCreate) {
  assertCanCreateCourse(actor);
  return runTransaction(async (tx) => {
    const owner = await requireUser(tx, actor.userId);
    const course = await courseRepo.withTx(tx).create({
      description: payload.description,
      ownerId: owner.id,
      title: payload.title,
      ...(payload.academicYear != null ? { academicYear: payload.academicYear } : {}),
      ...(payload.semester != null ? { semester: payload.semester } : {}),
    });

    await courseMembershipRepo.withTx(tx).create({
      addedByUserId: owner.id,
      courseId: course.id,
      joinedAt: new Date(),
      role: "teacher",
      status: "active",
      userId: owner.id,
    });

    return { course };
  });
}

function generateAssignmentId(title: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  const suffix = Date.now().toString(36).slice(-6);
  const core = base.length > 0 ? base : "assignment";
  return `${core}-${suffix}`;
}

export async function createCourseAssignmentRecord(
  actor: ActorContext,
  courseId: string,
  payload: CourseAssignmentFormData,
) {
  await runTransaction((tx) => lockCourseForStaffMutation(tx, actor, courseId));
  await ensurePublicProblemImageInventories(payload.problems.map(({ problemId }) => problemId));
  const assignment = await runTransaction(async (tx) => {
    const course = await lockCourseForStaffMutation(tx, actor, courseId);
    const creator = await requireUser(tx, actor.userId);

    const assignmentId = generateAssignmentId(payload.title);

    const closesAt = new Date(payload.allowLateSubmissions ? payload.closesAt : payload.dueAt);
    const dueAt = new Date(payload.dueAt);
    const adjustmentRules =
      payload.allowLateSubmissions && payload.latePenalty ? [payload.latePenalty] : [];
    assertEffectiveTimeWindow({
      start: new Date(payload.opensAt),
      due: dueAt,
      end: closesAt,
      fields: { start: "opensAt", due: "dueAt", end: "closesAt" },
    });
    if (payload.allowLateSubmissions && closesAt <= dueAt)
      throw new ValidationError(
        "closesAt must be later than dueAt when late submissions are allowed.",
      );
    assertLateSubmissionPolicy(adjustmentRules, dueAt, closesAt);

    const assignment = await assessmentRepo.withTx(tx).create({
      allowedLanguages: payload.allowedLanguages,
      closesAt,
      courseId: course.id,
      createdByUserId: creator.id,
      dueAt,
      opensAt: new Date(payload.opensAt),
      id: assignmentId,
      status: "draft",
      summary: "",
      title: payload.title,
      ...(payload.maxAttemptsPerDay != null
        ? { maxAttemptsPerDay: payload.maxAttemptsPerDay }
        : {}),
      ...(payload.attemptResetMinuteOfDay != null
        ? { attemptResetMinuteOfDay: payload.attemptResetMinuteOfDay }
        : {}),
      ...(adjustmentRules.length > 0 ? { adjustmentRules: adjustmentRules } : {}),
    });

    const grading = await saveActivityGrading(tx, actor, {
      type: "assignment",
      id: assignment.id,
      problems: payload.problems,
      published: payload.status === "published",
      allowedLanguages: payload.allowedLanguages,
    });
    const persisted =
      payload.status === "published"
        ? await publishAssignmentInTransaction(tx, actor, assignment)
        : assignment;

    return { ...persisted, ...grading };
  });

  if (assignment.status === "published") {
    await getDomainOrchestration().ensureAssignmentDueSoon(assignmentDueSoonInput(assignment));
  }

  return assignment;
}

export async function updateCourse(
  actor: ActorContext,
  courseId: string,
  payload: CourseUpdate,
) {
  return runTransaction(async (tx) => {
    await courseRepo.withTx(tx).lockForUpdate(courseId);
    const course = await requireCourse(tx, courseId);
    await assertCourseManager(actor, courseId, tx);
    assertCourseWritable(course);

    return courseRepo.withTx(tx).update(courseId, {
      description: payload.description,
      title: payload.title,
      academicYear: payload.academicYear ?? null,
      semester: payload.semester ?? null,
    });
  });
}

export interface CoursePatch {
  title?: string | undefined;
  description?: string | undefined;
  academicYear?: number | null | undefined;
  semester?: number | null | undefined;
  archived?: boolean | undefined;
}

export async function patchCourse(actor: ActorContext, courseId: string, patch: CoursePatch) {
  const { archived, ...fields } = patch;
  return runTransaction(async (tx) => {
    await courseRepo.withTx(tx).lockForUpdate(courseId);
    const course = await requireCourse(tx, courseId);
    await assertCourseManager(actor, courseId, tx);
    const nextArchived = archived ?? course.archived;
    if (Object.values(fields).every((value) => value === undefined)) {
      if (nextArchived === course.archived) return course;
      return courseRepo.withTx(tx).update(courseId, { archived: nextArchived });
    }
    assertCourseWritable({ archived: course.archived && nextArchived });
    const settings = courseUpdateSchema.parse({
      title: fields.title ?? course.title,
      description: fields.description ?? course.description,
      academicYear:
        fields.academicYear === undefined ? course.academicYear : fields.academicYear,
      semester: fields.semester === undefined ? course.semester : fields.semester,
    });
    return courseRepo.withTx(tx).update(courseId, {
      title: settings.title,
      description: settings.description,
      academicYear: settings.academicYear ?? null,
      semester: settings.semester ?? null,
      archived: nextArchived,
    });
  });
}

export async function deleteCourse(actor: ActorContext, courseId: string) {
  return runTransaction(async (tx) => {
    await courseRepo.withTx(tx).lockForUpdate(courseId);
    await requireCourse(tx, courseId);
    await assertCourseManager(actor, courseId, tx);

    try {
      return await courseRepo.withTx(tx).delete(courseId);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
        throw new ConflictError(
          "This course has submissions and cannot be deleted. Archive it instead.",
        );
      }
      throw err;
    }
  });
}

export async function setCourseArchived(
  actor: ActorContext,
  courseId: string,
  archived: boolean,
) {
  return runTransaction(async (tx) => {
    await courseRepo.withTx(tx).lockForUpdate(courseId);
    await requireCourse(tx, courseId);
    await assertCourseManager(actor, courseId, tx);

    return courseRepo.withTx(tx).update(courseId, { archived });
  });
}

export async function copyCourse(
  actor: ActorContext,
  sourceCourseId: string,
  rollover: CourseRollover,
): Promise<{ newCourseId: string }> {
  assertCanCreateCourse(actor);

  await runTransaction(async (tx) => {
    await courseRepo.withTx(tx).lockForUpdate(sourceCourseId);
    const source = await requireCourse(tx, sourceCourseId);
    await assertCourseManager(actor, source.id, tx);
  });
  const sourceProblems = await prismaAdapterClient.problem.findMany({
    where: {
      OR: [
        { assessmentLinks: { some: { assessment: { courseId: sourceCourseId } } } },
        { examLinks: { some: { exam: { courseId: sourceCourseId } } } },
      ],
    },
    select: { id: true },
  });
  await ensurePublicProblemImageInventories(sourceProblems.map(({ id }) => id));

  return runTransaction(async (tx) => {
    await courseRepo.withTx(tx).lockForUpdate(sourceCourseId);
    const source = await requireCourse(tx, sourceCourseId);
    await assertCourseManager(actor, source.id, tx);

    const owner = await requireUser(tx, actor.userId);

    const newCourse = await courseRepo.withTx(tx).create({
      description: source.description,
      ownerId: owner.id,
      title: rollover.newTitle,
      academicYear: rollover.academicYear,
      semester: rollover.semester,
    });

    await courseMembershipRepo.withTx(tx).create({
      addedByUserId: owner.id,
      courseId: newCourse.id,
      joinedAt: new Date(),
      role: "teacher",
      status: "active",
      userId: owner.id,
    });

    const sourceAssignments = await assessmentRepo
      .withTx(tx)
      .listByCourseIdAllWithProblems(source.id);

    const sourceExams = await examRepo.withTx(tx).listByCourseIdAllWithProblems(source.id);
    const days = courseRolloverDays(rollover.sourceStart, rollover.targetStart);
    if (rollover.scheduleRevision !== courseScheduleRevision(sourceAssignments, sourceExams)) {
      throw new ConflictError(
        "The source schedule changed. Reload the preview before creating the course.",
      );
    }
    const sourceProblemIds = [
      ...new Set(
        [...sourceAssignments, ...sourceExams].flatMap((activity) =>
          activity.problems.map(({ problemId }) => problemId),
        ),
      ),
    ];
    const resolvedProblems = await resolveActivityProblems(tx, actor, sourceProblemIds, {
      courseId: newCourse.id,
      allowDraftPrivate: true,
    });
    const copiedProblems = new Map(
      sourceProblemIds.map((id, index) => [id, resolvedProblems[index]]),
    );

    for (const a of sourceAssignments) {
      const shift = days + (rollover.adjustments[`assignment:${a.id}`] ?? 0);
      const created = await assessmentRepo.withTx(tx).create({
        allowedLanguages: a.allowedLanguages,
        closesAt: shiftCourseDate(a.closesAt, shift),
        courseId: newCourse.id,
        createdByUserId: owner.id,
        dueAt: a.dueAt ? shiftCourseDate(a.dueAt, shift) : null,
        opensAt: shiftCourseDate(a.opensAt, shift),
        status: "draft",
        summary: a.summary,
        title: a.title,
        totalPoints: a.totalPoints,
        ...(a.maxAttemptsPerDay != null ? { maxAttemptsPerDay: a.maxAttemptsPerDay } : {}),
        ...(a.attemptResetMinuteOfDay != null
          ? { attemptResetMinuteOfDay: a.attemptResetMinuteOfDay }
          : {}),
        ...(a.adjustmentRules != null ? { adjustmentRules: a.adjustmentRules } : {}),
      });

      for (const p of a.problems) {
        const problem = copiedProblems.get(p.problemId);
        if (!problem) throw new NotFoundError(`Problem not found: ${p.problemId}`);
        await assessmentProblemRepo.withTx(tx).create({
          assessmentId: created.id,
          ordinal: p.ordinal,
          points: p.points,
          problemId: problem.id,
        });
      }
    }

    for (const e of sourceExams) {
      const shift = days + (rollover.adjustments[`exam:${e.id}`] ?? 0);
      const created = await examRepo.withTx(tx).create({
        allowedLanguages: e.allowedLanguages,
        courseId: newCourse.id,
        createdByUserId: owner.id,
        endsAt: shiftCourseDate(e.endsAt, shift),
        dueAt: e.dueAt ? shiftCourseDate(e.dueAt, shift) : null,
        ...(e.adjustmentRules != null ? { adjustmentRules: e.adjustmentRules } : {}),
        ipBindingEnabled: e.ipBindingEnabled,
        ipViolationMode: e.ipViolationMode,
        ipWhitelist: e.ipWhitelist,
        ipWhitelistEnabled: e.ipWhitelistEnabled,
        pageLockEnabled: e.pageLockEnabled,
        scoreboardMode: e.scoreboardMode,
        scoringMode: e.scoringMode,
        startsAt: shiftCourseDate(e.startsAt, shift),
        status: "draft",
        submitCooldownSec: e.submitCooldownSec,
        summary: e.summary,
        title: e.title,
        totalPoints: e.totalPoints,
      });

      for (const p of e.problems) {
        const problem = copiedProblems.get(p.problemId);
        if (!problem) throw new NotFoundError(`Problem not found: ${p.problemId}`);
        await examProblemRepo.withTx(tx).create({
          examId: created.id,
          ordinal: p.ordinal,
          points: p.points,
          problemId: problem.id,
        });
      }
    }

    return { newCourseId: newCourse.id };
  });
}
