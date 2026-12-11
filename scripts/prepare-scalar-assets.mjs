import { cp, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const workspaceRequire = createRequire(new URL("../apps/web/package.json", import.meta.url));
const workspaceRoot = fileURLToPath(new URL("..", import.meta.url));
const destination = join(workspaceRoot, "apps/web/static/vendor/scalar");
const distDirectory = dirname(workspaceRequire.resolve("@scalar/api-reference"));
const bundlePath = join(distDirectory, "browser/standalone.js");

await mkdir(destination, { recursive: true });
await cp(bundlePath, join(destination, "standalone.js"), { force: true });

console.log(`Prepared Scalar API reference bundle in ${destination}`);
