# ADR-0023: The release rules read the workflow as a document, and the registry is asked who published

- Status: Accepted
- Date: 2026-12-30
- Classification: derived_from_requirements
- Related requirements: REQ-RELEASE-NO-STORED-CREDENTIAL, REQ-RELEASE-REPIN
- Related ADRs: ADR-0022 (amended here in steps 1 and 3 of its decision, and in two sentences of its consequences)
- Affected components: release (`.github/workflows/release.yml`, `scripts/check-release-publishing.mjs`, `scripts/check-published-provenance.mjs`), the repository's root manifest

## Context

ADR-0022 decided that the release publishes under the run's identity, that a
script checks the repository's half on every pull request, and that the last
step of a release asks the registry for the provenance of what was published.
An independent read of the build that followed found no reason for the first
release to fail. It found that the two checks could pass when they should not.
Each of these was reproduced.

- **The permission was looked for anywhere in the file.** The rule accepted the
  words `id-token: write` wherever they stood. A job that sets permissions of
  its own replaces the workflow's, so a publishing job without the permission
  passed. So did the permission on another job, or the words inside a step.
- **The Node.js rule allowed versions whose npm cannot publish this way.** The
  job publishes with the npm its Node.js brings. Node.js 22 brings npm 10.9.
  Node.js 24.0.0 brings 11.3.0, and 24.5.0 is the first that brings 11.5.1
  (the release index at nodejs.org). The rule asked for 22.14.0, which is what
  the registry asks of Node.js itself.
- **Nothing checked that the two steps of the release job were there.** The
  step that checks the runner and the step that checks provenance could be
  removed with every check passing.
- **A provenance statement does not show who published.** A publish with a
  stored token can carry one too. The registry's entry for a version names a
  trusted publisher when the version was published under a run's identity,
  and none when a token was used. This was seen on six live versions.
- **Secrets were read with regard to case.** The build service reads
  `SECRETS.X` as `secrets.X`. The rule did not. A quoted `#` in a step could
  also hide the rest of its line from the rule.
- **Reached through a symbolic link, both scripts did nothing and passed.**
- **An empty list of published versions passed.**
- **A release can be partial.** The packages are published one by one, each
  under its own setting at the registry. With one setting wrong, three versions
  are out and one is missing. The publishing step then fails, and the
  provenance step was skipped, so the three were never checked.
- **The registry's record was asked for once.** One failed request right after
  a version was listed failed the run.

## Decision drivers

- A check that passes must mean what it says. The release cannot be rehearsed,
  so a rule that passes wrongly is found out only at a release.
- The rules guard against accident: a later change that tightens permissions,
  lowers the Node.js version, drops a step or puts a token back. They do not
  stop someone who means to get around them, since whoever may change the
  workflow may change the rules.
- Strict before clever. A form that cannot be checked is refused, with what to
  write in its place.
- The approved requirement keeps its wording. Its criterion already speaks of
  "the publishing job".

## Options considered

### How the workflow is read

1. **As text, with the patterns repaired case by case.** Every case above is a
   place where text and meaning part. The list grows with each report.
2. **With a reader of our own for the part of YAML the workflow uses.** A
   second parser to keep right.
3. **With a YAML parser (chosen).** The parser is `js-yaml`, which the
   repository's lockfile already holds through another tool. It becomes a
   development dependency of the repository's root. No published package gains
   a dependency.

### Which Node.js the workflow may ask for

1. **The registry's floor for Node.js, 22.14.0, and leave npm to the step that
   checks the runner.** A too-old npm then shows only in the first run after
   the merge, and it stops every run of the release workflow.
2. **The first Node.js whose own npm is new enough, 24.5.0 (chosen).** Only a
   plain version is read (`24`, `24.x`, `24.5`, `24.5.0`). The step that checks
   the runner stays, since it sees the machine itself.

### What shows that a version was published under the run's identity

1. **The provenance statement alone.** A token publish can carry one.
2. **Nothing; the workflow holds no credential.** Then the requirement's first
   sentence is never observed on what was published.
3. **The registry's entry for the version (chosen),** together with the
   statement. The entry names a trusted publisher. The registry's
   documentation, as far as it was read, does not describe this field; it was
   read from live entries on 2026-12-30.

### A release of which only a part went out

1. **Check provenance only when the publishing step passed.** The versions
   that went out before the failure are then never checked.
2. **Check whatever was published (chosen).** The step runs unless the run was
   cancelled, on the versions the publishing step reports.

## Decision

ADR-0022 stands, with these parts made exact.

1. **The rules script** (step 3 of ADR-0022) reads `release.yml` as a YAML
   document.
   - Exactly one job publishes. It is the job with the release action.
   - The permission counts where it applies to that job: the job's own
     permissions if it has any, otherwise the workflow's. It must be named;
     granting everything at once is refused.
   - That job runs on a runner the build service hosts, sets up Node.js once
     before publishing, asks for 24.5.0 or later as a plain version, and points
     npm at the public registry or at none.
   - It runs the runner check before the publishing step, and the provenance
     check once after it, handed the versions the publishing step reports, and
     not skipped when that step failed.
   - A secret is found in any spelling of case and in both forms of naming it,
     in every job. So are npm's own names for a credential, npm's configuration
     file, and a variable that configures npm.
   - The workflow is not one that other workflows call.
2. **`release.yml`** (step 1 of ADR-0022). The provenance step runs unless the
   run was cancelled. One more step, which runs only when the job failed,
   prints the lines npm logged about the run's identity, each log under the
   command it belongs to. It is not in ADR-0022.
3. **The provenance check** fails when the registry's entry names no trusted
   publisher, and when no version is named. A version that is listed with a
   record that is not right yet is asked about again for a minute. Each request
   ends by itself after twenty seconds.
4. **Both scripts** run also when reached through a symbolic link.

Two sentences of ADR-0022 are corrected.

- "If the trial fails, nothing is published." A release can be partial. The
  next run publishes what is missing. What went out is checked in the run that
  published it.
- A refused identity does not read as a missing login. The setup step leaves a
  placeholder credential, npm goes on with it, and the registry answers "404
  Not Found". The reason is in npm's log, which the last step prints.

## Consequences

### Positive

- The rules read what the build service reads. A comment, a quoted character
  or the place of a line no longer changes the verdict.
- Removing either check from the release job fails on the pull request that
  does it.
- The first sentence of the requirement is observed on each published version.
- Each case above is held by a test. Of 49 faults planted in the two scripts,
  one at a time, the tests found 48. The last cannot change a verdict while the
  floor's third number is 0.

### Negative

- The rules refuse workflows that would work: every permission granted at
  once, `lts/*` as the Node.js version, a runner taken from a matrix, a second
  job that publishes. Each refusal says what to write.
- They do not stop intent. A credential handed in under another name and
  written to a file of another name passes.
- The check of who published leans on a field the registry does not document.
  If the registry stops giving it, a release ends red after its versions are
  out, with a message that says what is missing. This record is then revisited.
- A record that is wrong is reported about a minute later than before, for
  each version.
- One more development dependency at the root.

### Not part of this

Comparing the commit and the run named in the provenance statement; naming
actions by commit and not by a moving tag; what ADR-0022 already left out, such
as running the release job without a restored dependency cache. As ADR-0022
decided, the permission is granted to the whole job, so every step of it can
ask for the run's identity.

## Supersession

None. ADR-0022 stands as amended above.
