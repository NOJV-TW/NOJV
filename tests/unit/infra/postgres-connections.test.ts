import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const singleMachine = [
  "template",
  "nojv",
  "infra/charts/nojv",
  "-f",
  "infra/charts/nojv/values-single-machine.yaml",
  "-f",
  "tests/fixtures/helm/immutable-image-digests.yaml",
  "-f",
  "tests/fixtures/helm/production-external-backups.yaml",
];

function cnpgCluster(...args: string[]): string {
  const rendered = execFileSync("helm", [...singleMachine, ...args], { encoding: "utf8" });
  const cluster = rendered
    .split(/^---$/mu)
    .find((doc) => /^kind: Cluster$/mu.test(doc) && doc.includes("postgresql.cnpg.io/v1"));
  if (!cluster) throw new Error("CNPG Cluster not rendered");
  return cluster;
}

describe("CNPG max_connections", () => {
  it("raises max_connections above the single-machine connection budget", () => {
    expect(cnpgCluster()).toMatch(/postgresql:\n\s+parameters:\n\s+max_connections: "200"/u);
  });

  it("renders an overridden value as a string parameter", () => {
    expect(cnpgCluster("--set-string", "postgres.cnpg.maxConnections=300")).toContain(
      'max_connections: "300"',
    );
  });
});
