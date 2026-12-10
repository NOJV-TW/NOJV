# CLI release

How the `nojv` npm package (the CLI in `packages/cli`) is versioned and published, and how to recover from a bad publish. It is released independently of the web app (ENG-10); web releases are in [Deployment](../operations/DEPLOYMENT.md#releasing). What the package does: [nojv CLI](../features/cli.md).

## Key code

- `.changeset/config.json`, `.changeset/*.md` — pending changes; only `nojv` is versioned
- `.github/workflows/release-cli.yml` — PR check job and the `main` release job
- `packages/cli/package.json` — `version`, `files`, `publishConfig` (`access: public`, `provenance: true`)
- `packages/core/src/api/client.ts` — `MIN_CLIENT_VERSION`, the oldest client the server accepts

## How a release flows

| Event                                                                                                                         | Result                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR touching `packages/cli/**`, `packages/core/src/**` (the bundled contract and shared code), `.changeset/**` or the workflow | Job **Pack nojv**: build, run `--version` and `--help` on the bundle, `pnpm --filter nojv publish --dry-run`                                         |
| Push to `main` with pending changesets                                                                                        | Job **Version PR or publish** opens or updates the PR "Release nojv CLI": new version in `package.json`, `CHANGELOG.md`, consumed changesets removed |
| Push to `main` with no pending changesets (the version PR was merged)                                                         | The same job publishes the new version to npm with trusted publishing (OIDC) and provenance; no npm token is stored                                  |

The release job runs only when the repository variable `NOJV_NPM_PUBLISH` is `true` (last step of the owner setup); until then pushes to `main` skip it. Versions start at `0.x`; `1.0.0` marks feature completeness. A pull request opened with `GITHUB_TOKEN` does not start other workflows, so the version PR shows no CI checks.

## One-time owner setup

Prerequisites: an npm account with two-factor authentication and admin access to the `NOJV-TW/NOJV` repository settings.

1. Create the npm account, and an npm organisation if the package should be owned by one.
2. Claim the name. npm configures trusted publishers in the settings of an existing package, so publish a placeholder once from the owner account, in an empty directory outside the repository:

   ```bash
   printf '{ "name": "nojv", "version": "0.0.0" }\n' > package.json
   npm publish --access public
   npm deprecate nojv@0.0.0 "Placeholder. Install the latest version."
   ```

3. On npmjs.com, open `nojv` → Settings → Trusted publishing and add a GitHub Actions publisher: organization `NOJV-TW`, repository `NOJV`, workflow filename `release-cli.yml`, no environment, and allow `npm publish`. A new trusted publisher expires unless it completes a publish within two days, so add it just before step 5.
4. In GitHub, open Settings → Actions → General → Workflow permissions and enable **Allow GitHub Actions to create and approve pull requests**; without it the release job cannot open the version PR.
5. In GitHub, open Settings → Secrets and variables → Actions → Variables and add `NOJV_NPM_PUBLISH` with the value `true`. The next push to `main` runs the release job: with no pending changesets it publishes the version already in `packages/cli/package.json` (the first run publishes `0.1.0`); with pending changesets it opens the version PR first. Delete the variable to pause publishing.
6. After the first publish from the workflow succeeds, set npm Settings → Publishing access to require two-factor authentication and disallow tokens, so only the trusted publisher can publish.

Expected result: the npm page of the published version shows a provenance statement that links to the `release-cli.yml` run.

## Cut a release

1. In the PR that changes what `nojv` users get (commands, flags, `--json` output, exit codes, or a server contract change the client needs), run from the repository root:

   ```bash
   pnpm changeset
   ```

   Select `nojv`, choose the bump (in `0.x`, `minor` for a breaking change or a new command, `patch` otherwise), write the summary for users and commit the new `.changeset/*.md` file.

2. Merge the PR after **Pack nojv** and the usual CI pass. The release job opens or updates "Release nojv CLI".
3. Review the version and changelog in that PR, then merge it. Pending changesets from later PRs keep accumulating in the same PR until it is merged.
4. Verify the publish:

   ```bash
   npm view nojv version dist-tags
   npx --yes nojv@<version> --version
   ```

   Expected result: `latest` is the new version and the second command prints it.

## Raise the minimum client version

Raise it only when the server stops supporting older clients.

1. Release the `nojv` version the server change needs, as above.
2. In a web PR, set `MIN_CLIENT_VERSION` in `packages/core/src/api/client.ts` to that version and release the web app.

Expected result: an older client gets 426 `upgrade_required` with `minimumVersion`, and its users run `nojv update`.

## Recover from a bad publish

A published `nojv@<version>` can never be published again, even after an unpublish, so fix forward.

1. Signed in with `npm login` as a package owner (add `--otp <code>` when asked), deprecate the bad version. Installs keep working and print the message:

   ```bash
   npm deprecate nojv@<bad-version> "Broken: <reason>. Use <good-version> or later."
   ```

2. If `latest` points at the bad version, move it back to the last good one:

   ```bash
   npm dist-tag add nojv@<good-version> latest
   ```

3. Fix the problem in a PR with a `patch` changeset, merge it, then merge the version PR. Publishing moves `latest` to the fixed version; confirm with `npm view nojv dist-tags`.
4. Unpublish only for content that must not stay public, such as a leaked secret. npm allows it within 72 hours of publishing, or later only for a package with no dependents, under 300 weekly downloads and a single owner. Unpublishing every version blocks the name for 24 hours. Rotate the leaked secret regardless.

If the release job fails with an authentication or OIDC error, the trusted publisher does not match `NOJV-TW/NOJV` and `release-cli.yml`, or has expired; repeat step 3 of the owner setup and rerun the job. If pushes to `main` show no **Version PR or publish** job, `NOJV_NPM_PUBLISH` is not `true`.
