import { courseScheduleRevision } from "./schedule-revision";
import type { ActorContext } from "../shared/actor-context";
import { assertCourseManager, canCreateCourse } from "../shared/permissions";
import { ForbiddenError, NotFoundError } from "../shared/errors";
import {
  assessmentRepo,
  courseMembershipRepo,
  courseRepo,
  examRepo,
  problemRepo,
} from "@nojv/db";
import type { CourseRole, Language, PlatformRole } from "@nojv/core";

import * as announcementDomain from "../announcement";

interface ActorRoleHint {
  platformRole: PlatformRole;
}

export interface CourseMemberRecord {
  courseRole: CourseRole;
  displayName: string;
  email: string;
  username: string | null;
  platformRole: PlatformRole;
  userId: string;
}

export interface AssessmentRecord {
  allowedLanguages: Language[];
  closesAt: string;
  dueAt: string | null;
  id: string;
  opensAt: string;
  problemIds: string[];
  summary: string;
  title: string;
}

export async function findCourseWithMembership(courseId: string, userId: string) {
  return courseRepo.findByIdWithUserMembership(courseId, userId);
}

export async function getCourseHeaderById(courseId: string, userId: string) {
  return courseRepo.findByIdWithHeader(courseId, userId);
}

export function listCopySources(actor: ActorContext) {
  if (!canCreateCourse(actor.platformRole))
    throw new ForbiddenError("Only teachers and admins can create courses.");
  return courseRepo.listCopySources(actor.userId, actor.platformRole === "admin");
}

export async function getCopyCoursePreview(actor: ActorContext, courseId: string) {
  if (!canCreateCourse(actor.platformRole))
    throw new ForbiddenError("Only teachers and admins can create courses.");
  await assertCourseManager(actor, courseId);
  const course = await courseRepo.findById(courseId);
  if (!course) throw new NotFoundError("Course not found.");
  const [assignments, exams] = await Promise.all([
    assessmentRepo.copyPreviewByCourseId(courseId),
    examRepo.copyPreviewByCourseId(courseId),
  ]);
  const activities = [
    ...assignments.map((a) => ({
      key: `assignment:${a.id}`,
      kind: "assignment" as const,
      title: a.title,
      start: a.opensAt.toISOString(),
      due: a.dueAt?.toISOString() ?? null,
      end: a.closesAt.toISOString(),
      problems: a._count.problems,
    })),
    ...exams.map((e) => ({
      key: `exam:${e.id}`,
      kind: "exam" as const,
      title: e.title,
      start: e.startsAt.toISOString(),
      due: e.dueAt?.toISOString() ?? null,
      end: e.endsAt.toISOString(),
      problems: e._count.problems,
    })),
  ].sort((a, b) => a.start.localeCompare(b.start) || a.key.localeCompare(b.key));
  return {
    title: course.title,
    academicYear: course.academicYear,
    semester: course.semester,
    scheduleRevision: courseScheduleRevision(assignments, exams),
    activities,
  };
}

export async function listCourseCards(userId?: string) {
  const persistedCourses = await courseRepo.listCards(userId);

  return persistedCourses.map((course) => ({
    assignmentCount: course._count.assessments,
    memberCount: course._count.memberships,
    id: course.id,
    title: course.title,
  }));
}

export interface CourseListingCard {
  id: string;
  title: string;
  description: string;
  ownerDisplayName: string;
  role: CourseRole;
  archived: boolean;
  academicYear: number | null;
  semester: number | null;
  studentCount: number;
  assignmentCount: number;
  examCount: number;
  openAssignments: number;
  draftAssignments: number | null;
  upcomingExams: number;
  myDueCount: number;
  myUpcomingCount: number;
  myAllCaughtUp: boolean;
}

export async function listForUserWithCards(userId: string): Promise<{
  enrolled: CourseListingCard[];
  managing: CourseListingCard[];
}> {
  const memberships = await courseMembershipRepo.listActiveForUser(userId);
  if (memberships.length === 0) return { enrolled: [], managing: [] };

  const roleByCourseId = new Map<string, CourseRole>();
  for (const m of memberships) {
    roleByCourseId.set(m.courseId, m.role);
  }
  const courseIds = [...roleByCourseId.keys()];
  const managedCourseIds = courseIds.filter((id) => roleByCourseId.get(id) !== "student");

  const now = new Date();
  const [courses, openGroups, draftGroups, upcomingExamGroups] = await Promise.all([
    courseRepo.findManyForCards(courseIds, managedCourseIds),
    assessmentRepo.groupOpenCountsByCourse(courseIds, now),
    assessmentRepo.groupDraftCountsByCourse(managedCourseIds),
    examRepo.groupUpcomingCountsByCourse(courseIds, now),
  ]);

  const openByCourseId = new Map(openGroups.map((g) => [g.courseId, g._count._all]));
  const draftByCourseId = new Map(draftGroups.map((g) => [g.courseId, g._count._all]));
  const upcomingExamsByCourseId = new Map(
    upcomingExamGroups.map((g) => [g.courseId, g._count._all]),
  );

  const cards: CourseListingCard[] = courses.map((course) => {
    const role = roleByCourseId.get(course.id) ?? "student";
    const openAssignments = openByCourseId.get(course.id) ?? 0;
    const draftAssignments = role === "student" ? null : (draftByCourseId.get(course.id) ?? 0);
    const upcomingExams = upcomingExamsByCourseId.get(course.id) ?? 0;

    const myDueCount = openAssignments;
    const myUpcomingCount = upcomingExams;

    return {
      id: course.id,
      title: course.title,
      description: course.description,
      ownerDisplayName: course.owner.name,
      role,
      archived: course.archived,
      academicYear: course.academicYear,
      semester: course.semester,
      studentCount: course._count.memberships,
      assignmentCount: course._count.assessments,
      examCount: course._count.exams,
      openAssignments,
      draftAssignments,
      upcomingExams,
      myDueCount,
      myUpcomingCount,
      myAllCaughtUp: myDueCount === 0 && myUpcomingCount === 0,
    };
  });

  const enrolled: CourseListingCard[] = [];
  const managing: CourseListingCard[] = [];
  for (const card of cards) {
    if (card.role === "student") enrolled.push(card);
    else managing.push(card);
  }

  return { enrolled, managing };
}

export async function getDashboardStats() {
  const [problems, courses] = await Promise.all([
    problemRepo.countPublic(),
    courseRepo.count(),
  ]);

  return { courses, problems };
}

export async function listAnnouncements(actor?: ActorRoleHint | null) {
  return announcementDomain.listPublicAnnouncements(actor);
}

export async function listUpcomingAssignments(userId: string) {
  const assignments = await assessmentRepo.listUpcoming(userId, new Date(), 10);

  return assignments.map((a) => ({
    closesAt: a.closesAt.toISOString(),
    courseId: a.course.id,
    courseTitle: a.course.title,
    dueAt: a.dueAt?.toISOString() ?? null,
    id: a.id,
    opensAt: a.opensAt.toISOString(),
    title: a.title,
  }));
}
