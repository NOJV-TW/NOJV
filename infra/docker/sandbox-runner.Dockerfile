FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS builder

RUN npm install -g pnpm@12.10.0

WORKDIR /build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY patches/ patches/
COPY tooling/eslint/package.json tooling/eslint/
COPY tooling/prettier/package.json tooling/prettier/
COPY tooling/typescript/package.json tooling/typescript/
COPY tooling/typescript/base.json tooling/typescript/
COPY apps/sandbox-runner/package.json apps/sandbox-runner/
COPY packages/core/package.json packages/core/
RUN --mount=type=cache,id=pnpm-store-alpine,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile --filter @nojv/sandbox-runner...

ENV pnpm_config_verify_deps_before_run=false

COPY packages/core/ packages/core/
COPY apps/sandbox-runner/ apps/sandbox-runner/
RUN pnpm --filter @nojv/core build
RUN pnpm --filter @nojv/sandbox-runner build
RUN mkdir -p /judge-toolchain/node_modules/@types \
  && cp -RL "$(pnpm root -w)/typescript" /judge-toolchain/node_modules/typescript \
  && cp -RL "$(pnpm root -w)/@types/node" /judge-toolchain/node_modules/@types/node

FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS apk-pins

COPY packages/core/src/judge-environment.json /judge-environment.json
RUN <<'EOF_PINS' node
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { platform, apkPackages } = require("/judge-environment.json");
const alpine = readFileSync("/etc/alpine-release", "utf8").trim();
if (alpine !== platform.version) throw new Error(`Alpine ${alpine} != ${platform.version}`);
if (process.version !== `v${platform.nodeVersion}`) {
  throw new Error(`Node ${process.version} != v${platform.nodeVersion}`);
}
const layers = {
  tools: ["bash", "socat"],
  "c-cpp": ["build-base", "gcc", "g++"],
  rust: ["rust", "cargo"],
  java: ["openjdk21-jdk"],
  go: ["go"],
  python: ["python3"],
};
const unassigned = new Set(Object.keys(apkPackages));
mkdirSync("/pins");
for (const [layer, names] of Object.entries(layers)) {
  const pins = names.map((name) => {
    if (!unassigned.delete(name)) throw new Error(`${name} is not in apkPackages`);
    return `${name}=${apkPackages[name]}`;
  });
  writeFileSync(`/pins/${layer}`, pins.join(" "));
}
if (unassigned.size > 0) {
  throw new Error(`apkPackages without an image layer: ${[...unassigned].join(", ")}`);
}
EOF_PINS

FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f

RUN addgroup -S sandbox -g 10001 \
  && adduser -S -D -h /home/sandbox -u 10001 -G sandbox sandbox \
  && mkdir -p /runner /workspace /tmp \
  && chown -R sandbox:sandbox /runner /workspace /tmp /home/sandbox

# One layer per toolchain, least often repinned first: a repin re-pulls only its
# own layer and the ones after it.
RUN --mount=type=bind,from=apk-pins,source=/pins/tools,target=/pins \
  apk add --no-cache $(cat /pins)
RUN --mount=type=bind,from=apk-pins,source=/pins/c-cpp,target=/pins \
  apk add --no-cache $(cat /pins)
RUN --mount=type=bind,from=apk-pins,source=/pins/rust,target=/pins \
  apk add --no-cache $(cat /pins)
RUN --mount=type=bind,from=apk-pins,source=/pins/java,target=/pins \
  apk add --no-cache $(cat /pins)
RUN --mount=type=bind,from=apk-pins,source=/pins/go,target=/pins \
  apk add --no-cache $(cat /pins)
RUN --mount=type=bind,from=apk-pins,source=/pins/python,target=/pins \
  apk add --no-cache $(cat /pins)

COPY packages/core/src/judge-environment.json /runner/judge-environment.json

COPY apps/sandbox-runner/native/nojv-exec.c /usr/local/src/nojv-exec.c
RUN gcc -O2 -Wall -Wextra -Werror -o /usr/local/bin/nojv-exec /usr/local/src/nojv-exec.c

COPY --from=builder /build/apps/sandbox-runner/dist/ /runner/
COPY --from=builder /judge-toolchain/node_modules/ /node_modules/
RUN ln -s /node_modules/typescript/bin/tsc /usr/local/bin/tsc
# Python wrapper assets must travel with the runner. compiler.ts resolves
# them at `<dirname-of-compiler.js>/../assets/wrappers/...`, so with
# compiler.js at /runner/compiler.js the wrappers must live at
# /assets/wrappers/.
COPY apps/sandbox-runner/assets/wrappers/ /assets/wrappers/

ENV HOME="/tmp"
WORKDIR /workspace
USER sandbox

CMD ["node", "/runner/index.js"]
