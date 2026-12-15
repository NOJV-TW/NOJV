# Platform and operations decisions

Durable decisions for deployment, release, backups, edge, cluster capacity, CI gates and observability. Read the relevant entries before planning a change here; a change that contradicts an entry must say so and update or replace the entry in the same PR. Current mechanics live in [Deployment Guide](../operations/DEPLOYMENT.md) and [Reliability Invariants](../operations/RELIABILITY.md).

### OPS-01 The Helm chart is the only deploy path

**Decided:** 2026-06 · **Source:** [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md), [2026-04-13-testcase-blob-storage-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-04-13-testcase-blob-storage-design.md)

Production, single-machine k3s and GKE all deploy through `infra/charts/nojv`. `docker-compose.yml` runs only local backing services (Postgres, Redis, MinIO, Temporal) bound to `127.0.0.1`.

- Rejected: hardening a production docker-compose stack (2026-06 audit fixes, obsolete once Helm became the path); Garage in place of MinIO for local S3 (2026-04, reverted — compose runs a digest-pinned MinIO); a Terraform layer.
- Rule: do not add production or app services to docker-compose.
- Code: `infra/charts/nojv/`, `docker-compose.yml`

### OPS-02 Production deploys by in-cluster pull (Flux)

**Decided:** 2026-07 · **Source:** [2026-07-08-flux-gitops-cutover](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-08-flux-gitops-cutover.md)

An in-cluster Flux controller reconciles the `nojv` HelmRelease from git and the image registry; CI holds no cluster credentials. A self-hosted runner with cluster-admin on a public repo let any fork PR run code on the production box.

- Rejected: hardening the self-hosted runner in place; Argo CD (heavier, dashboard and multi-cluster not needed — revisit only if a dashboard becomes a requirement).
- Rule: never reintroduce self-hosted runners or cluster credentials into GitHub Actions.
- Rule: everything Flux needs is outbound; nothing pushes into the cluster. If Flux is down the cluster keeps its last-applied state.
- Rule: `nojv-runtime-secrets` stays out-of-band; if secrets ever go into git, use SOPS or Sealed Secrets.
- Code: `infra/flux/`

### OPS-03 Flux tracks a CI-written `deploy` branch as one atomic artifact

**Decided:** 2026-07 · **Source:** [2026-07-08-flux-gitops-cutover](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-08-flux-gitops-cutover.md), [2026-07-13-atomic-helm-artifact](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-13-atomic-helm-artifact.md)

CI force-updates an unprotected `deploy` branch that Flux's GitRepository tracks; image tag and digests live in `values-single-machine.yaml` on that branch, and the HelmChart uses `reconcileStrategy: Revision` so templates and image ship together. Main requires PR approval and the org disables deploy keys, so nothing can push tag bumps to main.

- Rejected: ImageUpdateAutomation committing to main (blocked by protection, re-triggers CI); an inline `spec.values.image.tag` in the HelmRelease (Kustomize and HelmChart reconciles raced into non-atomic rollouts).
- Rule: the HelmRelease carries no inline image tag, and production values come last in `valuesFiles`.
- Rule: rollback means moving `deploy` to an exact prior deploy commit, lease-protected.
- Code: `infra/flux/git-repository.yaml`, `infra/flux/helmrelease.yaml`, `tests/unit/infra/env-manifest-parity.test.ts`

### OPS-04 Releases come only from `vX.Y.Z` tags on verified main commits

