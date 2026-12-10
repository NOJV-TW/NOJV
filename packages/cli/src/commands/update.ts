import { isClientVersionSupported, UNRELEASED_CLIENT_VERSION } from "@nojv/core/api";
import { spawnSync } from "node:child_process";

import { version } from "../../package.json";
import type { Command } from "../lib/command";
import { CliError, EXIT } from "../lib/errors";
import { npmCommand } from "../lib/npm";
import { latestPublishedVersion } from "../lib/update-check";

export const updateCommands: Command[] = [
  {
    path: ["update"],
    summary: "Upgrade nojv to the latest release with npm",
    usage: "[--check]",
    options: {
      check: { type: "boolean", description: "Only report whether an update exists" },
    },
    async run(ctx, values) {
      if (version === UNRELEASED_CLIENT_VERSION) {
        ctx.out(
          `nojv ${version} is a build from source. Run \`npm install --global @nojv/cli\` for a release.`,
        );
        return { current: version, latest: null, updated: false };
      }
      const latest = await latestPublishedVersion().catch(() => null);
      if (!latest)
        throw new CliError(
          "Could not get the latest nojv version from npm.",
          EXIT.error,
          "registry_unreachable",
        );
      const outdated = !isClientVersionSupported(version, latest);
      if (!outdated || values.check === true) {
        ctx.out(
          outdated
            ? `nojv ${latest} is available (you have ${version}).`
            : `nojv ${version} is up to date.`,
        );
        return { current: version, latest, updated: false };
      }
      ctx.info(`Installing nojv ${latest}...`);
      const [npm, prefix] = npmCommand();
      const result = spawnSync(npm, [...prefix, "install", "--global", `@nojv/cli@${latest}`], {
        stdio: ["ignore", 2, 2],
      });
      if (result.status !== 0) {
        throw new CliError(
          `npm install failed. Run \`npm install --global @nojv/cli@${latest}\` yourself.`,
          EXIT.error,
          "update_failed",
        );
      }
      ctx.out(`Updated nojv ${version} → ${latest}.`);
      return { current: version, latest, updated: true };
    },
  },
];
