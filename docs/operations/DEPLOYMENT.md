# Deployment Guide

How NOJV is configured, released and operated in production. Both targets,
single-machine k3s and GKE, deploy the same Helm chart (`infra/charts/nojv`) with
a different values overlay (OPS-01). Docker Compose runs local backing services
only; see [Getting Started](../runbooks/getting-started.md).

## Key code

- `infra/charts/nojv/`: the chart; knob reference in its [README](../../infra/charts/nojv/README.md)
- `infra/charts/nojv/values-single-machine.yaml`, `values-gke.yaml`: target overlays
- `infra/flux/`: single-machine GitOps release ([Flux guide](../../infra/flux/README.md))
- `.github/workflows/build-images.yml`: `vX.Y.Z` tag to GHCR images and the `deploy` branch
- `infra/gcp/cloud-build/deploy.sh`: GKE build, provenance check and Helm deploy ([GCP guide](../../infra/gcp/README.md))
- `packages/db/prisma/scripts/deploy-release.sh`: migrator hook entrypoint
- `infra/charts/nojv/files/release-workloads.sh`: post-upgrade restore Job
- `apps/worker/src/env.ts`, `apps/web/src/lib/server/env.ts`, `packages/mailer/src/index.ts`: env schemas

## Targets

| Aspect        | Single-machine k3s                                                     | GKE                                                                 |
| ------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Runbook       | [Single-Machine k3s](../runbooks/k8s-single-machine.md)                | [GKE notes](../../infra/gcp/gke/README.md)                          |
| Release path  | `vX.Y.Z` tag → GHCR → `deploy` branch → Flux (OPS-02, OPS-03)          | `deploy.sh` → Cloud Build → Artifact Registry → `helm upgrade`      |
| Image tag     | `vX.Y.Z` plus four digests                                             | 40-character source SHA plus four digests                           |
| Postgres      | In-cluster CloudNativePG (`postgres.mode=cnpg`)                        | Cloud SQL through the Auth Proxy sidecar (`postgres.mode=cloudsql`) |
| Redis / S3    | In-cluster Redis and Versity S3 Gateway (MinIO kept idle for rollback) | Memorystore and GCS (required by `production-preflight.yaml`)       |
| Edge          | In-cluster `cloudflared` tunnel to the ClusterIP web Service           | GCE Ingress with Cloud Armor allowing only Cloudflare               |
| Temporal      | Official Temporal Helm chart, one pod per role                         | Official Temporal Helm chart, HA values                             |
| Sandbox nodes | The single node, labelled `nojv-role=sandbox`, untainted               | Tainted gVisor pools `pool-sandbox` and `pool-sandbox-spot`         |

## Environment variables

The chart reads secrets only from an existing runtime Secret (default
`nojv-runtime-secrets`, keys in
[`secret.example.yaml`](../../infra/charts/nojv/secret.example.yaml)); it never
templates secret values. Any env var a deployed service reads must be wired
through the chart (OPS-12).

### Web

