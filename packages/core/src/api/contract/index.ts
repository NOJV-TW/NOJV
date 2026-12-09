import { contests } from "./contests";
import { deviceAuthorizations } from "./device-authorizations";
import { me } from "./me";
import { notifications } from "./notifications";
import { problems } from "./problems";
import { submissions } from "./submissions";

export const contract = {
  contests,
  deviceAuthorizations,
  me,
  notifications,
  problems,
  submissions,
};
export type Contract = typeof contract;
