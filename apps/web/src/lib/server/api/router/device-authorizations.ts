import { apiTokenDomain } from "@nojv/application";

import { api } from "../procedure";

export const deviceAuthorizations = {
  start: api.deviceAuthorizations.start.handler(async ({ context, input }) => {
    const started = await apiTokenDomain.startDeviceAuthorization(input);
    const verificationUri = new URL("/device", context.event.url.origin).toString();
    return {
      ...started,
      verificationUri,
      verificationUriComplete: `${verificationUri}?code=${encodeURIComponent(started.userCode)}`,
    };
  }),
  token: api.deviceAuthorizations.token.handler(({ input }) =>
    apiTokenDomain.pollDeviceAuthorization(input),
  ),
};