**Decided:** 2026-07 · **Source:** [2026-07-24-v-tag-releases](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-24-v-tag-releases.md), [2026-08-08-simplify-release-deploy-tags](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-08-08-simplify-release-deploy-tags.md), [2026-07-24-parallel-release-images](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-24-parallel-release-images.md), [PR #721](https://github.com/NOJV-TW/NOJV/pull/721)

Production images build only on a strict SemVer tag whose commit is an ancestor of main and passed `Verify Repository`. One trusted preflight job feeds four parallel image jobs (web, worker, migrator, sandbox); `deploy-ref` waits for all four and writes source SHA, version and all registry-returned digests to `deploy` in one commit.

- Rejected: deploying every main push (the Flux cutover's original model); serial image builds; separate `nojv-deploy-*` tags (redundant with the exact deploy commit).
- Rule: OCI revision is the source SHA, OCI version/image tag is `vX.Y.Z`; images are digest-pinned in deploy values.
- Rejected: letting Release Please publish on merge. Operators must check the cluster and post-merge CI first, and the GitHub release depends on npm publication (ENG-10).
- Rule: validate PR titles and squash using the PR title alone. This gives Release Please one change per PR without treating intermediate commit messages as release notes.
- Rule: Release Please proposes one system version and changelog. A maintainer tags the verified release PR merge commit with the version in `version.txt`. Merging does not authorize a tag or deploy.
- Code: `.github/workflows/build-images.yml`, `tests/unit/infra/release-gate.test.ts`

### OPS-05 Incompatible schema cutovers stop writers and forward-fix

**Decided:** 2026-09 · **Source:** [2026-09-07-course-roster](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-07-course-roster.md), [2026-09-08-prod-roster-release](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-08-prod-roster-release.md), [2026-09-08-problem-permissions](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-08-problem-permissions.md)

Incompatible migrations run through the Helm migrator maintenance flow: web, both workers and their autoscalers held at zero, a fresh stopped-write backup taken and restore-verified, then an explicit transaction that fails closed on unexpected data. After the schema commits, recovery is a forward fix or restore to a new database, never a Helm rollback alone.

- Rejected: parallel deploy paths; reusing an older backup as the rollback point; overwriting post-release data from old backups; standalone live deletes.
- Rule: applied migrations are immutable; fixes are new forward migrations.
- Rule: snapshot counts are rehearsal inputs, never constants; re-inventory right before cutover.
- Rule: never run tests against production; keep production snapshots and credentials out of the repo and PRs.
- Code: `packages/db/prisma/scripts/deploy-release.sh`

### OPS-06 Production requires verified off-host backups

**Decided:** 2026-07 · **Source:** [2026-07-07-system-health-check-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-system-health-check-remediation.md), [2026-07-13-release-preflight](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-13-release-preflight.md)

A weekly `pg_dump` of every database and the object-store off-host mirror are enabled in production values, both to Cloudflare R2's free tier, and the chart refuses to render either without a real destination and credentials Secret. Weekly dumps replace barman on the single machine ([#546](https://github.com/NOJV-TW/NOJV/pull/546)): continuous WAL is about 2.3 GB a day, which does not fit the free tier, and the owner accepted a one-week recovery point. Postgres (including Temporal state) and the in-cluster object store (the only copy of student source) previously had no backups at all. The mirror is `rclone copy --metadata --fast-list` of both `nojv` and `nojv-registry` from the `storage.active` store to Cloudflare R2's free tier ([#541](https://github.com/NOJV-TW/NOJV/pull/541)). It lists with `--fast-list` because R2 bills each `ListObjectsV2` as a Class A operation: per-directory listing of the nested submission and testcase keys passed the 1M Class A free tier in October 2026 and was billed ([#672](https://github.com/NOJV-TW/NOJV/pull/672)).

The chart has no CNPG Barman backup support at all: the unused in-tree `spec.backup.barmanObjectStore` and `ScheduledBackup` path was removed ([#553](https://github.com/NOJV-TW/NOJV/pull/553)). The platform worker exports each backup CronJob's last success as `nojv_backup_last_success_timestamp_seconds`, read from the CronJob status through the Kubernetes API, and Grafana alerts after 8 days without a dump or 26h without a mirror.

- Rejected: in-tree `barmanObjectStore` backups (removed upstream in CNPG 1.31, and production never enabled them).
- Rejected: migrating to the Barman Cloud plugin (it still needs continuous WAL archiving, about 2.3 GB a day, which exceeds the R2 free tier; the weekly `pg_dump` was chosen and no point-in-time recovery is kept).
- Rejected: kube-state-metrics or a Pushgateway for backup freshness (new in-cluster services for two timestamps the platform worker can read with a `list` on CronJobs).
- Rejected: rclone's default per-directory listing against R2 (about one Class A call per directory per daily run); `--no-traverse` with `--max-age` (cheaper still, but a missed run longer than the age window silently skips objects).
- Rejected: a fabricated or unverified fallback destination; `mc mirror` (MinIO's client is no longer published); `rclone sync` (a source deletion would delete the only off-host copy); mirroring only `nojv`.
- Rule: a backup is not "enabled" until a restore drill has run.
- Rule: object-store submission sources are restored together with Postgres.
- Code: `infra/charts/nojv/templates/postgres-dump.cronjob.yaml`, `apps/worker/src/backup-freshness-metrics.ts`, `infra/charts/nojv/templates/minio-backup.cronjob.yaml`, `infra/charts/nojv/values-single-machine.yaml`, `tests/unit/infra/backup-fail-closed.test.ts`

### OPS-07 GitOps must never be able to delete stateful data

**Decided:** 2026-07 · **Source:** [2026-07-08-flux-gitops-cutover](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-08-flux-gitops-cutover.md), [2026-07-13-release-preflight](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-13-release-preflight.md)

The Flux Kustomization keeps `prune: false`; the CNPG Cluster CR and the MinIO and Versity object-store PVCs and StorageClasses carry `helm.sh/resource-policy: keep`; Postgres and object-store volumes use reclaim `Retain`. A prune-capable controller owning the Helm-managed database CR could cascade-delete student data.

- Rule: do not enable prune while the database is in the pruned set.
- Rule: never `helm uninstall` without confirming volumes are `Retain` and backed up.
- Code: `infra/flux/git-repository.yaml`, `infra/charts/nojv/templates/postgres-cnpg.yaml`, `infra/charts/nojv/templates/minio.yaml`, `infra/charts/nojv/templates/objstore.yaml`

### OPS-08 The origin is reachable only through Cloudflare

**Decided:** 2026-07 · **Source:** [2026-07-07-cloudflare-native-edge](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-cloudflare-native-edge.md)

In-cluster `cloudflared` points at a ClusterIP web Service (no NodePort), and `cf-connecting-ip` is trusted after `isIP` validation. A LAN-reachable NodePort let attackers forge the header and bypass the exam IP gate; the `x-nojv-edge-secret` layer and host `proxy.py` existed only to patch that and were deleted.

- Rejected: carrying over blanket `Cache-Control: no-transform` (a zstd-only Cloudflare rule is the fallback if JS corruption returns); a Terraform edge layer.
- Rule: no non-Cloudflare path to the web origin may exist while `cf-connecting-ip` is trusted.
- Rule: when changing edge trust, lock the origin first and remove the old trust mechanism last, never in the same deploy.
- Code: `infra/charts/nojv/templates/cloudflared.deployment.yaml`, `apps/web/src/lib/server/shared/client-ip.ts`

### OPS-09 Temporal stays self-hosted

**Decided:** 2026-06 · **Source:** [2026-06-11-post-audit-next-phase](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-11-post-audit-next-phase.md), [2026-09-24-codebase-clarity](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-09-24-codebase-clarity.md)

Temporal runs self-hosted in the cluster; this is closed unless operational burden or cost changes. Local compose pins `temporalio/auto-setup:1.29.1` by digest with the same dynamic config as production.

- Rejected: Temporal Cloud; downgrading to pg-boss; compose Temporal 1.31.1 (tag absent from the official registry, isolated test stacks could not start).
- Rule: local compose enables task-queue fairness to match production.
- Code: `infra/gcp/gke/temporal/`, `docker-compose.yml`, `infra/docker/temporal-dynamic-config.yaml`

### OPS-10 Teacher judge images use a self-hosted, namespace-scoped registry

**Decided:** 2026-07 · **Source:** [2026-07-12-self-hosted-registry](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-12-self-hosted-registry.md), [2026-07-20-security-hardening](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-20-security-hardening.md)

An in-cluster `registry:2` (MinIO-backed) serves special-environment images; web `/api/registry/token` issues Docker tokens against hashed platform-issued `RegistryCredential`s. Teachers get `t/<username>/**`, the judge pull account pulls all, anonymous pulls `demo/**`; judge pods pull via chart-managed imagePullSecrets. Images can contain answers, and GHCR free private storage is too small.

- Rejected: Harbor (over-engineered for a small trusted authoring population; upgrade path stays open); k3s `registries.yaml` for pulls; automatic image deletion (deletion is explicit; GC is a manual Job).
- Rule: credential-authenticated principals, admins included, have no global catalog or cross-namespace access; catalog and deletion use server-internal short-lived tokens.
- Rule: demo Advanced Mode images are an optional extra published by hand (`pnpm demo-advanced:push`, digests into the runtime Secret for the production seed), never by CI; no principal can push to `demo/**` ([#265](https://github.com/NOJV-TW/NOJV/pull/265)).
- Rule: accepted limits are a 100 MB per-layer push cap through the tunnel and per-teacher (not per-course) isolation.
- Code: `apps/web/src/routes/api/registry/token/`, `packages/db/prisma/schema/auth.prisma`, `apps/worker/src/activities/registry.ts`

### OPS-11 Sandbox ResourceQuota is the judge capacity ceiling

**Decided:** 2026-08 · **Source:** [2026-08-06-secure-low-latency-judge-autoscaling](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-06-secure-low-latency-judge-autoscaling.md), [2026-08-11-gke-judge-capacity-alignment](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-11-gke-judge-capacity-alignment.md), [2026-08-11-single-machine-throughput-tuning](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-08-11-single-machine-throughput-tuning.md), [PR #623](https://github.com/NOJV-TW/NOJV/pull/623), [PR #624](https://github.com/NOJV-TW/NOJV/pull/624)

The sandbox namespace ResourceQuota is the hard resource ceiling for judging; judge worker slots × `K8S_RUN_PARALLELISM` set how many cases run at once (see JDG-12 and JDG-13 in judge.md), and the chart refuses values whose half-CPU stage requests leave less than one quota CPU for stage Pods that are still terminating. On GKE, node-pool autoscaling (one on-demand gVisor node plus a Spot pool from 0) already follows sandbox Jobs. Numbers live in the values files and change with tuning.

- Rejected: KEDA or any second autoscaler for the dispatcher (placeholder removed); lowering memory limits, gVisor, NetworkPolicy, PID limits or deadlines to gain throughput; persisting a single-machine profile without memory-saturation proof.
- Rule: never trade isolation for throughput.
- Rule: tune one reversible resource relationship at a time; benchmarks use isolated temporary identities and clean up.
- Rule: size the node so allocatable CPU minus platform pod requests covers the quota's CPU; the quota admits Pods but does not reserve node capacity.
- Code: `infra/charts/nojv/values-single-machine.yaml`, `infra/charts/nojv/values-gke.yaml`, `infra/gcp/scripts/create-node-pools.sh`

### OPS-12 Operational tunables are env vars wired through Helm

**Decided:** 2026-07 · **Source:** [2026-07-07-admin-account-ux-overhaul](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/active/2026-07-07-admin-account-ux-overhaul.md)

The submission pending timeout is `SUBMISSION_PENDING_TIMEOUT_MINUTES` (default 10) read by the sweep worker, not a DB row edited in the admin UI.

- Rule: any env var read by a deployed service must be wired into the Helm chart; if it enters an env schema, give it a `.default()` so a missing value cannot crashloop the service.
- Code: `packages/application/src/submission/sweep.ts`, `infra/charts/nojv/templates/worker-platform.deployment.yaml`

### OPS-13 CI enforces security scans, a coverage ratchet and schema-doc drift

**Decided:** 2026-05 · **Source:** [2026-05-19-quality-followups](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-19-quality-followups.md), [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md), [2026-06-04-rejudge-ops-attempt-limit](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-04-rejudge-ops-attempt-limit.md)

CI runs CodeQL and a blocking `pnpm audit --audit-level high`; coverage thresholds for `packages/{application,core}/src` are ratcheted from measured values and enforced; `DATABASE.generated.md` comes from a dependency-free generator with a no-diff check. A threshold CI never runs is worse than none.

- Rejected: a Prisma generator plugin for docs; gating on moderate advisories (transitive noise would block CI).
- Rule: do not lower coverage thresholds.
- Rule: run `pnpm db:docs` whenever the schema changes.
- Code: `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `vitest.config.ts`

### OPS-14 Metrics stay in-cluster with bounded cardinality, and the in-cluster Grafana alerts

**Decided:** 2026-05 · **Source:** [2026-05-06-grafana-observability](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-05-06-grafana-observability.md)

Web and worker each start their own OTel NodeSDK and push metrics over OTLP HTTP to the in-cluster collector, which Prometheus scrapes together with node-exporter and CNPG; dashboards and SLO alert rules are JSON in `infra/grafana`, and the chart copies them so the in-cluster Grafana evaluates the rules and emails the mailer mailbox. Grafana Cloud receives the same metric families from a Prometheus Agent scraping the shared target configuration every 60 seconds; local Prometheus scrapes every 30 seconds and never remote-writes. The agent reuses the pinned image in a separate Deployment and has a retained WAL PVC, isolating Cloud export failures from local alert queries. The independent 60-second Cloud cadence is recorded in [#669](https://github.com/NOJV-TW/NOJV/pull/669). Cloud holds dashboards only. Revised 2026-09-26 ([#532](https://github.com/NOJV-TW/NOJV/pull/532)): nothing had reached Grafana Cloud, whose rules therefore never had data, and an idle free stack hibernates.

- Rejected: sending every local 30-second sample to Cloud (doubles DPM on a plan including one point per minute); queue batching as downsampling (it still sends every sample).
- Rejected: Grafana Cloud as the alerting home (no data path without `remote_write`, and a hibernating free stack stops evaluating).
- Rejected: a shared OTel package (circular dependencies, per-app instrumentation choice); self-hosted Alloy; Loki, Tempo and GCP Managed Prometheus until a need appears.
- Rule: metric labels never include `userId`, `submissionId` or raw paths; use route templates to stay within the active-series budget.
- Rule: the SDK starts before any instrumented module is imported.
- Rule: web instruments are created on first use, never at module load: the metrics API has no proxy provider, and the bundled server evaluates `metrics.ts` before `hooks.server.ts` starts the SDK, which left every custom web metric a no-op until 2026-09-26.
- Rule: alert rules change in `infra/grafana/alerts/slo-alerts.json` and its chart copy together.
- Rule: a rule exists only if its email asks a person to act on something that will not clear by itself; API p99, SSE drop rate and process memory headroom are dashboard-only. Email goes out once on firing, once on resolve and every 24h while firing, and Grafana state lives on an `emptyDir` so a container restart does not re-send ([#610](https://github.com/NOJV-TW/NOJV/pull/610)).
- Rejected: Grafana's default 4h repeat, and paging on unrecoverable SE rows: an upload interrupted before its source was stored left an SE with nothing to rejudge, and its rule re-sent every 4h for days.
- Rule: every process reports RSS and its cgroup limit under a distinct `service.name` per Deployment (the judge and platform workers once shared `nojv-worker`, so their series overwrote each other and container memory was invisible when web was OOMKilled on 2026-09-29).
- Code: `apps/web/src/lib/server/otel.ts`, `apps/worker/src/otel.ts`, `infra/grafana/`, `infra/charts/nojv/templates/grafana.yaml`

### OPS-15 Web readiness depends only on Postgres and Redis

**Decided:** 2026-06 · **Source:** [2026-06-10-audit-remediation](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-06-10-audit-remediation.md)

Web `/api/readyz` returns 200/503 from Postgres and Redis only (`/api/livez` is separate), so a flapping Temporal does not pull web out of rotation; worker readiness actively pings Temporal.

- Rejected: gating web readiness on Temporal.
- Code: `apps/web/src/routes/api/readyz/+server.ts`, `apps/worker/src/health-server.ts`

### OPS-16 Release notification belongs to the external status Worker

**Decided:** 2026-08 · **Source:** [2026-08-07-release-deploy-notification](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-08-07-release-deploy-notification.md), [2026-08-07-status-version-notification](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-08-07-status-version-notification.md)

Web exposes a public exact-path `/api/release` returning only `{ version, sourceSha }`. The `NOJV-TW/status` Cloudflare Worker polls it with `livez`/`readyz` and notifies Discord once after two consecutive healthy observations of a new release. The release workflow ends after publishing `deploy`, since Actions has no cluster credentials and Flux rollout is asynchronous.

- Rejected: a GitHub Actions job polling production and posting to Discord (superseded the same day; its webhook secret was removed).
- Rule: `/api/release` exposes release identity only; it is exam-safe and excluded from health metrics.
- Rule: the release workflow gets no cluster credentials and runs no production health gate.
- Code: `apps/web/src/routes/api/release/+server.ts`

### OPS-17 Email is durable work over a generic SMTP mailer

**Decided:** 2026-07 · **Source:** [2026-07-10-email-notifications-design](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-10-email-notifications-design.md), [2026-07-10-email-notifications-plan](https://github.com/NOJV-TW/NOJV/blob/f0347eb12ab7eb0b2269dcf774aff442f837bb85/docs/plans/completed/2026-07-10-email-notifications-plan.md)

`@nojv/mailer`, shared by web and worker, uses an env-configured SMTP transport so switching provider is config-only. Notification email is enqueued as database-owned durable work (`notification.email`) with retries and a dead-letter alert; `MAILER_MODE` must be explicitly `smtp`, or `sink` in dev/test.

- Rejected: a hard-wired Gmail transport in web; the original fire-and-forget "log once, never retry" delivery with silent no-op on missing config.
- Rule: delivery is at-least-once; a stable Message-ID is only a dedup hint.
- Rule: resolve account, verified address and preference immediately before sending.
- Code: `packages/mailer/src/index.ts`, `packages/application/src/notification/index.ts`

### OPS-18 Renovate is the only dependency update bot

**Decided:** 2026-09 · **Source:** [#533](https://github.com/NOJV-TW/NOJV/pull/533)

Renovate (`.github/renovate.json`) updates npm packages and pnpm catalog/overrides, GitHub Actions, Dockerfile and Compose images, the digest-pinned images in the chart values, the CloudNativePG operator manifest and the Temporal Helm chart pinned in the runbooks. Dependabot covered only the first four, so the CNPG operator reached its end of support unnoticed.

- Rejected: running Dependabot and Renovate side by side (two bots opening overlapping PRs); a custom version-watch workflow.
- Rule: every version installed outside `package.json` or a Dockerfile is written where a Renovate custom manager reads it (`--version` on Helm installs, a versioned manifest URL, `image: repo:tag@sha256:…` in values); a unit test fails when a manager stops matching.
- Rule: majors, and CNPG or Temporal minors, open only after approval on the dependency dashboard.
- Code: `.github/renovate.json`, `tests/unit/infra/renovate-coverage.test.ts`

### OPS-19 Single-machine Temporal is one pod per role, managed by Flux

**Decided:** 2026-09 · **Source:** [#552](https://github.com/NOJV-TW/NOJV/pull/552), [#557](https://github.com/NOJV-TW/NOJV/pull/557)

The single-machine Temporal release runs one pod per role (frontend, history, matching, worker), and Flux reconciles it from `infra/flux/temporal.yaml` (pinned chart version) and `infra/flux/temporal-values.yaml` (resources, node selector and dynamic config), so the repo is the release and drift is reported. A manual release had drifted: the node selector and dynamic config existed only as `--set` overrides until #552. The 2026-09-28 restart drill measured 3–12 s of paused judging per role, so an automatic restart on merge is cheap. Temporal HA cannot raise availability while web, Postgres and the node are single points of failure, and the measured availability loss is network-side. Workflows resume after a Temporal restart without losing work, so the cost of a pod outage is paused judging and timers.

- Rejected: two pods per role on the one node (about +0.4 CPU and +1.3 GiB of requests from the budget that feeds the sandbox quota, and 8 pods × 2 stores × `maxConns` 10 = 160 Postgres connections, which with the app's pools exceeds even the 200 `max_connections` of OPS-26). Revisit if the restart drill or production shows user-visible Temporal-only pauses.
- Rejected: CNPG with several instances on the same node (every replica shares the disk and local-path volume, so it covers only a Postgres process crash).
- Rejected: `--set` / `--reuse-values` overrides on the live release (they exist only in release state, so a reinstall from the repo drops them); a manual `helm upgrade --install` release from the repo values (drifts, and Renovate cannot bump it).
- Rejected: multi-node k3s as part of this decision; it needs three k3s servers with embedded etcd, CNPG spread across nodes and extra machines, and is deferred to a separate platform decision.
- Rule: every Temporal release change is a merged change to `infra/flux/temporal*.yaml`; chart bumps arrive as Renovate PRs so schema upgrades are reviewed. Upgrades are not auto-remediated, drift detection stays `warn`, and the `nojv` Kustomization keeps `prune: false`, so removing the files never uninstalls Temporal.
- Rule: `helm-values.ha.yaml` is an unvalidated GKE reference; do not claim Temporal HA until a regional database, the Cloud SQL proxy and a cluster drill exist.
- Code: `infra/flux/temporal.yaml`, `infra/flux/temporal-values.yaml`, `infra/gcp/gke/temporal/`, `docs/runbooks/k8s-single-machine.md`, `docs/runbooks/incident-recovery.md`

### OPS-20 The web image ships production dependencies only

**Decided:** 2026-09 · **Source:** [#589](https://github.com/NOJV-TW/NOJV/pull/589), [#595](https://github.com/NOJV-TW/NOJV/pull/595)

Production pulls images over a ~0.5 MB/s uplink, and the web image was 1.1 GB compressed because its runtime stage copied the build stage's full `node_modules` (Vite, Svelte tooling, Playwright, Temporal worker bridge, paraglide's lix SDK) plus a second copy of the WASM-OJ toolchains. The runtime stage now installs `--prod` dependencies from the same lockfile, drops the WASM-OJ asset copies under `node_modules`, and client-only packages moved to `devDependencies`. The install also passes `--no-optional`: optional peers of better-auth and `@prisma/client` (Prisma CLI, Vite, Vitest, TypeScript, SvelteKit) resolve against workspace devDependencies and land in the lockfile as `optionalDependencies`, so skipping optional dependencies drops them without naming any package. The image is about 0.38 GB compressed with byte-identical server output.

- Rejected: bundling all server dependencies into the adapter-node output (OpenTelemetry auto-instrumentation, Prisma and gRPC rely on runtime `node_modules` resolution); tracing files with node-file-trace (a new tool and opaque failure mode); deleting auto-installed peer tooling by name (a hand-kept denylist); a `.pnpmfile.cjs` hook stripping those peers (rewrites dev resolution for the whole workspace).
- Rule: `apps/web` `dependencies` lists only packages the server build imports at runtime; client-only packages go in `devDependencies`.
- Rule: the runtime stage copies `node_modules` only from the `prod-deps` stage.
- Rule: a package the server needs at runtime must not arrive only through `optionalDependencies`; the `prod-deps` install skips them.
- Code: `infra/docker/web.Dockerfile`, `apps/web/package.json`

### OPS-21 Withdrawn: the worker image carried the WASM-OJ runtime as stable layers

**Decided:** 2026-10, withdrawn 2026-10 · **Source:** [#641](https://github.com/NOJV-TW/NOJV/pull/641), [#645](https://github.com/NOJV-TW/NOJV/pull/645)

Withdrawn 2026-10 (#645): with server-side Test gone (JDG-15) the worker image carries no WASM-OJ runtime or server toolchains, and Renovate no longer skips `@wasm-oj/*` or a `rust` builder image. The layers were pinned and timestamp-normalised because production pulls images over a ~0.5 MB/s uplink (OPS-20) and they cost about 82 MB compressed.

### OPS-22 The CNPG operator watches only the application namespace

**Decided:** 2026-10 · **Source:** [#654](https://github.com/NOJV-TW/NOJV/pull/654)

The CloudNativePG operator caches every ConfigMap in the namespaces it watches, and by default it watches all of them. The judge keeps hundreds of MB of ConfigMaps in `nojv-sandbox` (JDG-23, JDG-24). On 2026-10-19, 180 MB there kept the operator OOMKilled at its 200Mi limit (245 restarts). Its webhooks (`failurePolicy: Fail`) then had no ready endpoint, so a release patching `nojv-pg` would have failed. The operator Deployment now sets `WATCH_NAMESPACE=nojv`, the only namespace with CNPG resources. Its cache now syncs in under a second and its working set fell from 199Mi to 22Mi, independent of judge load.

- Rejected: raising the operator's memory limit (its cache grows with judge load; orphaned payloads reached 367 MB on 2026-09-30); moving testcases out of ConfigMaps (reopens JDG-23 for an operator setting); setting `WATCH_NAMESPACE` in `cnpg-controller-manager-config` (1.30 builds its cache from environment variables before it reads that ConfigMap).
- Rule: a namespace that gets CNPG resources is added to the comma-separated `WATCH_NAMESPACE`; operator installs and upgrades set it.
- Code: `docs/runbooks/k8s-single-machine.md`

### OPS-23 The edge fallback Worker covers page loads only

**Decided:** 2026-10 · **Source:** [#655](https://github.com/NOJV-TW/NOJV/pull/655)

The `nojv-maintenance` Worker on `nojv.tw/*` replaces Cloudflare's origin-error pages with a NOJV maintenance page. The account is on Workers Free (100,000 requests per day), and exam days used up the quota: 115,148 invocations on 2026-10-05, and 96,534 by 15:00 Taipei on 2026-10-19. On 2026-10-19 from 08:00 to 16:00 Taipei, `/api/*`, `/_app/*` and `/wasm-oj/*` made up 89% of the requests the Worker would see. Submission polling (60,802 requests to `/api/submissions/pending`) and draft autosave (39,812 to `/api/drafts`) led. Those three paths now have routes with no Worker, so the quota goes to page loads and `__data.json`, where a maintenance page helps users.

- Rejected: Workers Paid at $5 a month (it keeps the JSON fallback for API calls, but pays for traffic that gains little from it); fail closed (an exhausted quota would serve error 1027 for the whole site while the origin is healthy).
- Rule: the `nojv.tw/*` route stays fail open.
- Rule: a new high-volume path (polling, streaming or static assets) gets a route with no Worker; page and `__data.json` paths stay on the Worker.
- Code: `NOJV-TW/nojv-maintenance`; routes in the Cloudflare dashboard (Workers Routes for `nojv.tw`)

### OPS-24 The sandbox image has one layer per toolchain, least often repinned first

**Decided:** 2026-12 · **Source:** [#693](https://github.com/NOJV-TW/NOJV/pull/693)

Production pulls images over a lossy uplink (OPS-20), at about 0.3–0.6 MB/s from GitHub's image CDN. The sandbox image installed every apk package in one `apk add`, a single 489 MB compressed layer that any repin replaced whole and that downloads over one connection; the v1.4.2 release missed its 45-minute pre-pull deadline. The Dockerfile now builds one layer per toolchain in the order tools, C/C++, Rust, Java, Go, Python. An `apk-pins` stage splits `judge-environment.json` into one pin file per layer and each `RUN apk add` bind-mounts only its own file, so the registry build cache reuses every layer whose pins did not change.

- Rejected: grouping by size or alphabetically (a frequent repin early in the chain re-pulls everything after it); separate layers for C and C++ (`g++` and `build-base` depend on `gcc`); pin versions as build arguments (the release script would have to know the package list); raising the pre-pull deadline alone (the pull stays as long).
- Rule: order layers by how often their pins change, least often first; move a toolchain later if it starts changing more often.
- Rule: every package in `apkPackages` belongs to exactly one layer; the build fails otherwise.
- Rule: nothing that changes on every release may precede the toolchain layers.
- Code: `infra/docker/sandbox-runner.Dockerfile`, `packages/core/src/judge-environment.json`

### OPS-25 Single-machine object storage is the Versity S3 Gateway on a local PVC

**Decided:** 2026-09 · **Source:** [#539](https://github.com/NOJV-TW/NOJV/pull/539), [#541](https://github.com/NOJV-TW/NOJV/pull/541), [#545](https://github.com/NOJV-TW/NOJV/pull/545)

MinIO community edition stopped publishing images in 2025-10, so the pinned MinIO and `mc` digests could not be upgraded. The single-machine chart runs the Versity S3 Gateway (posix backend, Apache-2.0) on its own `Retain` PVC beside MinIO, and `storage.active` selects which store the registry, its bucket hook and the off-host mirror use. Production cut over on 2026-09-27 with an owner-run `rclone` copy and check (about 4.5 minutes of downtime) and runs `storage.active=objstore`; MinIO stays deployed but idle as the rollback source. Versity accepts only the SigV4 region it was started with, so the chart signs the gateway, web, both workers, the seed Job and the registry with `storage.objectStore.region` (`us-east-1`). In the spike, Versity returned 412 atomically on `If-None-Match: *`, rejected SHA-256 mismatches, served the `registry:2` driver set, and peaked at 80 MiB RSS under the restricted pod security context. GKE keeps GCS.

- Rejected: staying on MinIO CE (images withdrawn upstream); Garage (no conditional writes, which `putImmutableObject` needs); RustFS (GA too recent, re-evaluate once conditional writes are verified); Ceph RGW (memory footprint on a 24 GiB node that also carries the sandbox quota); Cloudflare R2 as primary (WAN on the judge path and a 10 GB free cap; R2 is the off-host mirror target instead); SeaweedFS (kept as fallback only: false 412s on directory-prefix keys and over the memory limit in the spike).
- Rule: any object-storage backend must pass the S3 conformance test before production uses it (PRB-04).
- Rule: `storage.active` and `S3_ENDPOINT` change together, and a re-bootstrap must restore both; while `objstore` is active the chart derives `S3_REGION` from `storage.objectStore.region`.
- Code: `infra/charts/nojv/templates/objstore.yaml`, `infra/charts/nojv/values-single-machine.yaml`, `tests/integration/storage/s3-conformance.test.ts`, `tests/unit/infra/objstore.test.ts`

### OPS-26 CNPG `max_connections` is set from a written connection budget

**Decided:** 2026-12 · **Source:** [#702](https://github.com/NOJV-TW/NOJV/pull/702) (codebase audit INFRA-01)

The chart rendered no `postgresql.parameters`, so CNPG ran with PostgreSQL's default `max_connections` of 100, while single-machine clients can open about 158 when every pool is full: Temporal 80 (4 roles × 2 stores × `maxConns` 10), web 40 (HPA max 3 plus one surge pod × `DB_POOL_MAX` 10), workers 30, Jobs and the superuser reserve about 8. A full server refuses new connections, which during an exam surge would fail page loads and judge bookkeeping at the same time. `postgres.cnpg.maxConnections` (default `200`) now renders into the Cluster; the per-connection memory is small next to the 2 GiB Postgres limit.

- Rejected: keeping 100 and shrinking pools (Temporal alone needs 80, and smaller web pools queue requests under load); PgBouncer in front of CNPG (a new hop and failure mode for a single node whose real demand fits under 200); sizing to the theoretical maximum with no headroom (any replica or pool change would overflow it).
- Rule: a change to a pool size, Temporal `maxConns`, the web HPA maximum or a replica count redoes the budget in the [Deployment guide](../operations/DEPLOYMENT.md#postgres-connections) and stays under `maxConnections`.
- Rule: changing `maxConnections` restarts the Postgres primary, so such a release goes out outside exam and contest windows ([runbook](../runbooks/k8s-single-machine.md#changing-max_connections)).
- Rule: GKE's Cloud SQL is outside the chart; its `max_connections` flag is set on the instance from the same arithmetic.
- Code: `infra/charts/nojv/templates/postgres-cnpg.yaml`, `infra/charts/nojv/values.yaml`, `tests/unit/infra/postgres-connections.test.ts`

### OPS-27 The worker image ships production dependencies and no Docker CLI

**Decided:** 2026-12 · **Source:** [#702](https://github.com/NOJV-TW/NOJV/pull/702) (codebase audit INFRA-04)

Production pulls images over a slow uplink (OPS-20). The worker runtime stage installed `docker.io` (232 MB uncompressed) and copied the build stage's full `node_modules`, dev dependencies included, although every deployed worker runs `EXECUTION_BACKEND=kubernetes`, which talks to the Kubernetes API through `@kubernetes/client-node`; only the Docker backend spawns the `docker` CLI, and that backend runs from the host with `pnpm dev`, never from the image. The runtime stage now copies `node_modules` from a `prod-deps` stage (`pnpm install --prod`) and installs only `ca-certificates`. The image went from 455.6 MB to 319.2 MB compressed (`docker save | gzip`) and from 1.92 GB to 1.53 GB on disk; the slim image booted a platform worker that bundled its workflows and polled `platform` against a temporary Postgres, Redis and Temporal, and every Dolos parser loaded.

- Rejected: `--no-optional` as in the web image (it drops `@swc/core`'s platform binary, an optional dependency that Temporal's runtime workflow bundler needs, so the worker cannot start); deleting the auto-installed optional peers (Prisma CLI, Prisma Studio) by name (a hand-kept denylist, rejected in OPS-20).
- Rule: the worker runtime stage copies `node_modules` only from the `prod-deps` stage; a package the worker needs at runtime is a `dependency` of the worker or of a workspace package it uses.
- Rule: the image carries no Docker CLI; the Docker backend is for local development from the host.
- Code: `infra/docker/worker.Dockerfile`

### OPS-28 Single-machine web keeps at least two replicas

**Decided:** 2026-12 · **Source:** [#702](https://github.com/NOJV-TW/NOJV/pull/702) (codebase audit INFRA-05)

Single-machine web ran one replica (HPA min 1), so one OOMKill, liveness restart or event-loop stall left cloudflared with no endpoint and took the whole site down, as in the 2026-09-29 web OOM incident. The HPA minimum is now 2. Measured on production on 2026-12-11, node requests were 3.2 of 10 CPU and 7.2 of 24 GiB; a second pod adds 250m CPU and 384Mi of requests, and with the judge sandbox at eight 300m/64Mi stages the node still sits near 59% CPU and 35% memory requests, so it does not take judge slots. The Postgres budget in OPS-26 already counts the HPA maximum of 3.

- Rejected: one replica (a single web fault is a full outage); two replicas only around exams (a manual step that is easy to forget, and faults are not scheduled).
- Rule: the web HPA minimum on single-machine stays at 2 or more; raising the maximum redoes the OPS-26 connection budget.
- Code: `infra/charts/nojv/values-single-machine.yaml`, `tests/unit/infra/web-replicas.test.ts`

### OPS-29 `www.nojv.tw` is not served

**Decided:** 2026-12 · **Source:** [#714](https://github.com/NOJV-TW/NOJV/pull/714), [#715](https://github.com/NOJV-TW/NOJV/pull/715)

`www.nojv.tw` has no DNS record, so typing it fails to resolve. Every link, OAuth callback and `BETTER_AUTH_URL` uses the apex `nojv.tw`, and the owner judged a `www` alias not worth another piece of edge configuration to keep.

- Rejected: the `nojv-www-redirect` Worker on a Workers custom domain that 301-redirected to the apex (#714; deployed and removed the same day); a dashboard Redirect Rule; a tunnel hostname for `www` (a second app origin).
- Rule: links and docs use `https://nojv.tw`; do not add `www` back without a reason that outweighs keeping it.