| Variable                                                                           | Default                                              | Notes                                                                                                                       |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                     | `postgresql://postgres:postgres@localhost:5432/nojv` | Required in production                                                                                                      |
| `REDIS_URL`                                                                        | `redis://localhost:6379`                             | Required in production; `redis://` only (no TLS), DB 0 only                                                                 |
| `BETTER_AUTH_SECRET`                                                               | random in dev                                        | Required in production, at least 32 characters; also given to platform workers for exam credential mail                     |
| `BETTER_AUTH_URL`                                                                  | `http://localhost:5173`                              | Public origin for Better Auth; adapter-node derives request origin from Host and the trusted proxy protocol header          |
| `GITHUB_CLIENT_*`, `GOOGLE_CLIENT_*`                                               | unset                                                | OAuth apps (`_ID`, `_SECRET`)                                                                                               |
| `BODY_SIZE_LIMIT`                                                                  | `67108864` (set in `web.Dockerfile`)                 | adapter-node body cap; 64 MiB so the 60 MB asset upload routes are the effective ceiling                                    |
| `ADVANCED_IMAGE_ALLOWED_REGISTRIES`                                                | major public registries                              | Registry hosts accepted for digest-pinned special_env image refs (`web.advancedImageAllowedRegistries`)                     |
| `SUBMIT_COOLDOWN_MIN_SEC`                                                          | `0`; chart `30` (`web.submitCooldownMinSec`)         | Range 0–600. Seconds between two submissions to the same problem in the same context, and the minimum exam/contest cooldown |
| `DB_POOL_MAX`                                                                      | `10` (`web.dbPoolMax`)                               | Prisma pool size per web pod                                                                                                |
| `REGISTRY_PUBLIC_HOST`, `REGISTRY_INTERNAL_URL`, `REGISTRY_TOKEN_ISSUER`           | chart-derived when `registry.enabled`                | Self-hosted registry token service                                                                                          |
| `REGISTRY_TOKEN_PRIVATE_KEY`, `REGISTRY_TOKEN_CERT`, `REGISTRY_PULL_PASSWORD_HASH` | empty                                                | Runtime Secret; see [Self-hosted registry](#self-hosted-registry)                                                           |

### Email

`MAILER_MODE` has no default (OPS-17). Web and platform workers use `smtp` in
production and validate the full configuration at startup; judge workers get no
mailer configuration. `MAILER_MODE=sink` (dev and tests) suppresses delivery and
rejects every `SMTP_*` variable, including empty ones. SMTP errors never fall
back to sink.

| Variable       | Production requirement                                                         |
| -------------- | ------------------------------------------------------------------------------ |
| `MAILER_MODE`  | `smtp` (set by the chart)                                                      |
| `SMTP_HOST`    | Non-empty                                                                      |
| `SMTP_PORT`    | From `mailer.smtpPort` (default `465`); `465` is implicit TLS, others STARTTLS |
| `SMTP_USER`    | Non-empty                                                                      |
| `SMTP_PASS`    | App password or credential, never a mailbox login password                     |
| `SMTP_FROM`    | Explicit sender header                                                         |
| `APP_BASE_URL` | Absolute HTTPS URL for email links                                             |

### Temporal

| Variable                                                                        | Default          | Notes                            |
| ------------------------------------------------------------------------------- | ---------------- | -------------------------------- |
| `TEMPORAL_ADDRESS`                                                              | `localhost:7233` | Chart: `temporal.address`        |
| `TEMPORAL_NAMESPACE`                                                            | `default`        | Chart: `temporal.namespace`      |
| `TEMPORAL_TLS`, `TEMPORAL_API_KEY`                                              | unset            | `true` or an API key enables TLS |
| `TEMPORAL_CLIENT_CERT_PATH`, `TEMPORAL_CLIENT_KEY_PATH`, `TEMPORAL_SERVER_NAME` | unset            | mTLS                             |

The chart does not wire the TLS variables; in-cluster Temporal is plaintext on
the cluster network. Redis has no TLS option, so Redis and Temporal must be
reached over a private network.

### Worker

`parseWorkerEnv` validates at boot and throws on a missing required key. The
schema is a union on `EXECUTION_BACKEND`, so each backend requires only the keys
it uses. `tests/unit/infra/env-manifest-parity.test.ts` checks the rendered
chart against it.

| Variable                                                                                              | Required / default               | Purpose                                                                                                                    |
| ----------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `EXECUTION_BACKEND`                                                                                   | required: `docker`, `kubernetes` | Sandbox backend                                                                                                            |
| `PORT`                                                                                                | required                         | Health server (`/healthz`, `/readyz`)                                                                                      |
| `REDIS_URL`                                                                                           | required                         | Redis connection                                                                                                           |
| `SANDBOX_IMAGE`                                                                                       | required                         | Standard sandbox image                                                                                                     |
| `WORKER_CONCURRENCY`                                                                                  | required, 1–64                   | Activity slots per task queue                                                                                              |
| `WORKER_MIN_CONCURRENCY`                                                                              | unset                            | Judge only: slots float between this and `WORKER_CONCURRENCY` by node load (see [Judge Queue](../runbooks/judge-queue.md)) |
| `WORKER_MODE`                                                                                         | `all`                            | `all`, `judge` (queues `judge`, `judge-state`, `judge-cleanup`), `platform` (queue `platform`)                             |
| `SANDBOX_MEMORY_HEADROOM_MB`, `SANDBOX_MAX_MEMORY_MB`                                                 | `64`, `1536`                     | Sandbox memory ceiling above the problem limit                                                                             |
| `SANDBOX_CPU_LIMIT`, `SANDBOX_MEMORY_MB`, `SANDBOX_PIDS_LIMIT`                                        | required (Docker)                | Per-sandbox limits                                                                                                         |
| `K8S_NAMESPACE`, `K8S_CPU_REQUEST`, `K8S_CPU_LIMIT`, `K8S_MEMORY_REQUEST`, `K8S_MEMORY_LIMIT`         | required (Kubernetes)            | Sandbox namespace and container resources (`worker.sandbox.*`)                                                             |
| `K8S_RUN_PARALLELISM`                                                                                 | `1`, range 1–8                   | Testcases one stage Pod runs at once; its run container requests half and is limited to this many CPUs                     |
| `K8S_RUNTIME_CLASS_NAME`                                                                              | required, must be `gvisor`       | RuntimeClass for every sandbox Pod                                                                                         |
| `K8S_IMAGE_PULL_SECRET`                                                                               | unset                            | dockerconfigjson Secret in the sandbox namespace (`worker.sandbox.imagePullSecret`)                                        |
| `REGISTRY_GC_IMAGE`, `REGISTRY_GC_NAMESPACE`, `REGISTRY_GC_CONFIG_CONFIGMAP`, `REGISTRY_GC_S3_SECRET` | defaults match the chart         | Registry garbage-collection Job                                                                                            |
| `SUBMISSION_PENDING_TIMEOUT_MINUTES`                                                                  | `10`, range 10–1440              | Platform worker: stale-submission cutoff; a running judge workflow is exempt                                               |

### Object storage

| Variable        | Default                 | Notes                                                                                                         |
| --------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| `S3_ENDPOINT`   | `http://localhost:9000` | MinIO locally; GCS, R2 or S3 in production                                                                    |
| `S3_ACCESS_KEY` | `minioadmin`            |                                                                                                               |
| `S3_SECRET_KEY` | `minioadmin`            |                                                                                                               |
| `S3_BUCKET`     | `nojv`                  | Chart: `storage.bucket`                                                                                       |
| `S3_REGION`     | `auto`                  | `auto` works for GCS and R2; with `storage.active=objstore` the chart sets it to `storage.objectStore.region` |

With `storage.inCluster` the chart runs MinIO (`<release>-minio`) and, when
`storage.objectStore.enabled` (on in the single-machine overlay), a Versity S3
Gateway with the posix backend (`<release>-objstore`: `Recreate` Deployment,
UID 1000, read-only root, `drop: ALL`, `RuntimeDefault` seccomp, probes on
`/health`, 128Mi request / 256Mi limit). Versity uses the same root keys
(`S3_ACCESS_KEY`/`S3_SECRET_KEY`) and port 9000, keeps its data on its own PVC
`<release>-objstore` on the chart-created `nojv-objstore-retain` class
(`Retain`, Helm `keep` on both), and a post-install/post-upgrade `rclone mkdir`
hook creates `storage.bucket` and `registry.bucket` on it. Neither store renders
when `storage.inCluster=false` (GKE).

`storage.active` (`minio` or `objstore`) selects the store the registry, its
bucket hook and the off-host mirror use; `S3_ENDPOINT` in the runtime Secret
must name the same Service. Versity accepts only the SigV4 region it is started
with, so while `objstore` is active the chart gives the gateway (`VGW_REGION`),
web, both workers, the seed Job and the registry the same
`storage.objectStore.region` (default `us-east-1`); MinIO accepted any region,
which hid the app's `auto` default. Production runs `storage.active=objstore`,
with MinIO still running as the rollback source. Any backend must pass the S3 conformance test
(PRB-04; [Testing Strategy](../runbooks/testing.md#object-storage-conformance)).

### Observability

The chart passes `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS`
to web and workers from optional runtime Secret keys; unset disables export
(OPS-14). Meaning, endpoints and stack setup:
[Observability Setup](../runbooks/observability-setup.md).

## Helm chart

### Prerequisites

Not installed by the chart:

1. **Runtime Secret** in the app namespace: database, Redis, `S3_*`, auth, OAuth,
   SMTP plus `APP_BASE_URL`, optional OTLP keys, registry keys when
   `registry.enabled`, and when `seed.enabled` the
   `SEED_ADMIN_USERNAME`/`SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` (password at
   least 12 characters) and digest-pinned `SEED_ADVANCED_RUN_IMAGE` /
   `SEED_ADVANCED_GRADE_IMAGE` used by the post-install seed hook.
2. **CloudNativePG operator** when `postgres.mode=cnpg`; the chart renders only
   the `Cluster` CR.
3. **Temporal Server** from the official `temporalio/temporal` chart, reachable at
   `temporal.address` (default
   `temporal-frontend.nojv-temporal.svc.cluster.local:7233`), with the
   task-queue dynamic config. See
   [Temporal HA](../../infra/gcp/gke/temporal/HA-PRODUCTION.md).
4. **A NetworkPolicy-enforcing CNI and the `gvisor` RuntimeClass**; see
   [Kubernetes sandbox requirements](#kubernetes-sandbox-requirements).
5. Single-machine only: the `nojv-cloudflared-token` Secret (key `token`) and the
   `nojv-registry-pull` Secret in the sandbox namespace.
6. When `redis.auth.existingSecret` is set: that Secret, holding the in-cluster
   Redis password; see [Redis password](#redis-password).

### Image pinning

Every non-local render requires `release.sourceSha` (40 lowercase hex), an
immutable `image.tag` (`vX.Y.Z`, or a source SHA; GHCR requires `vX.Y.Z`) and
`image.digests.{web,worker,sandbox,migrator}` as `sha256:<64 hex>`. Tag-only
renders fail. `image.allowUnpinnedLocalBuilds=true` is the only exception: it
requires an empty registry and prefix and the tag `local`.

### Render-time guards

| Guard                                                                                                                                                                                                                                                        | Template                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `worker.sandbox.runtimeClassName` must be `gvisor`                                                                                                                                                                                                           | `worker-judge.deployment.yaml`                            |
| judge `replicas × concurrency × worker.sandbox.runParallelism` ≤ quota `requestsCpu`                                                                                                                                                                         | `worker-judge.deployment.yaml`                            |
| `worker.judge.minConcurrency` requires one judge replica                                                                                                                                                                                                     | `worker-judge.deployment.yaml`                            |
| `postgres.cnpg.dump.*` and `storage.minio.backup.*` complete, HTTPS, valid names when enabled                                                                                                                                                                | `postgres-dump.cronjob.yaml`, `minio-backup.cronjob.yaml` |
| `storage.active` is `minio` or `objstore`; `objstore` requires `storage.objectStore.enabled`                                                                                                                                                                 | `_helpers.tpl`                                            |
| `cloudsql` mode: concrete Cloud SQL name, proxy on, external Redis and storage, registry host and HTTPS token realm, GCE Ingress with host, one TLS entry covering all hosts, Cloud Armor policy, HTTPS redirect, `networkPolicy.enabled` with private CIDRs | `production-preflight.yaml`                               |
| `web.nodeEnv=production` requires `migrator.enabled`                                                                                                                                                                                                         | `web-maintenance.yaml`                                    |
| `redis.auth.existingSecret` requires `redis.inCluster` and a valid Secret name                                                                                                                                                                               | `_helpers.tpl`                                            |

### Kubernetes sandbox requirements

- **NetworkPolicy enforcement is mandatory.** Sandbox egress isolation (the
  `deny-all-sandbox` policy plus per-submission egress policies) is inert on a
  non-enforcing CNI such as k3s flannel or kindnet. Use GKE Dataplane V2 (or
  `--enable-network-policy`) or Calico/Cilium. At startup the Kubernetes judge
  worker runs a positive/negative probe (`apps/worker/src/sandbox/kubernetes/netpol-probe.ts`):
  it must reach an explicitly allowed internal target and must not reach one
  without an egress allow. It refuses to start otherwise; there is no bypass.
- **gVisor.** Every sandbox Pod uses `runtimeClassName: gvisor`; there is no
  `runc` fallback. A runtime probe also runs at startup.
- **Per-Pod PID limit.** k3s: `--kubelet-arg=pod-max-pids=256`; GKE sandbox pools:
  `podPidsLimit: 1024` (`infra/gcp/gke/sandbox-node-system-config.yaml`). Never
  use `ulimit -u`, which is shared by host UID across Pods.
- **Node roles.** Sandbox Pods select `nojv-role=sandbox` and tolerate the
  `nojv-role=sandbox:NoSchedule` taint (`apps/worker/src/sandbox/kubernetes/pod-spec.ts`).
  On GKE, workers and the migrator pin to `nojv-role=worker`.
- **Sandbox namespace** (`templates/namespaces.yaml`, `sandbox-policy.yaml`):
  `restricted` Pod Security admission, `deny-all-sandbox` NetworkPolicy
  (`podSelector: {}`, no ingress or egress), ResourceQuota and LimitRange.
- **Worker egress** (`networkPolicy.enabled`, GKE only): pods labelled
  `nojv-role: worker` may reach DNS, Temporal, Redis, Cloud SQL, Google APIs and
  the Kubernetes API; `platform-smtp-egress` adds the SMTP port for pods labelled
  `nojv-mailer: enabled`. This is independent of the sandbox policy.
- **Redis ingress** (`redis.networkPolicy.enabled`, on in single-machine): the
  `nojv-redis-ingress` policy admits only Pods whose `app.kubernetes.io/name` is
  `nojv-web`, `nojv-worker` or `nojv-worker-platform` to the in-cluster Redis on
  port 6379 (SEC-18).

### Redis password

With `redis.auth.existingSecret` set, the in-cluster Redis reads `requirepass`
from key `redis.auth.passwordKey` (default `password`) of that Secret, its
readiness probe authenticates with it, and web and both workers get
`REDIS_URL=redis://:<password>@<release>-redis.<namespace>.svc.cluster.local:6379`
built by the chart; the runtime Secret's `REDIS_URL` is then unused. The
password goes into a URL unescaped, so use hex. The value stays empty in
`values-single-machine.yaml`: a release that names a missing Secret stops
Redis and every app Pod from starting.

Enable on single-machine production, outside an exam or running contest:

```bash
kubectl -n nojv create secret generic nojv-redis-auth \
  --from-literal=password="$(openssl rand -hex 32)"
kubectl -n nojv get secret nojv-production-values \
  -o jsonpath='{.data.values\.yaml}' | base64 -d > production-values.yaml
# add under the top-level redis: key
#   auth:
#     existingSecret: nojv-redis-auth
kubectl -n nojv create secret generic nojv-production-values \
  --from-file=values.yaml=production-values.yaml --dry-run=client -o yaml \
  | kubectl apply -f -
rm production-values.yaml
flux reconcile helmrelease nojv -n nojv --with-source
```

The upgrade recreates Redis with the password and rolls web and workers.
Until a Pod is replaced its Redis calls fail with `NOAUTH`, so Redis-backed
rate limits answer 503 and old web Pods leave readiness for that minute.
Verify:

```bash
kubectl -n nojv exec deploy/nojv-redis -- env -u REDISCLI_AUTH redis-cli ping
# NOAUTH Authentication required.
kubectl -n nojv exec deploy/nojv-redis -- redis-cli ping
# PONG
curl -fsS https://nojv.tw/api/readyz
```

Rotate (Redis and clients read the password only at start):

```bash
kubectl -n nojv create secret generic nojv-redis-auth \
  --from-literal=password="$(openssl rand -hex 32)" --dry-run=client -o yaml \
  | kubectl apply -f -
kubectl -n nojv rollout restart deploy/nojv-redis deploy/nojv-web \
  deploy/nojv-worker deploy/nojv-worker-platform
```

To turn auth off, remove `redis.auth` from `nojv-production-values` and
reconcile; the runtime Secret's `REDIS_URL` is used again.

#### Redis ingress check

The `nojv-redis-ingress` policy is on in `values-single-machine.yaml` and takes
effect on the next release. A Pod outside the allow-list must not reach Redis:

```bash
kubectl -n nojv run redis-np-check --rm -i --restart=Never \
  --image="$(kubectl -n nojv get deploy nojv-redis -o jsonpath='{.spec.template.spec.containers[0].image}')" \
  --command -- redis-cli -h nojv-redis -p 6379 -t 5 --no-auth-warning ping
# "Could not connect ... Operation timed out"; PONG or NOAUTH means the policy is not enforced
```

If the policy blocks a Pod that needs Redis, add the Pod to the allow-list in
`templates/redis.yaml`; as a stopgap set `redis.networkPolicy.enabled: false`
in `nojv-production-values` and reconcile.

## Releasing

### Single-machine (Flux)

Release Please runs on pushes to `main` and maintains one release PR for the
whole repository. Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)
for PR titles, for example `fix(judge): preserve partial scores`. GitHub allows
only squash merges and defaults to the PR title with an empty body, even for
one commit. Keep that title when merging. Individual branch commits are free-form.
`fix:` and `perf:` increment the patch, `feat:` increments the minor, and
`feat!:` or a `BREAKING CHANGE:` footer increments the major. The largest
change wins. Mark breaking changes with `!` in the title because PR descriptions
are not copied into the commit by default. A maintenance
commit such as `ci:` alone does not request a release.

The organization must allow **Allow GitHub Actions to create and approve pull
requests** and the repository must enable it under **Settings → Actions →
General**. The workflow uses `GITHUB_TOKEN` only to prepare the PR. If GitHub
prompts for workflow approval on the PR, a maintainer must approve the checks.
To retry after a permissions change, run **Release Please** on `main`.

1. Review the generated `version.txt` and `CHANGELOG.md`, then merge the
   release PR. Keep its title and `autorelease: pending` label intact.
2. Wait for **Verify Repository** on the merge commit. Complete the cluster
   check below before tagging. Merging alone never deploys (OPS-04).
3. From a clean checkout of that exact merge commit, push its version tag.
   Both release workflows reject a tag that differs from `version.txt`.

```bash
tag="v$(git show HEAD:version.txt)"
git tag "$tag" HEAD && git push origin "refs/tags/$tag"
```

After npm and GitHub publication, `release-cli.yml` clears the pending label
on that merge commit's PR. Release Please waits for this before opening the
next PR. If more changes landed while waiting, run **Release Please** again
on `main` or wait for the next push.

`build-images.yml` builds and attests the four images on GHCR, then writes the
source SHA, tag, four digests and `migrator.releaseWindow` into
`values-single-machine.yaml` in one commit on `deploy` (lease-protected, and
refused if it would move `deploy` backwards). Flux reconciles that revision as
one Helm upgrade. The four GHCR packages must be public so k3s pulls without a
pull secret. The workflow ends after publishing `deploy`; the external
`NOJV-TW/status` Worker verifies `/api/release`, `/api/livez` and `/api/readyz`
and sends the release notification (OPS-16). Flux details are in the
[Flux guide](../../infra/flux/README.md).

An `Attest … image` step that fails with `error creating tlog entry` or
`error fetching tlog entry` is the public Sigstore transparency log refusing the
upload, not the build; check [status.sigstore.dev](https://status.sigstore.dev)
and run `gh run rerun <run-id> --failed` until it passes. `deploy` is not
written until all four images are attested, so production stays on the previous
release meanwhile.

Before tagging, confirm the cluster-owned values do not pin
`migrator.releaseWindow` (a user-supplied value overrides the computed one):

```bash
sudo helm get values nojv -n nojv
```

It must exit 0 and its `USER-SUPPLIED VALUES:` must not mention
`releaseWindow`. A `Kubernetes cluster unreachable` error means nothing was
read; check the exit status and never pipe the output through a `grep` whose
miss counts as a pass. Two warnings about a group/world-readable kubeconfig are
expected on k3s. `sudo helm` needs the kubeconfig link from the
[single-machine runbook](../runbooks/k8s-single-machine.md#prerequisites).

### GKE (`deploy.sh`)

`bash infra/gcp/cloud-build/deploy.sh` with the variables listed in the
[GCP guide](../../infra/gcp/README.md#required-environment-variables-for-deploysh).
Before any mutation it requires a clean tree and
`RELEASE_SHA = HEAD = RELEASE_REMOTE:RELEASE_REF` on the canonical
`NOJV-TW/NOJV` origin, rejects Git replacement objects, verifies the GCP
identities, private Cloud SQL and Memorystore addresses, TLS Secret and the
Cloud Armor policy. Cloud Build fetches the exact SHA from GitHub; every digest
must pass `slsa-verifier`. It then runs `helm upgrade --install --wait --timeout 125m`
and probes the public and direct-origin paths. Direct Cloud Build submission is
unsupported.

### Verify

1. `kubectl rollout status deploy/nojv-web deploy/nojv-worker deploy/nojv-worker-platform -n nojv`
2. Web `/api/livez` and `/api/readyz`; worker `/readyz`.
3. Watch logs for at least 15 minutes.

Secrets are rotated out-of-band in the runtime Secret, then the affected
Deployments are restarted.

### `nojv` CLI

When the repository variable `NOJV_NPM_PUBLISH` is `true`, a release tag
`vX.Y.Z` also publishes `@nojv/cli@X.Y.Z` to npm through `release-cli.yml`, which validates the tag
like `build-images.yml`, then creates the GitHub release `vX.Y.Z` with the npm link, and runs
independently of the images and Flux (ENG-10);
procedure and npm setup are in [CLI release](../runbooks/cli-release.md).
`MIN_CLIENT_VERSION` may only name a tag whose `@nojv/cli` version is already on npm, or
older clients get 426 `upgrade_required` with no version to upgrade to.

## Database migrations

| Command            | Runs                    | Use                        |
| ------------------ | ----------------------- | -------------------------- |
| `pnpm db:migrate`  | `prisma migrate dev`    | Create a migration locally |
| `pnpm db:deploy`   | `prisma migrate deploy` | Apply pending migrations   |
| `pnpm db:validate` | `prisma validate`       | Schema check               |

Production never runs these by hand. The migrator Job
(`templates/migrator.job.yaml`, pre-install/pre-upgrade hook, weight -5) runs
`deploy-release.sh`:

- **Install:** `prisma migrate deploy`.
- **Upgrade, nothing pending:** when `prisma migrate status` reports no pending
  migrations, the hook exits and the release
  rolls through the web Deployment's `maxUnavailable: 0` / `maxSurge: 1`
  strategy. A status probe that cannot be read counts as pending.
- **Upgrade with migrations:** the hook waits for the maintenance page, points
  the web HPA at the maintenance target, scales web, judge and platform to zero,
  waits until no pods remain, then runs `prisma migrate deploy`. A failure after
  migration starts keeps writers at zero for a forward fix (OPS-05). Production
  already runs past `20260716000012_versioned_blob_pointers_contract`, and
  releases no longer ship the storage backfill, so only a database restored from
  before that migration must first upgrade through an older release.

### Release window

`migrator.releaseWindow` (default `true`) is a render-time flag because Helm
cannot see what the hook will find. When true on an upgrade, web, judge and
platform render with `replicas: 0`, the HPA targets the maintenance Deployment,
and the post-upgrade Job (`templates/web-maintenance.yaml`, also post-rollback)
starts and verifies the new workloads, then restores the HPA. The release
workflow sets it to `false` only when `packages/db/prisma/migrations` is
unchanged between the deployed `release.sourceSha` and the release commit;
an unknown deployed commit yields `true`. Both mismatches are safe: `false`
with pending migrations still drains inside the hook, and the post-upgrade Job
detects a drain at runtime and restores workloads; `true` with nothing to
migrate only costs a short drained window.

Hook order on upgrade:

| Weight | Hook                                                   | Purpose                                                                                                                                              |
| ------ | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| -40    | `schema-fence.yaml`                                    | Admission fence (below)                                                                                                                              |
| -10    | `release-prepull.job.yaml`, `sandbox-prepull.job.yaml` | Pull the digest-pinned web/worker and sandbox images (`IfNotPresent`, both within `maintenance.prepullDeadlineSeconds`) while the old release serves |
| -7     | `web-maintenance.deployment.yaml`                      | Maintenance page (release window only)                                                                                                               |
| -5     | `migrator.job.yaml`                                    | Migrate as above                                                                                                                                     |
| 10     | `web-maintenance.yaml` Job                             | Start new workloads, scale the page to zero, restore the HPA                                                                                         |

The maintenance page runs the release's web image with a command override and
carries the `app.kubernetes.io/name: nojv-web` label, so the web Service reaches
it; it answers every path with HTTP 503, `Retry-After` and a bilingual page. Its
`nojv.tw/role: maintenance` label is excluded from the drain selector. If it is
not available within `maintenance.pageReadyTimeoutSeconds` (120 s), the migrator
exits before draining and the previous release keeps serving.

Flux does not roll back a failed upgrade (`remediateLastFailure: false`); a
failed post-upgrade hook leaves workloads in maintenance for an operator. See
[Incident Recovery](../runbooks/incident-recovery.md).

### Schema contract fence

A persistent `ValidatingAdmissionPolicy` (`templates/schema-fence.yaml`) rejects
any create or update of `nojv-web`, `nojv-worker` or `nojv-worker-platform` whose
pod template lacks all three labels:

- `nojv.tw/schema-contract: versioned-storage-v1`
- `nojv.tw/course-roster-contract: membership-v1`
- `nojv.tw/problem-library-contract: problem-library-v1`

This blocks rollback to a pre-contract release even though Helm still lists it.
Never delete or bypass the fence.

## Rollback

Migrations are forward-only and the migrator does not run on `helm rollback`.

1. Inspect the target revision's web, judge and platform pod-template labels.
2. If any of the three contract labels is missing, build and deploy a forward fix.
3. Otherwise roll back: single-machine moves `deploy` to an exact prior deploy
   commit ([Flux guide](../../infra/flux/README.md#emergency-rollback)); GKE runs
   `helm rollback nojv <revision> -n nojv --wait --timeout 125m`.
4. Confirm the three Deployments are healthy and watch logs for 15 minutes.

If data must be recovered, restore a verified backup into an isolated
environment, validate a compatible forward release there and promote it. Never
apply ad-hoc down migrations.

## Capacity

| Tier     | Single-machine                                     | GKE                                                                    |
| -------- | -------------------------------------------------- | ---------------------------------------------------------------------- |
| web      | HPA 2–3, CPU 70%, 384Mi / 1Gi memory               | HPA 2–15, CPU 70%, 384Mi / 1Gi memory                                  |
| judge    | 1 replica, slots 2–8 by load, 1Gi / 3Gi memory     | 2 replicas × 2 slots                                                   |
| platform | 1 replica                                          | 2 replicas                                                             |
| registry | 1 replica                                          | 2 replicas                                                             |
| sandbox  | quota 16 pods / 6 CPU / 16Gi; judge container 300m | quota 10 pods / 10 CPU / 30Gi; one on-demand gVisor node plus Spot 0–4 |
| postgres | CNPG, 500m CPU, 2Gi memory request = limit         | Cloud SQL, outside the chart                                           |

The sandbox ResourceQuota is the judge capacity ceiling (OPS-11); a Job the
quota rejects waits as `waiting_capacity`. Sizing, priority and load-aware slots
are in [Judge Queue](../runbooks/judge-queue.md). The judge Deployment uses
`strategy: Recreate`. Extra judge replicas add dispatch slots, not sandbox
capacity.

Single-machine Postgres has a memory limit equal to its request and no CPU
limit, so its usage never exceeds its request and kubelet node-pressure
eviction takes every pod above its request first. Its requests count against
the 10 vCPU / 24 GiB node with the other platform pods, about 3.2 CPU of
requests in total; sandbox Jobs schedule into the remaining 6.8 CPU, which holds
the quota's twelve half-CPU stage Pods: eight running and four terminating.
The quota caps admission but does not reserve node capacity: a stage Pod that does
not fit stays Pending (`Unschedulable`), which lowers the load-aware slot budget,
and after 30 s the worker retries it as `SandboxBackpressureError`. The VM uses the
`host` CPU type; the generic QEMU model hides AVX2 and roughly doubles judge CPU
time.

### Postgres connections

The chart sets CNPG's `max_connections` from `postgres.cnpg.maxConnections`
(default `200`; PostgreSQL's own default is 100). Single-machine worst case,
with every pool full:

| Client                                         | Pods                        | Pool                     | Connections |
| ---------------------------------------------- | --------------------------- | ------------------------ | ----------- |
| Temporal (frontend, history, matching, worker) | 4, two stores each          | `maxConns` 10 per store  | 80          |
| web                                            | HPA max 3 + 1 rolling surge | `DB_POOL_MAX` 10         | 40          |
| judge worker                                   | 1 (`Recreate`)              | `DB_POOL_MAX` default 10 | 10          |
| platform worker                                | 1 + 1 rolling surge         | `DB_POOL_MAX` default 10 | 20          |
| migrator, seed and weekly `pg_dump` Jobs       | at most one each            | a few                    | ≈ 5         |
| CNPG superuser reserve                         |                             |                          | 3           |
| Total                                          |                             |                          | ≈ 158       |

Raising a pool size, a Temporal `maxConns`, the web HPA maximum or a replica
count means redoing this sum and keeping it under `maxConnections`. A full
server refuses new connections with `too many clients already`.

`max_connections` takes effect only on restart. Changing the value makes the
CNPG operator restart the primary in place; with one instance that is a short
Postgres outage, so release such a change outside exam and contest windows
([k8s single-machine runbook](../runbooks/k8s-single-machine.md#changing-max_connections)).
GKE uses Cloud SQL (`postgres.mode=cloudsql`), where the chart renders no
Cluster: set the `max_connections` database flag on the instance from the same
arithmetic with the GKE replica counts and the HA Temporal values.

### Disruption and Shutdown

| Setting                  | Web                                    | Judge / platform worker                       |
| ------------------------ | -------------------------------------- | --------------------------------------------- |
| PodDisruptionBudget      | `maxUnavailable: 1` when `pdb.enabled` | `maxUnavailable: 1` when `pdb.enabled`        |
| Spread                   | zone + node, `ScheduleAnyway`          | zone + node, `ScheduleAnyway`                 |
| `terminationGracePeriod` | 60 s                                   | 120 s                                         |
| Shutdown after SIGTERM   | 10 s `preStop`, then adapter-node 30 s | Temporal `shutdownGraceTime` 30 s, 40 s total |
| Load-balancer drain      | GKE `BackendConfig` 30 s               | —                                             |
| Probe timeout            | readiness 3 s, liveness 5 s            | 5 s (above the 3 s in-process check budget)   |

The registry gets the same budget and spread as the workers; its replicas share
the object-storage blob backend and `REGISTRY_HTTP_SECRET`, so a push can
continue on any replica. `maxUnavailable`
rather than `minAvailable` keeps a single-replica workload drainable: a
`minAvailable: 1` budget on one replica blocks every node drain and GKE upgrade
until the drain timeout. GKE enables the budgets;
the single-machine overlay leaves them off because a one-node drain evicts
everything anyway. Spread constraints never block scheduling, so they are a
no-op on one node. cloudflared also spreads across nodes and gets a 45-second
grace period so its 30-second connection drain finishes before SIGKILL.

On GKE the web `BackendConfig` (shared with the registry backend) sets
`connectionDraining.drainingTimeoutSec: 30`: the load balancer lets requests
already sent to a terminating pod finish, which the pod serves during its 10 s
`preStop` and up to 30 s of adapter-node shutdown, inside the 60 s grace period.

The Cloud SQL Auth Proxy runs as a native sidecar (an init container with
`restartPolicy: Always`) in web, worker, migrator and seed pods. Kubernetes
starts it before the app container and stops it only after the app container
exits, so a draining process keeps its database path and a hook Job completes
when its main container does.

## Edge

The origin must be reachable only through Cloudflare, because the app trusts
`CF-Connecting-IP` (OPS-08, [Client IP trust](SECURITY.md#client-ip-trust-model-cloudflare-only)).

- **Single-machine:** `edge.cloudflared.enabled` runs a tunnel (2 replicas) to the
  ClusterIP web Service; there is no Ingress or NodePort. Tunnel public
  hostnames: the site to `http://nojv-web.nojv.svc.cluster.local:80`, and
  `registry.nojv.tw` to `http://nojv-registry.nojv.svc.cluster.local:5000`.
- **GKE:** see below.

### Edge Fallback Worker

The `nojv-maintenance` Cloudflare Worker
([NOJV-TW/nojv-maintenance](https://github.com/NOJV-TW/nojv-maintenance),
deployed by Workers Builds on push to `main`) forwards requests unchanged. Only
when Cloudflare reports the origin unreachable (502, 520–526, 530) does it answer
with a 503 maintenance page, or JSON when `Accept` lacks `text/html` (OPS-23).
Routes and the failure mode live in the Cloudflare dashboard, not in either repo:

| Route                                                  | Worker                        |
| ------------------------------------------------------ | ----------------------------- |
| `nojv.tw/*`                                            | `nojv-maintenance`, fail open |
| `nojv.tw/api/*`, `nojv.tw/_app/*`, `nojv.tw/wasm-oj/*` | none                          |

The account is on Workers Free: 100,000 requests per day, reset at 00:00 UTC.
The Worker sees page loads and `__data.json` only. When the origin is down,
the excluded paths get Cloudflare's default error page. If the quota still runs
out, fail open sends requests straight to the origin and the fallback is missing
until the reset.

### Cloudflare + Cloud Armor Setup

1. **DNS:** a proxied (orange-cloud) record for the public host and the registry
   host pointing at the GKE Ingress IP.
2. **Cloud Armor policy** (`EDGE_SECURITY_POLICY`): default rule `deny-403`, allow
   rules for exactly the ranges in `infra/gcp/cloudflare-origin-cidrs.txt`
   (from <https://www.cloudflare.com/ips-v4> and <https://www.cloudflare.com/ips-v6>).

   ```bash
   gcloud compute security-policies create cf-only-policy \
     --description="Allow only Cloudflare edge IPs"
   gcloud compute security-policies rules update 2147483647 \
     --security-policy=cf-only-policy --action=deny-403
   gcloud compute security-policies rules create 1000 \
     --security-policy=cf-only-policy --action=allow \
     --src-ip-ranges="<IPv4 ranges from cloudflare-origin-cidrs.txt>"
   gcloud compute security-policies rules create 1100 \
     --security-policy=cf-only-policy --action=allow \
     --src-ip-ranges="<IPv6 ranges from cloudflare-origin-cidrs.txt>"
   ```

3. The chart's `BackendConfig` attaches the policy and connection draining, and
   a `FrontendConfig` enforces the HTTPS redirect. `deploy.sh` refuses to deploy unless the policy
   matches the CIDR file with default deny, and afterwards requires direct-origin
   requests for both hosts to be rejected and Cloudflare requests to succeed.
4. **Maintenance:** when Cloudflare's ranges change, update
   `cloudflare-origin-cidrs.txt` and the Cloud Armor rules in the same change.

If a direct-origin request ever succeeds, the trust model is broken; stop before
relying on IP-based proctoring.

## Images

### Dockerfiles

| Dockerfile                                | Image                          |
| ----------------------------------------- | ------------------------------ |
| `infra/docker/web.Dockerfile`             | SvelteKit production server    |
| `infra/docker/worker.Dockerfile`          | Temporal worker                |
| `infra/docker/sandbox-runner.Dockerfile`  | Standard sandbox runtime       |
| `infra/docker/migrator.Dockerfile`        | Migrator and seed hooks        |
| `infra/docker/demo-advanced-{run,grade}/` | Seeded special_env demo images |

#### Web runtime dependencies

The web image's `node_modules` comes from
`pnpm install --prod --no-optional --filter @nojv/web...` in its own stage, not from
the build stage. `--no-optional` also drops optional peers that pnpm resolved
against workspace devDependencies (Prisma CLI, Vite, Vitest, TypeScript, SvelteKit
under better-auth and `@prisma/client`), so a package the server needs at runtime
must not arrive only through `optionalDependencies`. adapter-node bundles everything the
server imports except `apps/web` `dependencies`, which stay external and must be
installed at runtime. Each copied workspace package includes its production
`node_modules` links as well as its `dist` and manifest. The final image imports
the built handler as the runtime user during its build, using test mailer settings,
so missing runtime dependencies fail image CI before publication. A package the server never imports (fonts, Monaco, ECharts,
Svelte UI libraries) belongs in `devDependencies`. The WASM-OJ toolchain and
browser runtime assets are served from `build/client`, so the runtime stage deletes
their copies under `node_modules`; the server imports only the descriptor modules.

#### Worker runtime dependencies

The worker image's `node_modules` comes from
`pnpm install --prod --filter @nojv/worker...` in its own stage (OPS-27). It keeps
optional dependencies: Temporal bundles workflow code with `@swc/core` when the
worker starts, and its native binary is an optional dependency. The image has no
Docker CLI, so it runs only `EXECUTION_BACKEND=kubernetes`; the Docker backend
runs from the host (`pnpm dev`, see
[Getting Started](../runbooks/getting-started.md)).

#### Standard judge toolchain

`packages/core/src/judge-environment.json` is the source of truth for the
standard judge image, runner commands and the public `/environment` page
(JDG-14). The sandbox Dockerfile installs these exact revisions and fails its
build when the pinned base image no longer matches the recorded Alpine or
Node.js version.

Each toolchain is its own image layer, ordered from least to most often
repinned (OPS-24): tools, C/C++, Rust, Java, Go, Python. A repin re-pulls only
that layer and the ones after it. The build fails when the manifest lists a
package the Dockerfile assigns to no layer.

| Component    | Pinned version                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base OS      | `Alpine Linux 3.24.4`                                                                                                                                                                                   |
| Node runtime | `Node.js 26.14.0`                                                                                                                                                                                       |
| APK packages | `bash=5.3.9-r1`, `build-base=0.5-r4`, `cargo=1.96.1-r0`, `g++=15.2.0-r5`, `gcc=15.2.0-r5`, `go=1.26.12-r0`, `openjdk21-jdk=21.0.13.1_p2-r0`, `python3=3.14.11-r0`, `rust=1.96.1-r0`, `socat=1.8.1.3-r0` |
| npm packages | `@types/node@26.6.12`, `typescript@6.0.3`                                                                                                                                                               |

To upgrade: update the base image digest and `judge-environment.json`, refresh
this table in the same change, run `pnpm lint:doc-drift` (the table must match
the manifest exactly) and `pnpm sandbox:build`, and validate representative
Docker and Kubernetes judge suites before promoting the new digest. Upgrade the
full pin set only for a security fix, compatibility need or planned review,
never from scheduled CI.

### Self-hosted registry

`registry.enabled` (on in both overlays) runs a `registry:3` Deployment for
teacher-built special_env images (OPS-10). Blobs go to the `storage.active`
in-cluster store (bucket `nojv-registry`, created by a hook) or
`registry.s3.regionendpoint`. The web
endpoint `/api/registry/token` signs scoped tokens:

| Principal                      | Access                                          |
| ------------------------------ | ----------------------------------------------- |
| Platform credential (any role) | push and pull `t/<username>/**`; pull `demo/**` |
| `judge-pull` service account   | pull everything                                 |
| Anonymous                      | pull `demo/**`                                  |

Credentials are issued from the problem editor to admins and users with
`canCreateAdvancedProblems`. Judge Pods pull through the
`worker.sandbox.imagePullSecret` Secret (`nojv-registry-pull`). Setup steps are
in the [single-machine runbook](../runbooks/k8s-single-machine.md#registry).
Garbage collection is manual from `/admin/registry`; run it when nobody is
pushing, because mark-and-sweep can remove a blob whose manifest is not yet
pushed.

## Workflow versioning

Temporal replays in-flight histories against new worker code, and
`contestLifecycleWorkflow`, `examAutoCloseWorkflow` and the sweeper cron are
long-lived. Guard every command-sequence change under `apps/worker/src/workflows/`
with `patched()` / `deprecatePatch()`, or deploy only after the affected
short-lived workflows have drained (DAT-15). Pure refactors that keep the command
sequence need no patch.

## Backups

- **Single-machine:** the weekly `pg_dump` CronJob and the off-host mirror
  CronJob are enabled, and the chart refuses to render without their
  destinations and credential Secrets (OPS-06). The chart configures no CNPG
  base backups or WAL archiving. The mirror runs
  `rclone copy --metadata --fast-list` (never `sync`) from the `storage.active` store for
  `storage.bucket` and, with the registry on, `registry.bucket`, each under
  `<destinationBucket>/<bucket>/`. The destination is Cloudflare R2
  (`destinationProvider: Cloudflare`); the bucket must exist, since the job
  never creates it.
- **GKE:** `infra/gcp/scripts/setup-backups.sh` enables Cloud SQL daily backups
  (30 retained, in-region) and PITR (14 days of logs) and creates a versioned
  GCS bucket; `export-postgres-to-gcs.sh` is the daily cold export for Cloud
  Scheduler.

Procedures and restore drills: [Backup & Restore](../runbooks/backup-restore.md).

## CI and release gates

`Conventional PR title` (`.github/workflows/pr-title.yml`) is required for PRs
into `main`. Editing the title reruns the check without a new commit. Renovate
uses semantic titles and Release Please uses `chore(main): release X.Y.Z`.

`Verify Repository` (`.github/workflows/ci.yml`) aggregates repository checks,
coverage, Temporal integration, S3 conformance against Versity and the core
browser smoke, and gates every release tag. CodeQL and the
`pnpm audit --audit-level high` job also run (OPS-13). What each job covers is in
[Testing Strategy](../runbooks/testing.md).
