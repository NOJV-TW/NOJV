import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/api/index.ts"],
  format: "esm",
  dts: true,
  clean: true,
});
