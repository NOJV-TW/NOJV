import { api } from "../procedure";
import { assignments } from "./assignments";
import { clarifications } from "./clarifications";
import { contests } from "./contests";
import { courses } from "./courses";
import { deviceAuthorizations } from "./device-authorizations";
import { exams } from "./exams";
import { me } from "./me";
import { notifications } from "./notifications";
import { plagiarism } from "./plagiarism";
import { posts } from "./posts";
import { problems } from "./problems";
import { submissions } from "./submissions";
import { upcoming } from "./upcoming";

export const router = api.router({
  assignments,
  clarifications,
  contests,
  courses,
  deviceAuthorizations,
  exams,
  me,
  notifications,
  plagiarism,
  posts,
  problems,
  submissions,
  upcoming,
});
