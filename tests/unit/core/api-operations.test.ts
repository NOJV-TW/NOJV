import { describe, expect, it } from "vitest";

import {
  apiOperations,
  findApiOperation,
  isClientVersionSupported,
  MIN_CLIENT_VERSION,
  parseClientHeader,
  UNRELEASED_CLIENT_VERSION,
} from "@nojv/core/api";

describe("API contract operations", () => {
  it("matches templated paths and prefers literal segments", () => {
    expect(findApiOperation("GET", "/api/submissions/sub_1")?.key).toBe("submissions.get");
    expect(findApiOperation("GET", "/api/submissions/history")?.key).toBe(
      "submissions.history",
    );
    expect(findApiOperation("GET", "/api/submissions/pending")?.key).toBe(
      "submissions.pending",
    );
    expect(findApiOperation("GET", "/api/notifications/unread-count")).toBeUndefined();
    expect(findApiOperation("POST", "/api/livez")).toBeUndefined();
  });

  it("accepts CLI credentials only where the contract says so", () => {
    expect(findApiOperation("POST", "/api/submissions")?.meta.credentials).toBe(true);
    expect(findApiOperation("GET", "/api/submissions/pending")?.meta.credentials).toBe(false);
    expect(findApiOperation("POST", "/api/device-authorizations")?.meta.credentials).toBe(
      false,
    );
  });

  it("has unique method and path pairs", () => {
    const keys = apiOperations.map((op) => `${op.method} ${op.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("client header", () => {
  it("parses any lowercase client name with a semver", () => {
    expect(parseClientHeader("cli/1.2.3")).toEqual({ name: "cli", version: "1.2.3" });
    expect(parseClientHeader("sdk/0.1.0-beta.1")).toEqual({ name: "sdk", version: "0.1.0" });
    expect(parseClientHeader("my-tool/0.1.0")).toEqual({ name: "my-tool", version: "0.1.0" });
    expect(parseClientHeader("curl")).toBeNull();
    expect(parseClientHeader("CLI/1.2.3")).toBeNull();
    expect(parseClientHeader("cli/1.2")).toBeNull();
    expect(parseClientHeader(null)).toBeNull();
  });

  it("compares versions numerically", () => {
    expect(isClientVersionSupported("0.10.0", "0.9.0")).toBe(true);
    expect(isClientVersionSupported("0.1.0", "0.1.0")).toBe(true);
    expect(isClientVersionSupported("0.0.9", "0.1.0")).toBe(false);
  });

  it("accepts an unreleased build from source at any minimum", () => {
    expect(isClientVersionSupported(UNRELEASED_CLIENT_VERSION)).toBe(true);
    expect(isClientVersionSupported(UNRELEASED_CLIENT_VERSION, "1.4.3")).toBe(true);
    expect(isClientVersionSupported("0.0.1", MIN_CLIENT_VERSION)).toBe(false);
  });
});
