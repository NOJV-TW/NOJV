import { arg, int, nothingToChange, required, str, textFrom, time } from "../lib/args";
import { confirm, type Command } from "../lib/command";
import { UsageError } from "../lib/errors";
import { localTime, table } from "../lib/format";
import { membershipFor } from "../lib/members";
import { problemArg } from "../lib/problem-ref";

const yes = {
  yes: { type: "boolean", description: "Do it; without it, only show what would happen" },
} as const;

const term = {
  year: { type: "string", description: "Academic year in the ROC calendar, 100-999" },
  semester: { type: "string", description: "Semester: 1, 2 or 3 (summer)" },
} as const;

export const courseCommands: Command[] = [
  {
    path: ["courses", "create"],
    summary: "Create a course",
    usage: "--title <title> --description <text> [--year <year> --semester <1-3>]",
    options: {
      title: { type: "string", description: "Course title" },
      description: { type: "string", description: "Course description" },
      ...term,
    },
    async run(ctx, values) {
      const client = await ctx.client();
      const { body } = await client.courses.create({
        title: required(values, "title"),
        description: required(values, "description"),
        academicYear: int(values, "year", { min: 100, max: 999 }),
        semester: int(values, "semester", { min: 1, max: 3 }),
      });
      ctx.out(`Created course ${body.id}: ${body.title}`);
      return body;
    },
  },
  {
    path: ["courses", "copy"],
    summary: "Copy a course into a new term, shifting its schedule to a new start date",
    usage: "<courseId> --year <year> --semester <1-3> --starts <YYYY-MM-DD> [--title <title>]",
    positionals: 1,
    options: {
      ...term,
      starts: {
        type: "string",
        description: "First day of the new term (YYYY-MM-DD); the schedule shifts to match",
      },
      title: { type: "string", description: "Title of the new course (default: the source's)" },
    },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const source = arg(positionals, 0, "courseId");
      const preview = await client.courses.rollover({ courseId: source });
      const { body } = await client.courses.copy({
        courseId: source,
        newTitle: str(values, "title") ?? preview.title,
        academicYear: required(values, "year", (v, n) => int(v, n, { min: 100, max: 999 })),
        semester: required(values, "semester", (v, n) => int(v, n, { min: 1, max: 3 })),
        sourceStart: preview.sourceStart,
        targetStart: required(values, "starts"),
        scheduleRevision: preview.scheduleRevision,
      });
      ctx.out(
        `Created course ${body.id}: ${body.title} with ${String(preview.activities.length)} activities`,
      );
      return body;
    },
  },
  {
    path: ["courses", "update"],
    summary: "Change a course's title, description or term",
    usage:
      "<courseId> [--title <title>] [--description <text>] [--year <year> --semester <1-3>]",
    positionals: 1,
    options: {
      title: { type: "string", description: "New title" },
      description: { type: "string", description: "New description" },
      ...term,
    },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const course = await client.courses.update({
        courseId: arg(positionals, 0, "courseId"),
        ...nothingToChange({
          title: str(values, "title"),
          description: str(values, "description"),
          academicYear: int(values, "year", { min: 100, max: 999 }),
          semester: int(values, "semester", { min: 1, max: 3 }),
        }),
      });
      ctx.out(`Updated course ${course.id}: ${course.title}`);
      return course;
    },
  },
  {
    path: ["courses", "archive"],
    summary: "Archive a course (read-only), or restore it with --undo",
    usage: "<courseId> [--undo]",
    positionals: 1,
    options: { undo: { type: "boolean", description: "Restore an archived course" } },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const course = await client.courses.update({
        courseId: arg(positionals, 0, "courseId"),
        archived: values.undo !== true,
      });
      ctx.out(`${course.title} is ${course.archived ? "archived" : "active"}.`);
      return course;
    },
  },
  {
    path: ["courses", "delete"],
    summary: "Delete a course that has no submissions",
    usage: "<courseId> --yes",
    positionals: 1,
    options: yes,
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const course = await client.courses.get({ courseId: arg(positionals, 0, "courseId") });
      const preview = confirm(
        ctx,
        values,
        `delete course ${course.id} (${course.title}) and its ${String(course.studentCount)} memberships`,
        { deleted: false, course },
      );
      if (preview) return preview;
      await client.courses.delete({ courseId: course.id });
      ctx.out(`Deleted course ${course.title}.`);
      return { deleted: true, course };
    },
  },
  {
    path: ["courses", "members", "list"],
    summary: "List course members",
    usage: "<courseId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const client = await ctx.client();
      const members = await client.courses.members({
        courseId: arg(positionals, 0, "courseId"),
      });
      ctx.out(
        table(
          members.items.map((m) => ({ ...m, pending: m.isPending })),
          ["username", "name", "role", "pending", "email"],
        ),
      );
      return members;
    },
  },
  {
    path: ["courses", "members", "add"],
    summary: "Add members by username; unknown usernames wait until they sign up",
    usage: "<courseId> <username>... [--ta]",
    positionals: Infinity,
    options: { ta: { type: "boolean", description: "Add them as teaching assistants" } },
    async run(ctx, values, positionals) {
      const courseId = arg(positionals, 0, "courseId");
      const usernames = positionals.slice(1);
      if (usernames.length === 0) throw new UsageError("Pass at least one username.");
      const client = await ctx.client();
      const result = await client.courses.addMembers({
        courseId,
        usernames,
        role: values.ta === true ? "ta" : "student",
      });
      ctx.out(
        `Added ${String(result.added)} (${String(result.pendingCreated)} pending, ${String(result.reactivated)} reactivated, ${String(result.skipped)} skipped).`,
      );
      return result;
    },
  },
  {
    path: ["courses", "members", "role"],
    summary: "Change a member's role",
    usage: "<courseId> <username> <student|ta>",
    positionals: 3,
    async run(ctx, _values, positionals) {
      const role = positionals[2];
      if (role !== "student" && role !== "ta")
        throw new UsageError("The role must be student or ta.");
      const client = await ctx.client();
      const course = arg(positionals, 0, "courseId");
      const username = arg(positionals, 1, "username");
      const member = await membershipFor(client, course, username);
      const updated = await client.courses.updateMember({
        courseId: course,
        membershipId: member.membershipId,
        role,
      });
      ctx.out(`${username} is now ${updated.role}.`);
      return updated;
    },
  },
  {
    path: ["courses", "members", "rename"],
    summary: "Correct the username of a member who has not signed up yet",
    usage: "<courseId> <username> <newUsername>",
    positionals: 3,
    async run(ctx, _values, positionals) {
      const client = await ctx.client();
      const course = arg(positionals, 0, "courseId");
      const username = arg(positionals, 1, "username");
      const newUsername = arg(positionals, 2, "newUsername");
      const member = await membershipFor(client, course, username);
      const updated = await client.courses.updateMember({
        courseId: course,
        membershipId: member.membershipId,
        username: newUsername,
      });
      ctx.out(`${username} is now ${updated.username ?? newUsername}.`);
      return updated;
    },
  },
  {
    path: ["courses", "members", "remove"],
    summary: "Remove a member from a course",
    usage: "<courseId> <username> --yes",
    positionals: 2,
    options: yes,
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const course = arg(positionals, 0, "courseId");
      const member = await membershipFor(client, course, arg(positionals, 1, "username"));
      const preview = confirm(
        ctx,
        values,
        `remove ${member.username ?? member.name} (${member.role}) from the course`,
        { removed: false, member },
      );
      if (preview) return preview;
      await client.courses.removeMember({
        courseId: course,
        membershipId: member.membershipId,
      });
      ctx.out(`Removed ${member.username ?? member.name}.`);
      return { removed: true, member };
    },
  },
  {
    path: ["courses", "announcements", "list"],
    summary: "List course announcements",
    usage: "<courseId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const client = await ctx.client();
      const result = await client.courses.announcements({
        courseId: arg(positionals, 0, "courseId"),
      });
      ctx.out(
        table(
          result.items.map((a) => ({ ...a, createdAt: localTime(a.createdAt) })),
          ["id", "title", "pinned", "createdAt", "authorName"],
        ),
      );
      return result;
    },
  },
  {
    path: ["courses", "announcements", "create"],
    summary: "Post a course announcement",
    usage:
      "<courseId> --title <title> (--body <text> | --body-file <file>) [--pin] [--expires <time>]",
    positionals: 1,
    options: {
      title: { type: "string", description: "Announcement title" },
      body: { type: "string", description: "Announcement text (Markdown)" },
      "body-file": { type: "string", description: "Read the text from a file, or - for stdin" },
      pin: { type: "boolean", description: "Pin it to the top" },
      expires: {
        type: "string",
        description: 'When it stops showing: 2026-12-17, "2026-12-17 23:59" or ISO 8601',
      },
    },
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const content = await textFrom(ctx, values, { text: "body", file: "body-file" });
      if (!content) throw new UsageError("Missing --body or --body-file.");
      const { body } = await client.courses.createAnnouncement({
        courseId: arg(positionals, 0, "courseId"),
        title: required(values, "title"),
        content,
        pinned: values.pin === true,
        expiresAt: time(values, "expires") ?? null,
      });
      ctx.out(`Posted announcement ${body.id}.`);
      return body;
    },
  },
  {
    path: ["courses", "announcements", "update"],
    summary: "Edit, pin, unpin or change the expiry of an announcement",
    usage:
      "<courseId> <announcementId> [--title <title>] [--body <text> | --body-file <file>] [--pin | --unpin] [--expires <time|none>]",
    positionals: 2,
    options: {
      title: { type: "string", description: "New title" },
      body: { type: "string", description: "New text (Markdown)" },
      "body-file": {
        type: "string",
        description: "Read the new text from a file, or - for stdin",
      },
      pin: { type: "boolean", description: "Pin it to the top" },
      unpin: { type: "boolean", description: "Unpin it" },
      expires: {
        type: "string",
        description:
          'New expiry (2026-12-17, "2026-12-17 23:59" or ISO 8601), or none to clear it',
      },
    },
    async run(ctx, values, positionals) {
      const courseId = arg(positionals, 0, "courseId");
      const announcementId = arg(positionals, 1, "announcementId");
      const patch = nothingToChange({
        title: str(values, "title"),
        content: await textFrom(ctx, values, { text: "body", file: "body-file" }),
        pinned: values.pin === true ? true : values.unpin === true ? false : undefined,
        expiresAt: str(values, "expires") === "none" ? null : time(values, "expires"),
      });
      const client = await ctx.client();
      const updated = await client.courses.updateAnnouncement({
        courseId,
        announcementId,
        ...patch,
      });
      ctx.out(`Updated announcement ${updated.id}.`);
      return updated;
    },
  },
  {
    path: ["courses", "announcements", "delete"],
    summary: "Delete an announcement",
    usage: "<courseId> <announcementId> --yes",
    positionals: 2,
    options: yes,
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const course = arg(positionals, 0, "courseId");
      const id = arg(positionals, 1, "announcementId");
      const { items } = await client.courses.announcements({ courseId: course });
      const announcement = items.find((a) => a.id === id);
      const preview = confirm(
        ctx,
        values,
        `delete announcement ${id}${announcement ? ` (${announcement.title})` : ""}`,
        { deleted: false, announcement },
      );
      if (preview) return preview;
      await client.courses.deleteAnnouncement({ courseId: course, announcementId: id });
      ctx.out(`Deleted announcement ${id}.`);
      return { deleted: true, announcement };
    },
  },
  {
    path: ["courses", "analytics"],
    summary:
      "Course statistics for staff: assignment averages, hardest problems, students at risk",
    usage: "<courseId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const client = await ctx.client();
      const stats = await client.courses.analytics({
        courseId: arg(positionals, 0, "courseId"),
      });
      ctx.out(
        `${String(stats.studentCount)} students, ${String(stats.assessmentCount)} assignments`,
      );
      ctx.out(table(stats.assessmentSummaries, ["title", "avgScore", "completionRate"]));
      ctx.out(
        `\nHardest problems:\n${table(stats.hardestProblems, ["title", "attempters", "solvers", "acRate"])}`,
      );
      ctx.out(
        `\nStudents at risk:\n${table(stats.studentsAtRisk, ["username", "name", "reason"])}`,
      );
      return stats;
    },
  },
  {
    path: ["courses", "problems", "list"],
    summary: "List the course problem library",
    usage: "<courseId>",
    positionals: 1,
    async run(ctx, _values, positionals) {
      const client = await ctx.client();
      const result = await client.courses.problems({
        courseId: arg(positionals, 0, "courseId"),
      });
      ctx.out(table(result.items, ["id", "displayId", "title", "status", "visibility"]));
      return result;
    },
  },
  {
    path: ["courses", "problems", "add"],
    summary: "Add problems to the course library",
    usage: "<courseId> <problem>...",
    positionals: Infinity,
    async run(ctx, _values, positionals) {
      const courseId = arg(positionals, 0, "courseId");
      const problemIds = await Promise.all(
        positionals.slice(1).map((ref) => problemArg(ctx, ref)),
      );
      if (problemIds.length === 0) throw new UsageError("Pass at least one problem.");
      const client = await ctx.client();
      const result = await client.courses.addProblems({
        courseId,
        problemIds,
      });
      ctx.out(`Library now includes ${result.problemIds.join(", ")}.`);
      return result;
    },
  },
  {
    path: ["courses", "problems", "remove"],
    summary: "Remove a problem from the course library",
    usage: "<courseId> <problem> --yes",
    positionals: 2,
    options: yes,
    async run(ctx, values, positionals) {
      const client = await ctx.client();
      const course = arg(positionals, 0, "courseId");
      const id = await problemArg(ctx, arg(positionals, 1, "problem"));
      const preview = confirm(ctx, values, `remove problem ${id} from the course library`, {
        removed: false,
        problemId: id,
      });
      if (preview) return preview;
      await client.courses.removeProblem({ courseId: course, problemId: id });
      ctx.out(`Removed ${id} from the library.`);
      return { removed: true, problemId: id };
    },
  },
];
