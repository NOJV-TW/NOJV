import type { Session, User } from "better-auth";
import type { SessionUser } from "@nojv/core";
import type { ActorContext } from "#lib/server/auth.js";
import type { VerifiedApiTokenContext, proctoringDomain } from "@nojv/application";

declare global {
  namespace App {
    interface Locals {
      session: (Session & { examPassword?: boolean }) | null;
      sessionUser: SessionUser | null;
      user: User | null;
      apiToken: (VerifiedApiTokenContext & { client: string }) | null;
      apiTokenActor: ActorContext | null;
      adminAccessActive: boolean;
      requestId: string;
      examGate: {
        entityId: string;
        verdict: proctoringDomain.ProctoringVerdict;
      } | null;
    }
  }
}

export {};
