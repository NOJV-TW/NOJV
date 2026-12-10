import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

describe("single-machine web replicas", () => {
  it("keeps at least two web pods through the HPA minimum", () => {
    const rendered = execFileSync(
      "helm",
      [
        "template",
        "nojv",
        "infra/charts/nojv",
        "-f",
        "infra/charts/nojv/values-single-machine.yaml",
        "-f",
        "tests/fixtures/helm/immutable-image-digests.yaml",
        "-f",
        "tests/fixtures/helm/production-external-backups.yaml",
      ],
      { encoding: "utf8" },
    );
    const hpa = rendered
      .split(/^---$/mu)
      .find(
        (doc) =>
          /^kind: HorizontalPodAutoscaler$/mu.test(doc) && doc.includes("name: nojv-web"),
      );
    expect(hpa).toMatch(/minReplicas: 2$/mu);
  });
});
