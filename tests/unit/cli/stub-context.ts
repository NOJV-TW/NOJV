import type { NojvClient } from "../../../packages/cli/src/lib/client";
import { Context } from "../../../packages/cli/src/lib/command";

export class StubContext extends Context {
  constructor(
    cwd: string,
    private readonly stub?: unknown,
  ) {
    super(true, "test", "http://localhost:5173", cwd);
  }

  override client(): Promise<NojvClient> {
    if (!this.stub) return Promise.reject(new Error("unexpected client call"));
    return Promise.resolve(this.stub as NojvClient);
  }
}
