import type { RequestHandler } from "./$types";

import { handleApiRequest } from "#lib/server/api/handler.js";

export const fallback: RequestHandler = (event) => handleApiRequest(event);
