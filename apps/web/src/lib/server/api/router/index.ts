import { api } from "../procedure";
import { assignments } from "./assignments";
import { contests } from "./contests";
import { courses } from "./courses";
import { deviceAuthorizations } from "./device-authorizations";
import { me } from "./me";
import { notifications } from "./notifications";
import { problems } from "./problems";
import { submissions } from "./submissions";
import { upcoming } from "./upcoming";

export const router = api.router({
  assignments,
  contests,
  courses,
  deviceAuthorizations,
  me,
  notifications,
  problems,
  submissions,
  upcoming,
});
