import { api } from "../procedure";
import { assignments } from "./assignments";
import { contests } from "./contests";
import { courses } from "./courses";
import { deviceAuthorizations } from "./device-authorizations";
import { feedback } from "./feedback";
import { me } from "./me";
import { notifications } from "./notifications";
import { overrides } from "./overrides";
import { problems } from "./problems";
import { rejudges } from "./rejudges";
import { submissions } from "./submissions";
import { upcoming } from "./upcoming";

export const router = api.router({
  assignments,
  contests,
  courses,
  deviceAuthorizations,
  feedback,
  me,
  notifications,
  overrides,
  problems,
  rejudges,
  submissions,
  upcoming,
});
