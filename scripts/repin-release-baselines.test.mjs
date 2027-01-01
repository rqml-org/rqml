/**
 * REQ-RELEASE-REPIN — the classifier that decides which baselines a release may
 * re-pin on its own authority.
 *
 * This is the safety boundary of the whole mechanism: everything it calls
 * "sanctioned" gets its baseline refreshed by a bot, with no human reading the
 * diff. So the tests care much more about what it refuses than what it allows —
 * CRIT-REPIN-UNSANCTIONED is the criterion that keeps drift detection worth
 * having.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { classifyManifestDiff, sortDrift } from "./repin-release-baselines.mjs";

const diff = (...lines) =>
  ["--- a/package.json", "+++ b/package.json", "@@ -1,5 +1,5 @@", ...lines].join("\n");

test("a pure version bump is sanctioned", () => {
  const verdict = classifyManifestDiff(
    diff('-  "version": "0.10.0",', '+  "version": "0.11.0",'),
  );
  assert.equal(verdict.sanctioned, true);
});

test("internal @rqml/* dependency pins moving with the release are sanctioned", () => {
  const verdict = classifyManifestDiff(
    diff(
      '-  "version": "0.8.0",',
      '+  "version": "0.9.0",',
      '-  "@rqml/schema": "0.2.1",',
      '+  "@rqml/schema": "0.2.2",',
    ),
  );
  assert.equal(verdict.sanctioned, true);
});

test("an unchanged manifest is trivially sanctioned", () => {
  assert.equal(classifyManifestDiff(diff()).sanctioned, true);
});

// --- what it must refuse (CRIT-REPIN-UNSANCTIONED) ----------------------

test("a new third-party runtime dependency is NOT sanctioned", () => {
  const verdict = classifyManifestDiff(
    diff(
      '-  "version": "0.10.0",',
      '+  "version": "0.11.0",',
      '+  "left-pad": "^1.3.0",',
    ),
  );
  assert.equal(verdict.sanctioned, false);
  assert.match(
    verdict.reason,
    /left-pad/,
    "names what stopped it, so the log is actionable",
  );
});

test("a changed bin entry is NOT sanctioned — REQ-CLI-BINARY pins that fragment", () => {
  const verdict = classifyManifestDiff(
    diff('-    "rqml": "./dist/index.js"', '+    "rqml": "./dist/cli.js"'),
  );
  assert.equal(verdict.sanctioned, false);
});

test("a removed dependency is NOT sanctioned, even alongside a real bump", () => {
  const verdict = classifyManifestDiff(
    diff(
      '-  "version": "1.0.0",',
      '+  "version": "1.0.1",',
      '-  "libxml2-wasm": "^0.7.1",',
    ),
  );
  assert.equal(verdict.sanctioned, false);
});

test("a lookalike key is not mistaken for the version field", () => {
  // "versionRange" starts with "version" — an anchored-prefix bug would pass it.
  const verdict = classifyManifestDiff(diff('+  "versionRange": ">=1.0.0",'));
  assert.equal(verdict.sanctioned, false);
});

test("a scoped package that is not @rqml/* is NOT sanctioned", () => {
  const verdict = classifyManifestDiff(diff('+  "@types/node": "^20.0.0",'));
  assert.equal(verdict.sanctioned, false);
});

// Which links of a check report count as a baseline the bump made stale. The
// check lists a link without a recorded baseline among the drifted links, and
// a bot that refreshed every drifted link to a bumped manifest would record a
// baseline for a file that nobody ever read.

const link = (edgeId, status) => ({ edgeId, uri: "packages/cli/package.json", status });

test("a link that changed against its recorded baseline is stale", () => {
  const { stale, other } = sortDrift({ drift: [link("E-A", "changed")] });
  assert.deepEqual(stale, [link("E-A", "changed")]);
  assert.deepEqual(other, []);
});

test("a link without a recorded baseline is NOT stale, though its manifest was bumped", () => {
  const { stale, other } = sortDrift({
    drift: [link("E-A", "unrecorded"), link("E-B", "changed")],
  });
  assert.deepEqual(
    stale.map((one) => one.edgeId),
    ["E-B"],
  );
  assert.deepEqual(other, [link("E-A", "unrecorded")]);
});

test("a link whose file is missing, or whose status is not known, is NOT stale", () => {
  const { stale, other } = sortDrift({
    drift: [link("E-A", "missing"), link("E-B", "something-new"), { edgeId: "E-C" }],
  });
  assert.deepEqual(stale, []);
  assert.equal(other.length, 3);
});

test("a fragment-scoped notice is stale, as before", () => {
  const { stale, other } = sortDrift({
    drift: [],
    contextChanged: [link("E-A", "context-changed")],
  });
  assert.deepEqual(stale, [link("E-A", "context-changed")]);
  assert.deepEqual(other, []);
});

test("a report without the lists gives nothing to re-pin", () => {
  assert.deepEqual(sortDrift({}), { stale: [], other: [] });
  assert.deepEqual(sortDrift(null), { stale: [], other: [] });
});
