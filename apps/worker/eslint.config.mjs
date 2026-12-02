import config from "../../eslint.config.mjs";

export default [
  { ignores: ["build.mjs"] },
  ...config,
  {
    files: ["src/activities/registry.ts", "src/sandbox/kubernetes/**/*.ts"],
    rules: {
      // The Kubernetes client accepts JSON manifests typed as generated model classes.
      "@typescript-eslint/no-unsafe-class-instance-assignment": "off",
    },
  },
];
