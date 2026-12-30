# ADR-0024: The provenance check asks about every version until the time is up

- Status: Accepted
- Date: 2026-12-30
- Classification: derived_from_requirements
- Related requirements: REQ-RELEASE-NO-STORED-CREDENTIAL
- Related ADRs: ADR-0023 (amended here in step 3 of its decision), ADR-0022 (the ten minutes)
- Affected components: release (`scripts/check-published-provenance.mjs`)

## Context

The first release under the run's identity went out on 2026-12-30. All four
versions were published, and the registry's record of each is right. The
release run ended as failed all the same. Its last step, the provenance check,
reported one of the four: "@rqml/cli@0.12.2 names attestations that could not
be fetched (the registry answered 404)".

What happened, by the run's log and the registry's own times (UTC):

- 13:46:18, the four versions are published. 13:46:29, the check begins.
- 13:47:54, the registry lists `@rqml/cli` 0.12.2. Its attestations are not
  served yet.
- 13:48:46, the check gives up on that version. ADR-0023 decided that a listed
  version whose record is not right yet is asked about again for a minute.
- 13:51:27, the registry lists `@rqml/mcp` 0.9.2, five minutes after the
  publish.
- 13:52, the same check, run by hand, passes for all four.

The minute was a guess. The registry does not say how long it takes to list a
version, or how much later it serves the version's attestations. The check
also asked about the versions one after another, so the wait for one version
held up the others.

## Decision drivers

- A failed release run must mean that something is wrong with a record.
- No number is guessed where no source gives one.
- A record that is really wrong is still reported.

## Options considered

1. **A longer time to settle, such as five minutes.** Another guess.
2. **Wait on some findings and report others at once.** A document that could
   not be fetched would be waited for; a statement that names another
   repository would be reported. But it is not known either which parts of a
   record the registry fills in later.
3. **Ask about every version until its record is right or the time is up
   (chosen).** One limit is left, the ten minutes of ADR-0022.

## Decision

The sentence of ADR-0023 about the minute no longer holds. The rest of
ADR-0023 stands.

- The check asks the registry in rounds, fifteen seconds apart. In each round
  it asks about every version whose record was not right in the round before.
- A version is reported as right in the round that finds it so, and is not
  asked about again.
- What is still wrong when ten minutes are up is the failure. It is reported
  as the last round found it, with the time the registry was asked.

## Consequences

### Positive

- A registry that is slow in any part of a record no longer fails the run, as
  long as the record is right within ten minutes.
- One slow version does not hold up the others.
- A test replays what the registry did on 2026-12-30.

### Negative

- A record that is really wrong is reported only when the ten minutes are up.
  Before, it was reported about a minute after the version was listed.
- The ten minutes are a limit without a source too. Five minutes is the
  longest a listing has taken so far. If the registry takes longer than ten,
  the run ends as failed although the release is sound. The message says how
  long the registry was asked, and the check can be run by hand afterwards.
- The release run of 2026-12-30 stays failed in the history.

### Not part of this

Changing the ten minutes.

## Supersession

None. ADR-0023 stands as amended above.
