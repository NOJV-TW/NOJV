#!/usr/bin/env node
import { globSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RULES = [
  {
    pattern: /(?<![\w-])text-(?:xs|sm|base|lg|[2-9]?xl)(?![\w-])/,
    message:
      "use the type scale (text-caption, text-body-sm, text-body, ...) instead of Tailwind's default text sizes",
  },
  {
    pattern: /(?<![\w-])text-\[(?:length:)?\d*\.?\d+(?:px|rem)\]/,
    message: "use a type-scale token (text-micro and up) instead of an arbitrary font size",
  },
  {
    pattern: /border-color:\s*var\(--border-subtle\)/,
    message:
      "use border-border-subtle or divide-border-subtle instead of an inline border-color",
  },
];

export function checkDesignTokens(source) {
  const violations = [];
  source.split("\n").forEach((line, index) => {
    for (const { pattern, message } of RULES) {
      if (pattern.test(line)) violations.push({ line: index + 1, message });
    }
  });
  return violations;
}

export function scanDesignTokens(root) {
  return globSync("apps/web/src/**/*.{svelte,ts,css}", { cwd: root }).flatMap((file) =>
    checkDesignTokens(readFileSync(resolve(root, file), "utf8")).map((violation) => ({
      file,
      ...violation,
    })),
  );
}

function main() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const violations = scanDesignTokens(repoRoot);
  if (violations.length === 0) {
    console.log("check-design-tokens: clean");
    return;
  }
  console.error("Design token violations (docs/architecture/DESIGN.md):");
  for (const { file, line, message } of violations) {
    console.error(`  ${file}:${String(line)}: ${message}`);
  }
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
