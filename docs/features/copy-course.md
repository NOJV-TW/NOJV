# Feature: Copy Course

Acceptance spec for `copyCourse`: a single-transaction clone of a course's structure (assignments, exams and their problem attachments) into a new course owned by the actor, without roster, submissions or history. Teachers start from Create course or from the source course’s Settings tab. Both open the same new-term schedule preview.

## Key code

- `packages/application/src/course/mutations.ts` — `copyCourse`
- `packages/application/src/shared/permissions.ts` — `canCreateCourse`, `assertCourseManager`
- `packages/application/src/course/queries.ts` — `getCopyCoursePreview`
- `packages/application/src/problem/fork.ts` — `resolveActivityProblems`
- `packages/core/src/schemas/course.ts` — `copyCourseSchema`
- `apps/web/src/routes/(app)/courses/new/from/[courseId]/+page.server.ts` — authorized preview and rate-limited course creation
- Tests: `tests/unit/application/course-copy.test.ts`

## Problem ownership

Rules from PRB-10.

- The actor's own private problems, including drafts, are reused.
- Every published public source, including the actor's own, becomes a new actor-owned private fork. Each distinct source problem is resolved once and reused across all copied activities.
- Another owner's private problem is rejected, even for admins and even if it is shared with the source course: source-course co-edit access never authorizes sharing it with the new course. A public draft fails the published-public-source check.
- Resolved problems are shared with the new course (`CourseProblem`). Library-only problems with no activity attachment are not copied.
- The new course, membership, activities, attachments, forks and library relations commit together; any failure rolls back everything.

## What is copied

| Target              | Values                                                                                                                                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Course`            | `title = newTitle.trim()`, source `description`, selected target `academicYear` and `semester`, `ownerId = actor`, not archived                                                                                                                       |
| `CourseMembership`  | exactly one: actor as `teacher`, `status: active`, `addedByUserId = actor`                                                                                                                                                                            |
| `Assessment`        | every source assignment as `draft`, `createdByUserId = actor`, new id; `title`, `summary`, `allowedLanguages`, `opensAt`, `dueAt`, `closesAt`, `totalPoints`, `maxAttemptsPerDay`, `attemptResetMinuteOfDay`, `adjustmentRules`                       |
| `Exam`              | every source exam as `draft`, `createdByUserId = actor`, new id; `title`, `summary`, `startsAt`, `dueAt`, `endsAt`, `adjustmentRules`, `totalPoints`, `allowedLanguages`, `scoringMode`, `scoreboardMode`, `submitCooldownSec`, all proctoring fields |
| `AssessmentProblem` | every attachment with its `ordinal` and `points`, `problemId` mapped under the ownership rules                                                                                                                                                        |
| `ExamProblem`       | same as `AssessmentProblem`                                                                                                                                                                                                                           |

Not copied: other memberships, library-only problems, submissions, participations, exam sessions, IP violation logs, plagiarism results, grading data (overrides, feedback, audit logs), `detachedProblemIds`, and `examPasswordEnabled` (new exams start with it off).

## Acceptance criteria

### Permission

- The actor must be allowed to create courses (`canCreateCourse`: platform teacher or admin); otherwise `ForbiddenError("Only teachers and admins can create courses.")` before any read. The Settings tab hides the copy control for such actors.
- The actor must be a platform admin, or hold a bound, active `teacher` or `ta` membership in the source course; otherwise `ForbiddenError("You do not have permission to manage this course.")`. Students, pending usernames and removed memberships are denied. Admins need no membership.

### Validation

- The new title must contain 3–120 characters after trimming.
- Unknown source: `NotFoundError(\`Course not found: ${sourceCourseId}\`)`.

### Schedule preview

- The preview lists each activity’s source opening, due and hard-close dates alongside its proposed dates in Taipei time.
- Selecting corresponding days in both terms shifts all activity dates by their calendar-day difference. Each activity accepts a separate signed day adjustment; durations, late windows, times of day and absent optional due dates are preserved.
- Teachers explicitly select the target term. An empty source course skips the scheduling controls.
- The copy transaction compares the reviewed activity IDs, titles, attachment counts and schedule timestamps with the locked source activities. A changed schedule returns 409 and requires a new preview.

### Result

- Returns `{ newCourseId }`. The actor is the sole teacher, whatever their source role; an admin copying for another teacher must change ownership afterwards.
- Every copied activity is a draft, so nothing publishes with stale timing. Source archive state is never carried: an archived source can be copied, and the copy is writable (ASM-26).
- A source with no activities yields a course with only the teacher membership.

### Concurrency and route

- The source `Course` row is locked before authorization and reads, so concurrent copies serialize and each creates its own target course.
- The creation action validates the term, schedule and title with `copyCourseSchema`. It returns 400 for invalid input and redirects to the new course overview on success.

## CLI

`nojv courses copy <courseId> --year <year> --semester <1-3> --starts <YYYY-MM-DD> [--title <title>]` reads `GET /api/courses/{courseId}/rollover`, maps the source start to the given date with no per-activity adjustments and posts `POST /api/courses/{courseId}/copies` (201 + `Location`). The other course commands (`create`, `update`, `archive`, `delete`, `members list|add|role|rename|remove`, `announcements list|create|edit|delete`, `analytics`, `problems list|add|remove`) use the same `courses` contract operations as the web forms.
