import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { GET } from "../../../apps/web/src/routes/docs/api/+server";

describe("API docs theme integration", () => {
  it("serves the shared theme bridge and light card overrides", async () => {
    const response = await GET({} as Parameters<typeof GET>[0]);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain('const siteThemeKey = "nojv-theme"');
    expect(html).toContain('const scalarThemeKey = "colorMode"');
    expect(html).toContain("body.light-mode .scalar-app .dark-mode");
    expect(html).toContain("--scalar-background-2: #f6f6f6");
  });
});

describe("API docs content security policy", () => {
  it("serves a strict route CSP that only allows same-origin and hashed inline scripts", async () => {
    const response = await GET({} as Parameters<typeof GET>[0]);
    const html = await response.text();
    const csp = response.headers.get("content-security-policy") ?? "";
    const directives = new Map(
      csp.split(";").map((directive) => {
        const [name = "", ...sources] = directive.trim().split(/\s+/);
        return [name, sources] as const;
      }),
    );
    const inlineScripts = Array.from(
      html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g),
      ([, body = ""]) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
    );

    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("connect-src")).toEqual(["'self'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(inlineScripts).toHaveLength(2);
    expect(directives.get("script-src")).toEqual(["'self'", ...inlineScripts]);
  });

  it("loads Scalar only from the self-hosted bundle", async () => {
    const response = await GET({} as Parameters<typeof GET>[0]);
    const html = await response.text();
    const scriptSources = Array.from(
      html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g),
      ([, src]) => src,
    );

    expect(scriptSources).toHaveLength(1);
    expect(scriptSources[0]).toMatch(/^\/(?!\/)\S*standalone[\w.-]*\.js$/);
    expect(html).not.toContain("cdn.jsdelivr.net");
    expect(html).not.toMatch(/\bimport\s.*from\s+['"]https?:/);
  });
});
