{{/*
Expand the name of the chart.
*/}}
{{- define "nojv.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
Truncated at 63 chars (DNS limit). If release name contains chart name it is used as-is.
*/}}
{{- define "nojv.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Chart name and version label value.
*/}}
{{- define "nojv.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels.
*/}}
{{- define "nojv.labels" -}}
helm.sh/chart: {{ include "nojv.chart" . }}
{{ include "nojv.selectorLabels" . }}
{{- if .Values.image.allowUnpinnedLocalBuilds }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
{{- else }}
{{- $sourceSha := required "release.sourceSha is required for non-local releases" .Values.release.sourceSha }}
{{- if not (regexMatch "^[a-f0-9]{40}$" $sourceSha) }}
{{- fail "release.sourceSha must be a lowercase 40-character commit SHA" }}
{{- end }}
{{- $imageTag := default .Chart.AppVersion .Values.image.tag }}
{{- $isVersion := regexMatch "^v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$" $imageTag }}
{{- if and (eq .Values.image.registry "ghcr.io") (not $isVersion) }}
{{- fail "GHCR production image.tag must be stable vX.Y.Z" }}
{{- end }}
{{- if not (or (regexMatch "^[a-f0-9]{40}$" $imageTag) $isVersion) }}
{{- fail "image.tag must be an immutable source SHA or stable vX.Y.Z" }}
{{- end }}
app.kubernetes.io/version: {{ $imageTag | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: nojv
{{- end }}

{{/*
Selector labels.
*/}}
{{- define "nojv.selectorLabels" -}}
app.kubernetes.io/name: {{ include "nojv.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
The application namespace (where web + workers live).
*/}}
{{- define "nojv.namespace" -}}
{{- default "nojv" .Values.namespace }}
{{- end }}

{{/*
The sandbox namespace (where per-submission Jobs run).
*/}}
{{- define "nojv.sandboxNamespace" -}}
{{- default "nojv-sandbox" .Values.sandboxNamespace }}
{{- end }}

{{/*
Fully-qualified image reference for a given component.
Usage: {{ include "nojv.image" (dict "root" $ "component" "web") }}
Looks up .Values.image.repositories.<component> for the path suffix.
*/}}
{{- define "nojv.image" -}}
{{- $root := .root -}}
{{- $component := .component -}}
{{- $img := $root.Values.image -}}
{{- $repo := index $img.repositories $component -}}
{{- $registry := $img.registry -}}
{{- $prefix := $img.repositoryPrefix -}}
{{- $tag := default $root.Chart.AppVersion $img.tag -}}
{{- $name := $repo -}}
{{- if $prefix -}}
{{- $name = printf "%s/%s" $prefix $name -}}
{{- end -}}
{{- if $registry -}}
{{- $name = printf "%s/%s" $registry $name -}}
{{- end -}}
{{- if $img.allowUnpinnedLocalBuilds -}}
{{- if or $registry $prefix -}}
{{- fail "image.allowUnpinnedLocalBuilds requires empty image.registry and image.repositoryPrefix" -}}
{{- end -}}
{{- if ne $tag "local" -}}
{{- fail "image.allowUnpinnedLocalBuilds requires image.tag=local" -}}
{{- end -}}
{{- printf "%s:%s" $name $tag -}}
{{- else -}}
{{- $digest := required (printf "image.digests.%s is required and must be registry-verified" $component) (index $img.digests $component) -}}
{{- if not (regexMatch "^sha256:[a-f0-9]{64}$" $digest) -}}
{{- fail (printf "image.digests.%s must be sha256:<64 lowercase hex characters>" $component) -}}
{{- end -}}
{{- printf "%s:%s@%s" $name $tag $digest -}}
{{- end -}}
{{- end }}

{{/*
Soft zone and node spread for a multi-replica workload, keyed on its
app.kubernetes.io/name pod label. ScheduleAnyway never blocks scheduling, so a
single-node install still places every replica.
Usage: {{ include "nojv.topologySpread" "nojv-web" | nindent 6 }}
*/}}
{{- define "nojv.topologySpread" -}}
topologySpreadConstraints:
{{- range list "topology.kubernetes.io/zone" "kubernetes.io/hostname" }}
  - maxSkew: 1
    topologyKey: {{ . }}
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        app.kubernetes.io/name: {{ $ }}
{{- end }}
{{- end }}

{{/*
The cloudsql-proxy native sidecar for long-running pods. As a restartable init
container it starts before and stops after the app container, so a draining
web or worker process keeps its database path until it exits.
*/}}
{{- define "nojv.cloudsqlProxySidecar" -}}
- name: cloudsql-proxy
  image: {{ .Values.postgres.cloudsql.proxyImage }}
  restartPolicy: Always
  securityContext:
    runAsNonRoot: true
    runAsUser: 65532
    allowPrivilegeEscalation: false
    readOnlyRootFilesystem: true
    capabilities:
      drop: ["ALL"]
  args:
    - --address=127.0.0.1
    - --port=5432
    - --private-ip
    - --structured-logs
    - $(CLOUDSQL_INSTANCE_CONNECTION_NAME)
  env:
    - name: CLOUDSQL_INSTANCE_CONNECTION_NAME
      value: {{ .Values.postgres.cloudsql.instanceConnectionName | quote }}
  resources:
    requests:
      cpu: 50m
      memory: 64Mi
    limits:
      cpu: 200m
      memory: 128Mi
{{- end }}

{{/*
Name of the existing runtime secret holding DATABASE_URL, REDIS_URL, S3 and GRAFANA keys.
*/}}
{{- define "nojv.runtimeSecretName" -}}
{{- .Values.secrets.runtimeSecretName }}
{{- end }}

{{/*
Service name of the in-cluster object store selected by storage.active. The
registry, its bucket hook and the off-host mirror follow it; S3_ENDPOINT in the
runtime secret must name the same Service.
*/}}
{{- define "nojv.activeStoreService" -}}
{{- if eq .Values.storage.active "minio" -}}
{{- printf "%s-minio" (include "nojv.fullname" .) -}}
{{- else if eq .Values.storage.active "objstore" -}}
{{- if not .Values.storage.objectStore.enabled -}}
{{- fail "storage.active=objstore requires storage.objectStore.enabled=true" -}}
{{- end -}}
{{- printf "%s-objstore" (include "nojv.fullname" .) -}}
{{- else -}}
{{- fail "storage.active must be minio or objstore" -}}
{{- end -}}
{{- end }}

{{/*
Name of the CloudNativePG Cluster CR.
*/}}
{{- define "nojv.cnpgClusterName" -}}
{{- printf "%s-pg" (include "nojv.fullname" .) }}
{{- end }}

{{- define "nojv.postgresDumpEnabled" -}}
{{- if and (eq .Values.postgres.mode "cnpg") .Values.postgres.cnpg.dump.enabled }}true{{- end }}
{{- end }}

{{- define "nojv.objectMirrorEnabled" -}}
{{- if and .Values.storage.inCluster .Values.storage.minio.backup.enabled }}true{{- end }}
{{- end }}

{{- define "nojv.backupCronJobFlags" -}}
{{- printf "%s|%s" (include "nojv.postgresDumpEnabled" .) (include "nojv.objectMirrorEnabled" .) }}
{{- end }}

{{- define "nojv.backupCronJobsEnabled" -}}
{{- if or (include "nojv.postgresDumpEnabled" .) (include "nojv.objectMirrorEnabled" .) }}true{{- end }}
{{- end }}

{{/*
DATABASE_URL env var entry for a worker/web container, derived from postgres.mode:
  - cnpg     -> read from the runtime secret (operator-managed -app secret recommended,
               but we keep it in the runtime secret for a single source of truth; the
               default points at the CNPG -rw service, see values comments).
  - cloudsql -> 127.0.0.1:5432 via the cloudsql-proxy sidecar (from the runtime secret).
  - external -> from the runtime secret as-is.
In every mode the literal connection string lives in the runtime secret (never templated
here) so credentials stay out of the rendered manifests.
*/}}
{{- define "nojv.databaseUrlEnv" -}}
- name: DATABASE_URL
  valueFrom:
    secretKeyRef:
      name: {{ include "nojv.runtimeSecretName" . }}
      key: DATABASE_URL
{{- end }}

{{- define "nojv.redisAuthEnabled" -}}
{{- if .Values.redis.auth.existingSecret -}}
{{- if not .Values.redis.inCluster -}}
{{- fail "redis.auth.existingSecret applies only to the in-cluster Redis; put the password in REDIS_URL for an external Redis" -}}
{{- end -}}
{{- if not (regexMatch "^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$" .Values.redis.auth.existingSecret) -}}
{{- fail "redis.auth.existingSecret must be a valid Kubernetes Secret name" -}}
{{- end -}}
true
{{- end -}}
{{- end }}

{{/*
REDIS_URL env var entry for a worker/web container. With redis.auth.existingSecret
the URL names the in-cluster Service and takes the password from that Secret
through dependent env expansion; otherwise it is read from the runtime secret.
*/}}
{{- define "nojv.redisUrlEnv" -}}
{{- if include "nojv.redisAuthEnabled" . -}}
- name: REDIS_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ .Values.redis.auth.existingSecret }}
      key: {{ .Values.redis.auth.passwordKey }}
- name: REDIS_URL
  value: {{ printf "redis://:$(REDIS_PASSWORD)@%s-redis.%s.svc.cluster.local:6379" (include "nojv.fullname" .) (include "nojv.namespace" .) | quote }}
{{- else -}}
- name: REDIS_URL
  valueFrom:
    secretKeyRef:
      name: {{ include "nojv.runtimeSecretName" . }}
      key: REDIS_URL
{{- end }}
{{- end }}

{{/*
The Prometheus scrape config, defined here so the Deployment can hash exactly
what the ConfigMap carries. The checksum annotation used to hash a hand-listed
subset of values, so editing the scrape jobs left it unchanged and the running
Prometheus kept serving its old config until someone restarted it by hand.
*/}}
{{- define "nojv.prometheusConfig" -}}
global:
  scrape_interval: 30s
scrape_configs:
{{ include "nojv.prometheusScrapeJobs" . | indent 2 }}
{{- end }}

{{- define "nojv.prometheusScrapeJobs" -}}
- job_name: otel-collector
  static_configs:
    - targets:
        - {{ printf "%s-otel-collector.%s.svc:8889" (include "nojv.fullname" .) (include "nojv.namespace" .) | quote }}
{{- if .Values.observability.prometheus.nodeExporter.enabled }}
- job_name: node-exporter
  static_configs:
    - targets:
        - {{ printf "%s-node-exporter.%s.svc:9100" (include "nojv.fullname" .) (include "nojv.namespace" .) | quote }}
{{- end }}
{{- if .Values.edge.cloudflared.enabled }}
- job_name: cloudflared
  dns_sd_configs:
    - names:
        - {{ printf "%s-cloudflared-metrics.%s.svc" (include "nojv.fullname" .) (include "nojv.namespace" .) | quote }}
      type: A
      port: 2000
{{- end }}
{{- if eq .Values.postgres.mode "cnpg" }}
- job_name: cnpg-postgres
  static_configs:
    - targets:
        - {{ printf "%s-metrics.%s.svc:9187" (include "nojv.cnpgClusterName" .) (include "nojv.namespace" .) | quote }}
{{- end }}
{{- end }}

{{- define "nojv.prometheusCloudConfig" -}}
global:
  scrape_interval: 60s
scrape_configs:
{{ include "nojv.prometheusScrapeJobs" . | indent 2 }}
{{- with .Values.observability.prometheus.remoteWrite.url }}
remote_write:
  - url: {{ . | quote }}
    {{- if $.Values.observability.prometheus.remoteWrite.username }}
    basic_auth:
      username: {{ $.Values.observability.prometheus.remoteWrite.username | quote }}
      password_file: /etc/prometheus-secrets/remote-write-password
    {{- end }}
{{- end }}
{{- end }}

{{- define "nojv.s3RegionEnv" -}}
- name: S3_REGION
{{- if and .Values.storage.inCluster (eq .Values.storage.active "objstore") }}
  value: {{ .Values.storage.objectStore.region | quote }}
{{- else }}
  valueFrom:
    secretKeyRef:
      name: {{ include "nojv.runtimeSecretName" . }}
      key: S3_REGION
      optional: true
{{- end }}
{{- end -}}
