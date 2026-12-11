# CLI release

How the `@nojv/cli` npm package (the `nojv` CLI in `packages/cli`) is published, and how to recover from a bad publish. The package has no version line of its own: every system release tag `vX.Y.Z` also publishes `@nojv/cli@X.Y.Z` (ENG-10). The tag itself and the image release are in [Deployment](../operations/DEPLOYMENT.md#releasing). What the package does: [nojv CLI](../features/cli.md).

## Key code

- `.github/workflows/release-cli.yml` — PR check job and the tag release jobs
- `scripts/validate-release-run.mjs` — the tag validation shared with `build-images.yml`
- `packages/cli/package.json` — `version` (always `0.0.0` in the repository), `files`, `publishConfig` (`access: public`, `provenance: true`)
- `packages/core/src/api/client.ts` — `MIN_CLIENT_VERSION`, the oldest client the server accepts, and `UNRELEASED_CLIENT_VERSION`

## How a release flows

| Event                                                                                                        | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR touching `packages/cli/**`, `packages/core/src/**` (the bundled contract and shared code) or the workflow | Job **Pack nojv**: build, run `--version` and `--help` on the bundle, `pnpm --filter @nojv/cli publish --dry-run`                                                                                                                                                                                                                                                                                                                                                                           |
| Push of a tag `vX.Y.Z`                                                                                       | Job **Validate release** runs the same checks as the image release: a stable tag on a `main` commit whose `Verify Repository` check passed. Job **Publish nojv** then checks out that commit, sets `packages/cli/package.json` to `X.Y.Z`, builds, requires `--version` to print exactly `X.Y.Z` and runs `pnpm publish`. Job **Publish GitHub release** then creates the GitHub release `vX.Y.Z` with a link to the npm version, the install command and generated notes of the merged PRs |

The publish job refuses a version that is already on npm, and npm rejects it as well, so a version is published once. `pnpm publish` uses npm trusted publishing (OIDC) with provenance; no npm token is stored. The three tag jobs run only in `NOJV-TW/NOJV` and when the repository variable `NOJV_NPM_PUBLISH` is `true`; until then a tag releases the images and skips npm and the GitHub release. A GitHub release exists only for a tag whose npm publish succeeded, so do not create one by hand. The CLI and image workflows are independent: one can fail while the other succeeds.

A build from the repository reports `0.0.0`. The server's minimum-version check and the CLI's update notice skip that version, and `nojv update` says it is a build from source instead of installing a release.

## One-time owner setup

Prerequisites: an npm account with two-factor authentication and admin access to the `NOJV-TW/NOJV` repository settings.

1. Create the npm account and the npm organisation `nojv`, which owns the `@nojv` scope.
2. Claim the name. npm configures trusted publishers in the settings of an existing package, so publish a placeholder once from the owner account, in an empty directory outside the repository:

   ```bash
   printf '{ "name": "@nojv/cli", "version": "0.0.0" }\n' > package.json
   npm publish --access public
   npm deprecate @nojv/cli@0.0.0 "Placeholder. Install the latest version."
   ```

3. On npmjs.com, open `@nojv/cli` → Settings → Trusted publishing and add a GitHub Actions publisher: organization `NOJV-TW`, repository `NOJV`, workflow filename `release-cli.yml`, no environment, and allow `npm publish`. A new trusted publisher expires unless it completes a publish within two days, so add it just before the first tag after step 4.
4. In GitHub, open Settings → Secrets and variables → Actions → Variables and add `NOJV_NPM_PUBLISH` with the value `true`. The next release tag publishes `@nojv/cli` with the tag's version. Delete the variable to pause publishing; tags pushed meanwhile are not published.
5. After the first publish from the workflow succeeds, set npm Settings → Publishing access to require two-factor authentication and disallow tokens, so only the trusted publisher can publish.

Expected result: the npm page of the published version shows a provenance statement that links to the `release-cli.yml` run.

## Cut a release

1. Tag the release as in [Deployment](../operations/DEPLOYMENT.md#releasing). There is no separate CLI step.
2. In the Actions tab, confirm that **Release CLI** finished for the tag, and that the [GitHub release](https://github.com/NOJV-TW/NOJV/releases) `vX.Y.Z` links to `@nojv/cli@X.Y.Z`.
3. Verify the publish:

   ```bash
   npm view @nojv/cli version dist-tags
   npx --yes @nojv/cli@<X.Y.Z> --version
   ```

   Expected result: `latest` is `X.Y.Z` and the second command prints it.

## Raise the minimum client version

The minimum is a system version. Raise it only when the server stops supporting older clients.

1. Release the tag that contains the client change, as above, and confirm `@nojv/cli@<X.Y.Z>` is on npm.
2. In a later PR, set `MIN_CLIENT_VERSION` in `packages/core/src/api/client.ts` to `X.Y.Z`, then release it with a later tag. Never set it to a version that is not yet on npm.

Expected result: an older client gets 426 `upgrade_required` with `minimumVersion`, and its users run `nojv update`.

## Recover from a bad publish

A published `@nojv/cli@<version>` can never be published again, even after an unpublish, so fix forward.

1. Signed in with `npm login` as a package owner (add `--otp <code>` when asked), deprecate the bad version. Installs keep working and print the message:

   ```bash
   npm deprecate @nojv/cli@<bad-version> "Broken: <reason>. Use <good-version> or later."
   ```

2. If `latest` points at the bad version, move it back to the last good one:

   ```bash
   npm dist-tag add @nojv/cli@<good-version> latest
   ```

3. Fix the problem in a PR and release it with the next patch tag. Publishing moves `latest` to the fixed version; confirm with `npm view @nojv/cli dist-tags`.
4. Unpublish only for content that must not stay public, such as a leaked secret. npm allows it within 72 hours of publishing, or later only for a package with no dependents, under 300 weekly downloads and a single owner. Unpublishing every version blocks the name for 24 hours. Rotate the leaked secret regardless.

If only **Publish GitHub release** fails, rerun it; it skips a release that already exists. If **Publish nojv** fails before npm accepted the package, rerun the failed jobs of that run; the tag and the images are unaffected. A rerun that stops at "Refuse an already published version" means the earlier attempt did publish; confirm with `npm view @nojv/cli@<X.Y.Z> version`. An authentication or OIDC error means the trusted publisher does not match `NOJV-TW/NOJV` and `release-cli.yml`, or has expired; repeat step 3 of the owner setup and rerun the job. If a tag shows **Validate release**, **Publish nojv** and **Publish GitHub release** as skipped, `NOJV_NPM_PUBLISH` is not `true`.
