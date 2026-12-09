import { fileURLToPath } from "node:url";

import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/cli.ts"],
  format: "esm",
  platform: "node",
  clean: true,
  alias: {
    "@nojv/core/api": fileURLToPath(new URL("../core/src/api/index.ts", import.meta.url)),
    "@nojv/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
  },
  dts: { resolve: [/^@nojv\//], tsc: { eager: true } },
  deps: { alwaysBundle: [/^@nojv\//] },
});
