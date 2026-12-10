import { z } from "zod";

import { adminModeRequestSchema } from "../../schemas/user";
import { op } from "../base";

const tags = ["Account"];

export const account = {
  setAvatar: op
    .route({
      method: "PUT",
      path: "/account/avatar",
      tags,
      summary: "Replace your avatar with a webp image",
    })
    .input(z.object({ file: z.file() }))
    .output(z.object({ image: z.string() })),
  deleteAvatar: op.route({
    method: "DELETE",
    path: "/account/avatar",
    tags,
    summary: "Remove your avatar",
    successStatus: 204,
  }),
  claimOnboardingTour: op
    .route({
      method: "POST",
      path: "/account/onboarding-tour",
      tags,
      summary: "Claim the first-visit tour; true only the first time",
    })
    .output(z.object({ show: z.boolean() })),
  cliAccess: op
    .route({
      method: "GET",
      path: "/api-token-access",
      tags,
      summary: "Whether the CLI sign-ins page needs a security factor or a fresh verification",
    })
    .output(z.object({ setupRequired: z.boolean(), verificationRequired: z.boolean() })),
  setAdminMode: op
    .route({
      method: "POST",
      path: "/admin-mode",
      tags,
      summary: "Enter or leave Admin mode for this session",
    })
    .input(adminModeRequestSchema)
    .output(z.object({ active: z.boolean(), verificationRequired: z.boolean().optional() })),
  uploadImage: op
    .route({
      method: "POST",
      path: "/uploads/image",
      tags,
      summary: "Upload an image, or copy one from an HTTPS URL, into your own storage",
      successStatus: 201,
      outputStructure: "detailed",
    })
    .input(
      z.object({
        image: z.file().optional(),
        url: z.string().trim().max(2048).optional(),
      }),
    )
    .output(
      z.object({
        headers: z.object({ location: z.string() }),
        body: z.object({ url: z.string() }),
      }),
    ),
};
