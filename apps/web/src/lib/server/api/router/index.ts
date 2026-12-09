import { api } from "../procedure";
import { contests } from "./contests";
import { deviceAuthorizations } from "./device-authorizations";
import { me } from "./me";
import { notifications } from "./notifications";
import { problems } from "./problems";
import { submissions } from "./submissions";

export const router = api.router({
  contests,
  deviceAuthorizations,
  me,
  notifications,
  problems,
  submissions,
});
