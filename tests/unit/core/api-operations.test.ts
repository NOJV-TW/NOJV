import { describe, expect, it } from "vitest";

import {
  apiOperations,
  findApiOperation,
  isClientVersionSupported,
  parseClientHeader,
} from "@nojv/core/api";

describe("API contract operations", () => {
  it("matches templated paths and prefers literal segments", () => {
    expect(findApiOperation("GET", "/api/submissions/sub_1")?.key).toBe("submissions.get");
    expect(findApiOperation("GET", "/api/submissions/history")?.key).toBe(
      "submissions.history",
    );
    expect(findApiOperation("GET", "/api/notifications/unread-count")?.key).toBe(
      "notifications.unreadCount",
    );
    expect(findApiOperation("POST", "/api/livez")).toBeUndefined();
  });

  it("accepts CLI credentials only where the contract says so", () => {
    expect(findApiOperation("POST", "/api/submissions")?.meta.credentials).toBe(true);
    expect(findApiOperation("GET", "/api/submissions/history")?.meta.credentials).toBe(false);
    expect(findApiOperation("POST", "/api/device-authorizations")?.meta.credentials).toBe(
      false,
    );
  });

  it("keeps every operation private until it is deliberately published", () => {
    expect(apiOperations.filter((op) => op.meta.public)).toEqual([]);
  });

  it("has unique method and path pairs", () => {
    const keys = apiOperations.map((op) => `${op.method} ${op.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("client header", () => {
  it("parses cli and sdk versions", () => {
    expect(parseClientHeader("cli/1.2.3")).toEqual({ kind: "cli", version: "1.2.3" });
    expect(parseClientHeader("sdk/0.1.0-beta.1")).toEqual({ kind: "sdk", version: "0.1.0" });
    expect(parseClientHeader("curl/8.0.0")).toBeNull();
    expect(parseClientHeader(null)).toBeNull();
  });

  it("compares versions numerically", () => {
    expect(isClientVersionSupported("0.10.0", "0.9.0")).toBe(true);
    expect(isClientVersionSupported("0.1.0", "0.1.0")).toBe(true);
    expect(isClientVersionSupported("0.0.9", "0.1.0")).toBe(false);
  });
});
