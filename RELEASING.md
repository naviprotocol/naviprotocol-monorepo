# Releasing

Every public package is published by [`publish.yml`](.github/workflows/publish.yml) through npm
[trusted publishing](https://docs.npmjs.com/trusted-publishers/) (OIDC). There is no npm token, and
nobody publishes from their own machine.

## Release to `latest`

1. Add a changeset with your change: `pnpm changeset`.
2. Bump the versions in a pull request: `pnpm changeset version`. Never edit `version` by hand.
3. Merge it to `main`. The Publish workflow starts and packs every version npm does not have yet.
4. Approve the run in the `npm-release` environment.

If a run fails halfway, re-run its failed jobs. Versions already on npm are skipped.

## Publish a test package

Run **Actions → Publish → Run workflow**, keep "Use workflow from" on `main`, and enter the branch
to publish. Or:

```bash
gh workflow run publish.yml -f channel=preview -f branch=<branch> -f packages=lending,multiply
```

- The branch has to be in this repository. Fork pull requests cannot be published.
- Leave `packages` empty to publish what the branch changes: packages with a changeset, or with a
  version npm does not have. Use `all` for every package.
- An internal dependency that npm does not have yet is published along with the package.

Versions look like `2.3.0-preview.20261223075420.cbd7bda` (next version, UTC time, commit) and go to
the `preview` dist-tag, so `latest` never moves. The run summary has the exact install command; pin
that version, because the next preview moves the tag.

## Setup

The workflow file name and the `npm` environment are part of each package's trusted publisher.
Renaming either one breaks publishing.

GitHub environments, both limited to the `main` branch:

| Environment   | Used for            | Required reviewers                     |
| ------------- | ------------------- | -------------------------------------- |
| `npm`         | every publish       | none                                   |
| `npm-release` | approving a release | the people who may release to `latest` |

GitHub creates a missing environment without any protection, so check that both exist before
configuring npm.

npm trusted publisher, once per package, by a maintainer with 2FA and npm 11.15 or later:

```bash
npm trust github @naviprotocol/<package> --repo naviprotocol/naviprotocol-monorepo --file publish.yml --env npm --allow-publish
```

**A new trusted publisher expires unless it publishes successfully within 2 days.** Publish a preview
of the package right after configuring it.

A new package has to exist on npm first: publish its first version by hand, then add its trusted
publisher. Do this before merging the package, because a release that includes it fails before
publishing anything.

If publishing fails with `ENEEDAUTH`, npm refused the OIDC exchange. The log line starting with
`oidc` has the reason, usually a trusted publisher that is missing, expired, or does not match.
