import { z } from "zod";

import { anonymous } from "../base";

const tags = ["Sign-in"];

export const deviceAuthorizations = {
  start: anonymous
    .route({
      method: "POST",
      path: "/device-authorizations",
      tags,
      summary: "Start a browser sign-in for the CLI (RFC 8628)",
      successStatus: 201,
    })
    .input(z.object({ clientName: z.string().trim().max(80).default("nojv CLI") }))
    .output(
      z.object({
        deviceCode: z.string(),
        userCode: z.string(),
        verificationUri: z.string(),
        verificationUriComplete: z.string(),
        expiresIn: z.number().int(),
        interval: z.number().int(),
      }),
    ),
  token: anonymous
    .route({
      method: "POST",
      path: "/device-authorizations/token",
      tags,
      summary: "Exchange an approved device code for a CLI credential",
    })
    .input(z.object({ deviceCode: z.string().min(1).max(128) }))
    .output(
      z.object({
        accessToken: z.string(),
        tokenType: z.literal("Bearer"),
        expiresAt: z.iso.datetime(),
      }),
    ),
};
