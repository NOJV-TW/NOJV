import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const chart = "infra/charts/nojv";
const fixtures = [
  "-f",
  "tests/fixtures/helm/immutable-image-digests.yaml",
  "-f",
  "tests/fixtures/helm/production-external-backups.yaml",
];
const singleMachine = ["-f", `${chart}/values-single-machine.yaml`, ...fixtures];
const withAuth = [...singleMachine, "--set", "redis.auth.existingSecret=nojv-redis-auth"];
const redisClients = ["nojv-web", "nojv-worker", "nojv-worker-platform"];

function render(args: string[]): string {
  return execFileSync("helm", ["template", "nojv", chart, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function doc(rendered: string, kind: string, name: string): string {
  const found = rendered
    .split(/^---$/mu)
    .find(
      (d) =>
        new RegExp(`^kind:\\s*${kind}\\s*$`, "mu").test(d) &&
        new RegExp(`^ {2}name: ${name}\\s*$`, "mu").test(d),
    );
  if (found === undefined) throw new Error(`rendered chart has no ${kind}/${name}`);
  return found;
}

function podName(deployment: string): string | undefined {
  return /template:\n\s+metadata:\n(?:\s+annotations:\n(?:\s{10,}.*\n)*)?\s+labels:\n\s+app\.kubernetes\.io\/name: (\S+)/u.exec(
    deployment,
  )?.[1];
}

describe("in-cluster Redis password", () => {
  it("stays off by default and leaves REDIS_URL in the runtime Secret", () => {
    const rendered = render(singleMachine);
    const redis = doc(rendered, "Deployment", "nojv-redis");
    expect(redis).toMatch(/args:\n\s+- --appendonly\n\s+- "yes"/u);
    expect(redis).not.toContain("REDISCLI_AUTH");
    expect(redis).toContain('command: ["redis-cli", "ping"]');
    for (const name of redisClients) {
      const deployment = doc(rendered, "Deployment", name);
      expect(deployment).toMatch(
        /name: REDIS_URL\n\s+valueFrom:\n\s+secretKeyRef:\n\s+name: nojv-runtime-secrets\n\s+key: REDIS_URL/u,
      );
      expect(deployment).not.toContain("REDIS_PASSWORD");
    }
  });

  it("starts Redis with requirepass read from the Secret, not from argv", () => {
    const redis = doc(render(withAuth), "Deployment", "nojv-redis");
    expect(redis).toContain('command: ["sh", "-c"]');
    expect(redis).toContain("exec redis-server - --appendonly yes <<EOF");
    expect(redis).toContain("requirepass $REDISCLI_AUTH");
    expect(redis).toMatch(
      /name: REDISCLI_AUTH\n\s+valueFrom:\n\s+secretKeyRef:\n\s+name: nojv-redis-auth\n\s+key: password/u,
    );
  });

  it("makes the readiness probe fail on a rejected password", () => {
    const redis = doc(render(withAuth), "Deployment", "nojv-redis");
    expect(redis).toContain('command: ["sh", "-c", "redis-cli ping | grep -qx PONG"]');
  });

  it("gives every Redis client the password through a chart-built REDIS_URL", () => {
    const rendered = render(withAuth);
    for (const name of redisClients) {
      const deployment = doc(rendered, "Deployment", name);
      expect(deployment).toMatch(
        /name: REDIS_PASSWORD\n\s+valueFrom:\n\s+secretKeyRef:\n\s+name: nojv-redis-auth\n\s+key: password\n\s+- name: REDIS_URL\n\s+value: "redis:\/\/:\$\(REDIS_PASSWORD\)@nojv-redis\.nojv\.svc\.cluster\.local:6379"/u,
      );
      expect(deployment).not.toContain("key: REDIS_URL");
    }
  });

  it("honours a custom password key", () => {
    const rendered = render([...withAuth, "--set", "redis.auth.passwordKey=redis-password"]);
    expect(doc(rendered, "Deployment", "nojv-redis")).toContain("key: redis-password");
    expect(doc(rendered, "Deployment", "nojv-web")).toContain("key: redis-password");
  });

  it.each([
    [
      ["--set", "redis.inCluster=false"],
      /redis\.auth\.existingSecret applies only to the in-cluster Redis/u,
    ],
    [
      ["--set", "redis.auth.existingSecret=Bad_Name"],
      /redis\.auth\.existingSecret must be a valid Kubernetes Secret name/u,
    ],
  ])("refuses to render %j", (args, message) => {
    const result = spawnSync("helm", ["template", "nojv", chart, ...withAuth, ...args], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(message);
  });
});

describe("Redis ingress NetworkPolicy", () => {
  it("admits only web and worker Pods on the Redis port in single-machine", () => {
    const rendered = render(singleMachine);
    const policy = doc(rendered, "NetworkPolicy", "nojv-redis-ingress");
    expect(policy).toContain("namespace: nojv");
    expect(policy).toMatch(
      /podSelector:\n\s+matchLabels:\n\s+app\.kubernetes\.io\/name: nojv-redis/u,
    );
    expect(policy).toMatch(/policyTypes:\n\s+- Ingress\n\s+ingress:/u);
    expect(policy).not.toContain("namespaceSelector");
    expect(policy).not.toContain("ipBlock");
    expect(policy).toMatch(/ports:\n\s+- port: 6379\n\s+protocol: TCP/u);

    const allowed = [...policy.matchAll(/^\s+- (nojv-[\w-]+)$/gmu)].map((m) => m[1]).sort();
    expect(allowed).toEqual([...redisClients].sort());
    expect(podName(doc(rendered, "Deployment", "nojv-redis"))).toBe("nojv-redis");
    for (const name of redisClients) {
      expect(allowed).toContain(podName(doc(rendered, "Deployment", name)));
    }
  });

  it("is off by default and absent without in-cluster Redis", () => {
    expect(render(fixtures)).not.toContain("nojv-redis-ingress");
    expect(render([...singleMachine, "--set", "redis.inCluster=false"])).not.toContain(
      "nojv-redis-ingress",
    );
  });
});
