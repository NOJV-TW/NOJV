import { account } from "./account";
import { assignments } from "./assignments";
import { clarifications } from "./clarifications";
import { contests } from "./contests";
import { courses } from "./courses";
import { drafts } from "./drafts";
import { deviceAuthorizations } from "./device-authorizations";
import { exams } from "./exams";
import { feedback } from "./feedback";
import { me } from "./me";
import { notifications } from "./notifications";
import { overrides } from "./overrides";
import { plagiarism } from "./plagiarism";
import { posts } from "./posts";
import { problems } from "./problems";
import { rejudges } from "./rejudges";
import { submissions } from "./submissions";
import { upcoming } from "./upcoming";

export const contract = {
  account,
  assignments,
  clarifications,
  contests,
  courses,
  deviceAuthorizations,
  drafts,
  exams,
  feedback,
  me,
  notifications,
  overrides,
  plagiarism,
  posts,
  problems,
  rejudges,
  submissions,
  upcoming,
};
export type Contract = typeof contract;
