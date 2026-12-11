import { createHash } from "node:crypto";

import scalarBundle from "@scalar/api-reference/dist/browser/standalone.js?url";
import { ScalarApiReference } from "@scalar/sveltekit";
import type { RequestHandler } from "./$types";

const LIGHT_MODE_CARD_CSS = `
body.light-mode .scalar-app .dark-mode {
  --scalar-background-1: #ffffff;
  --scalar-background-2: #f6f6f6;
  --scalar-background-3: #e7e7e7;
  --scalar-color-1: #1b1b1b;
  --scalar-color-2: #757575;
  --scalar-color-3: #8e8e8e;
  --scalar-border-color: #dfdfdf;
  color-scheme: light;
}
`;

const THEME_BRIDGE = `<script>
(() => {
  try {
    const siteThemeKey = "nojv-theme";
    const scalarThemeKey = "colorMode";
    const nativeSetItem = Storage.prototype.setItem;
    const isExplicitTheme = (value) => value === "light" || value === "dark";
    const write = (key, value) => nativeSetItem.call(localStorage, key, value);
    const resolveSiteTheme = () => {
      const stored = localStorage.getItem(siteThemeKey);
      if (isExplicitTheme(stored)) return stored;
      return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    };

    write(scalarThemeKey, resolveSiteTheme());
    Storage.prototype.setItem = function (key, value) {
      nativeSetItem.call(this, key, value);
      if (this === localStorage && key === scalarThemeKey && isExplicitTheme(value)) {
        nativeSetItem.call(this, siteThemeKey, value);
      }
    };

    addEventListener("storage", (event) => {
      if (event.key === siteThemeKey) {
        write(scalarThemeKey, resolveSiteTheme());
        location.reload();
      } else if (event.key === scalarThemeKey && isExplicitTheme(event.newValue)) {
        write(siteThemeKey, event.newValue);
        location.reload();
      }
    });

    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (localStorage.getItem(siteThemeKey) === "system") {
        write(scalarThemeKey, resolveSiteTheme());
        location.reload();
      }
    });
  } catch {
    // Scalar still owns its own theme if storage is unavailable.
  }
})();
</script>`;

const render = ScalarApiReference({
  cdn: scalarBundle,
  url: "/api/openapi.json",
  layout: "modern",
  theme: "bluePlanet",
  customCss: LIGHT_MODE_CARD_CSS,
  defaultHttpClient: {
    targetKey: "shell",
    clientKey: "curl",
  },
  documentDownloadType: "both",
  showSidebar: true,
  showOperationId: true,
  defaultOpenAllTags: true,
  hideTestRequestButton: true,
  hideClientButton: true,
  metaData: {
    title: "NOJV API reference",
    description: "HTTP API behind the NOJV web app and the nojv CLI",
  },
  agent: {
    disabled: true,
  },
  mcp: {
    disabled: true,
  },
  telemetry: false,
  withDefaultFonts: false,
  showDeveloperTools: "never",
});

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g;

function contentSecurityPolicy(html: string): string {
  const scriptHashes = Array.from(
    html.matchAll(INLINE_SCRIPT),
    ([, body = ""]) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
  );
  return [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
  ].join("; ");
}

async function renderPage(): Promise<{ html: string; headers: Headers }> {
  const response = render();
  const html = (await response.text()).replace("<body>", `<body>${THEME_BRIDGE}`);
  const headers = new Headers(response.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Content-Security-Policy", contentSecurityPolicy(html));
  return { html, headers };
}

const page = renderPage();

export const GET: RequestHandler = async () => {
  const { html, headers } = await page;
  return new Response(html, { headers });
};
