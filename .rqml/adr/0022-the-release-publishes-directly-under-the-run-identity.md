# ADR-0022: The release publishes directly under the run's identity

- Status: Accepted
- Date: 2026-12-30
- Classification: discretionary_design_choice
- Related requirements: REQ-RELEASE-NO-STORED-CREDENTIAL, REQ-RELEASE-REPIN, REQ-RELEASE-CHANGESET
- Related ADRs: none
- Affected components: `.github/workflows/release.yml`, `.github/workflows/ci.yml`, the four package manifests, `scripts/` (two new checks)

## Context

The release workflow publishes with a long-lived npm token kept as a repository
secret. REQ-RELEASE-NO-STORED-CREDENTIAL (approved 2026-12-30) asks for the
run's own short-lived identity instead. Two events stand behind it: the token
expired and stopped the 0.12.0 release on 2026-12-29, and the registry removes
direct publishing with such tokens in January 2027.

What the registry offers, as its own pages say (read 2026-12-30; the pages
were last edited between September and November 2026):

- **Trusted publishing.** A maintainer names, in each package's settings at the
  registry, the one workflow file of the one repository that may publish it.
  The run then proves its identity to the registry and needs no token. It
  needs npm 11.5.1 or later, Node.js 22.14.0 or later, a GitHub-hosted runner
  and the job permission `id-token: write`.
- **Two ways to publish under it.** Staged: the run stages a version, and a
  maintainer approves it at the registry with two-factor authentication before
  it goes live. Direct: the run's publish goes live at once. For a setting made
  today, staging is always allowed and direct publishing has to be chosen.
- **A new setting expires** unless a publish succeeds under it within two days.
  The registry does not test a setting when it is saved; a wrong one shows only
  at publishing, as "Unable to authenticate". A setting cannot be edited
  afterwards, only deleted and made again.
- **Provenance.** From a public repository the registry attaches to each
  version a statement of the repository, workflow and commit it was built
  from. The manifest's `repository.url` must then match the repository. None of
  the four packages names its repository today.

What the tools in this repository do (read in their code, 2026-12-30):

- The installed changesets tool (2.31.0) publishes with `pnpm publish`. pnpm
  before version 11 hands that to the npm command of the machine. It cannot
  stage. Version 3 of the tool can, and asks for pnpm 11.3.0 or later; the
  repository has pnpm 9.12.0.
- The release action in use (`changesets/action@v1`, as resolved on
  2026-12-30) writes a token into an `.npmrc` only when `NPM_TOKEN` is set.
  Without it, it goes on and leaves authentication to npm.
- The release workflow asks for Node.js 20.

## Decision drivers

- The requirement: no stored npm credential, and manifests that name the
  repository.
- Merging the release pull request stays the one act that releases.
- The change is small enough to be tried in one release, and the maintainer's
  part at the registry is short and can be timed.
- Where the repository can know that a release would fail, it says so early
  and names the reason.

## Options considered

### How a version reaches the registry

1. **Direct publishing under the run's identity (chosen).** The workflow loses
   its token and gains the permission; the tools stay as they are.
2. **Staged publishing under the run's identity.** It is what the registry sets
   by default, and it adds a second approval, at the registry, against a
   release nobody meant. But the installed release tool cannot stage. The
   version that can needs pnpm raised by two major versions, and that pnpm
   needs Node.js 22 or later everywhere, the build service's tests included.
   That is a larger change than the one to be tried, made before the first
   trial. Each release would also need three or four approvals at the registry
   on top of the merge.
3. **A token that may only stage.** Still a stored credential, which the
   requirement rules out, and it needs staging as well.

### The npm version on the runner

1. **Install the newest npm in the release job.** It downloads and runs new,
   unpinned code in the very job that publishes.
2. **Trust the Node.js version to bring it.** Node.js 24 does (24.16.0 carries
   npm 11.13.0). But if it ever did not, the failure would read as a wrong
   setting at the registry.
3. **Check it and stop (chosen).** A step before publishing compares the npm
   version with 11.5.1 and stops with both numbers.

### How the repository's half is checked

1. **By reading the workflow when it is changed.** Nothing fails when a later
   change puts a token back.
2. **By a script on every pull request (chosen).** It reads the release
   workflow and the manifests and fails with the reason.

### How provenance is checked

1. **By hand after a release.** It is then checked once and never again.
2. **As the last step of the release job (chosen).** When the run published
   something, it asks the registry for each version's provenance statement and
   compares the repository and the workflow file named in it. The registry
   lists a new version two to four minutes after the run (seen on 2026-12-29
   and 2026-12-30), so the step waits, for ten minutes at most.

## Decision

1. **`release.yml`** gains the job permission `id-token: write`, asks for
   Node.js 24, and loses both token variables (`NPM_TOKEN` and
   `NODE_AUTH_TOKEN`). `registry-url` stays, as in the registry's own example
   workflow. A step before the release action stops the job when npm is older
   than 11.5.1. A last step checks the provenance of what was published.
2. **The four manifests** get a `repository` entry: the type, the address
   `git+https://github.com/rqml-org/rqml.git`, and the package's directory.
3. **`scripts/check-release-publishing.mjs`**, run by `ci.yml`, fails when
   `release.yml` is missing or renamed, reads a secret other than the build
   service's own token, sets an npm credential, lacks the permission or asks
   for a Node.js older than 22.14.0, or when a published package's manifest
   does not name this repository and its directory. Its rules have tests.
4. **At the registry, by the maintainer,** for each of the four packages one
   trusted publisher: organization `rqml-org`, repository `rqml`, workflow
   `release.yml`, no environment, direct publishing allowed, the permission
   for dist-tags left off. Because a setting expires after two days, the four
   are made when the release pull request is ready to be merged, not before.
5. **A changeset** for the four packages goes with the change, since the
   manifests change. The release it produces is the trial of all of this.
6. **After the first release that passes,** the maintainer deletes the
   repository secret `NPM_TOKEN` and revokes the token at the registry.

## Consequences

### Positive

- No credential that can leak, expire or need renewing, and the release keeps
  working after the registry removes token publishing.
- Each published version carries a statement of where it was built.
- A token put back into the workflow, or a manifest that loses its repository,
  fails on the pull request that does it.

### Negative

- None of this can be tried without a real release. If the trial fails,
  nothing is published; it is repaired and the run is started again. Until the
  registry removes token publishing, the old way can be put back; after that it
  cannot.
- With direct publishing, whoever can merge the release pull request can
  publish. The merge is the only approval. Staging would add a second one and
  is left for later; the setting at the registry allows it already.
- The registry's half lies outside the repository. A wrong workflow name there
  shows only at the release.
- A setting cannot be edited. Renaming `release.yml` means deleting and making
  the four settings again, which is why the pull-request check names the file.
- The registry's pages do not say whether a publish that becomes `latest` needs
  the separate permission for dist-tags. Publishing under trusted publishing
  existed for more than a year before that permission did (2025-07-31 against
  2026-09-30), so most likely it does not. If the trial says otherwise, the
  four settings are made again with it.
- A release run takes up to ten minutes longer, and it can end red after the
  versions are out. The step's message says that the versions are published
  and what is missing.
- The release builds on Node.js 24 while the build service's tests run on
  Node.js 20. The tests pass under both. Which versions the build service
  tests is not decided here.

### Not part of this

Staged publishing; a protected environment with reviewers for the release job;
running the release job without a restored dependency cache, as the registry
advises; the Node.js version of `ci.yml`.

## Supersession

None.
