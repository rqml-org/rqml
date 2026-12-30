/**
 * CRIT-RELEASE-PROVENANCE of REQ-RELEASE-NO-STORED-CREDENTIAL — reading the
 * registry's record of who published a version and where it was built.
 *
 * The check runs against the registry only at a release. These tests give it
 * the registry's answers as documents, in the shape the registry serves them,
 * and care most about the answers it must not accept.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  WAIT,
  parsePublished,
  provenanceFindings,
  recordFindings,
  run,
} from "./check-published-provenance.mjs";

const PKG = { name: "@rqml/core", version: "0.10.2" };
const EXPECTED = {
  repository: "rqml-org/rqml",
  workflow: ".github/workflows/release.yml",
};
const VERSION_URL = "https://registry.npmjs.org/@rqml%2fcore/0.10.2";
const ATTESTATIONS_URL =
  "https://registry.npmjs.org/-/npm/v1/attestations/@rqml%2fcore@0.10.2";
/** The registry's entry for a version published under a run's identity, with provenance. */
const MANIFEST = {
  name: PKG.name,
  version: PKG.version,
  _npmUser: {
    name: "GitHub Actions",
    trustedPublisher: {
      id: "github",
      oidcConfigId: "00000000-0000-0000-0000-000000000000",
    },
  },
  dist: {
    attestations: {
      url: ATTESTATIONS_URL,
      provenance: { predicateType: "https://slsa.dev/provenance/v1" },
    },
  },
};
/** The same version as the registry lists one published with a token. */
const BY_TOKEN = { ...MANIFEST, _npmUser: { name: "someone" } };

/** The registry's attestations document for one version, with a provenance statement. */
function attestations({
  subject = "pkg:npm/%40rqml/core@0.10.2",
  repository = "https://github.com/rqml-org/rqml",
  path = ".github/workflows/release.yml",
} = {}) {
  const statement = {
    _type: "https://in-toto.io/Statement/v1",
    subject: [{ name: subject, digest: { sha512: "00" } }],
    predicateType: "https://slsa.dev/provenance/v1",
    predicate: {
      buildDefinition: {
        buildType:
          "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
        externalParameters: { workflow: { ref: "refs/heads/main", repository, path } },
      },
    },
  };
  const payload = Buffer.from(JSON.stringify(statement)).toString("base64");
  return {
    attestations: [
      {
        predicateType: "https://github.com/npm/attestation/tree/main/specs/publish/v0.1",
        bundle: { dsseEnvelope: { payload: Buffer.from("{}").toString("base64") } },
      },
      {
        predicateType: "https://slsa.dev/provenance/v1",
        bundle: { dsseEnvelope: { payload } },
      },
    ],
  };
}

test("a version published under a run's identity and built by the release workflow passes (CRIT-RELEASE-PROVENANCE)", () => {
  assert.deepEqual(provenanceFindings(PKG, MANIFEST, attestations(), EXPECTED), []);
});

test("a version published with a token is refused, also when it carries a right provenance statement", () => {
  const findings = provenanceFindings(PKG, BY_TOKEN, attestations(), EXPECTED);
  assert.equal(findings.length, 1);
  assert.ok(findings[0].includes("was not published under a run's identity"));
  assert.ok(findings[0].includes("no trusted publisher"));

  // No record of who published at all, or a publisher that is not this build service.
  for (const user of [undefined, null, {}, { trustedPublisher: null }]) {
    const found = provenanceFindings(
      PKG,
      { ...MANIFEST, _npmUser: user },
      attestations(),
      EXPECTED,
    );
    assert.equal(found.length, 1, JSON.stringify(user));
    assert.ok(found[0].includes("was not published under a run's identity"));
  }
  const other = provenanceFindings(
    PKG,
    { ...MANIFEST, _npmUser: { trustedPublisher: { id: "gitlab" } } },
    attestations(),
    EXPECTED,
  );
  assert.equal(other.length, 1);
  assert.ok(other[0].includes('the trusted publisher {"id":"gitlab"}'));
});

test("a version published without provenance is refused", () => {
  const plain = { ...MANIFEST, dist: { tarball: "x" } };
  const findings = provenanceFindings(PKG, plain, undefined, EXPECTED);
  assert.equal(findings.length, 1);
  assert.ok(findings[0].includes("no attestations"));

  // With a token and without provenance, as every version before this change: both are said.
  const neither = provenanceFindings(
    PKG,
    { ...BY_TOKEN, dist: { tarball: "x" } },
    undefined,
    EXPECTED,
  );
  assert.equal(neither.length, 2);
  assert.ok(neither[0].includes("no trusted publisher"));
  assert.ok(neither[1].includes("no attestations"));
});

test("attestations without a provenance statement are refused", () => {
  const onlyPublish = { attestations: [attestations().attestations[0]] };
  for (const doc of [onlyPublish, { attestations: [] }, {}, undefined]) {
    const findings = provenanceFindings(PKG, MANIFEST, doc, EXPECTED);
    assert.equal(findings.length, 1);
    assert.ok(findings[0].includes("no provenance statement"));
  }
});

test("a statement that names another repository or workflow is refused", () => {
  const fork = provenanceFindings(
    PKG,
    MANIFEST,
    attestations({ repository: "https://github.com/someone/rqml" }),
    EXPECTED,
  );
  assert.equal(fork.length, 1);
  assert.ok(fork[0].includes("someone/rqml") && fork[0].includes("rqml-org/rqml"));

  const other = provenanceFindings(
    PKG,
    MANIFEST,
    attestations({ path: ".github/workflows/ci.yml" }),
    EXPECTED,
  );
  assert.equal(other.length, 1);
  assert.ok(other[0].includes("ci.yml") && other[0].includes("release.yml"));

  // What is expected is what the caller says, not a value of its own.
  const elsewhere = { repository: "other/place", workflow: ".github/workflows/x.yml" };
  assert.equal(provenanceFindings(PKG, MANIFEST, attestations(), elsewhere).length, 2);
});

test("a statement about another package or version is refused", () => {
  for (const subject of ["pkg:npm/%40rqml/core@0.10.1", "pkg:npm/%40rqml/cli@0.10.2"]) {
    const findings = provenanceFindings(
      PKG,
      MANIFEST,
      attestations({ subject }),
      EXPECTED,
    );
    assert.equal(findings.length, 1);
    assert.ok(findings[0].includes("not about pkg:npm/%40rqml/core@0.10.2"));
  }
});

test("a statement that cannot be read is refused, not passed", () => {
  const broken = {
    attestations: [
      {
        predicateType: "https://slsa.dev/provenance/v1",
        bundle: { dsseEnvelope: { payload: "bm90IGpzb24=" } },
      },
    ],
  };
  assert.ok(
    provenanceFindings(PKG, MANIFEST, broken, EXPECTED)[0].includes("could not be read"),
  );
  const empty = {
    attestations: [{ predicateType: "https://slsa.dev/provenance/v1", bundle: {} }],
  };
  assert.ok(
    provenanceFindings(PKG, MANIFEST, empty, EXPECTED)[0].includes("could not be read"),
  );
  // A statement that is JSON, but not a statement.
  const nothing = {
    attestations: [
      {
        predicateType: "https://slsa.dev/provenance/v1",
        bundle: { dsseEnvelope: { payload: Buffer.from("null").toString("base64") } },
      },
    ],
  };
  assert.equal(provenanceFindings(PKG, MANIFEST, nothing, EXPECTED).length, 3);
});

test("an unscoped package's statement is matched by its plain name", () => {
  const pkg = { name: "plain", version: "1.0.0" };
  assert.deepEqual(
    provenanceFindings(
      pkg,
      MANIFEST,
      attestations({ subject: "pkg:npm/plain@1.0.0" }),
      EXPECTED,
    ),
    [],
  );
});

test("published versions are read from the release action's JSON or from words", () => {
  assert.deepEqual(
    parsePublished(
      '[{"name":"@rqml/core","version":"0.10.2"},{"name":"@rqml/cli","version":"0.12.2"}]',
      [],
    ),
    [
      { name: "@rqml/core", version: "0.10.2" },
      { name: "@rqml/cli", version: "0.12.2" },
    ],
  );
  assert.deepEqual(parsePublished(undefined, ["@rqml/mcp@0.9.2", "plain@1.0.0-next.1"]), [
    { name: "@rqml/mcp", version: "0.9.2" },
    { name: "plain", version: "1.0.0-next.1" },
  ]);
  assert.deepEqual(parsePublished("", []), []);
  assert.deepEqual(parsePublished("[]", ["ignored@1.0.0"]), []);
});

test("anything that is not a package name and version is refused before the registry is asked", () => {
  for (const words of [
    ["@rqml/core"],
    ["core"],
    ["@rqml/core@latest"],
    ["../x@1.0.0"],
    ["a b@1.0.0"],
  ]) {
    assert.throws(
      () => parsePublished(undefined, words),
      /not a package name and version/,
    );
  }
  assert.throws(() => parsePublished('{"name":"x","version":"1.0.0"}', []), /not a list/);
  assert.throws(
    () => parsePublished('[{"name":"x/../../y","version":"1.0.0"}]', []),
    /not a package name and version/,
  );
  assert.throws(() => parsePublished("[null]", []), /not a package name and version/);
});

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const notFound = { ok: false, status: 404, json: async () => ({ error: "not found" }) };

/**
 * A clock and a registry. `routes` gives, per address, what the registry
 * answers to the n-th request for it (counted from 1); an answer that is an
 * Error is thrown, as a failed request is.
 */
function registry(routes) {
  let time = 0;
  const asked = [];
  const options = [];
  const counts = new Map();
  return {
    asked,
    options,
    get time() {
      return time;
    },
    count: (url) => counts.get(url) ?? 0,
    clock: {
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      deadline: WAIT.total,
      interval: WAIT.interval,
      fetch: async (url, init) => {
        asked.push(url);
        options.push(init);
        const n = (counts.get(url) ?? 0) + 1;
        counts.set(url, n);
        const route = routes[url];
        if (route === undefined) throw new Error(`no such address in this test: ${url}`);
        const answer = route(n);
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
}

/**
 * Run the whole check against a registry of the test. Returns the exit code,
 * the lines printed (`out`, each with the time it was printed at in `outAt`),
 * the error lines and the registry.
 */
async function check({ json, words = [], routes }) {
  const outAt = [];
  const err = [];
  const r = registry(routes ?? {});
  const code = await run({
    json,
    words,
    expected: EXPECTED,
    clock: r.clock,
    print: (line) => outAt.push({ line, time: r.time }),
    printError: (line) => err.push(line),
  });
  return { code, out: outAt.map((o) => o.line), outAt, err, registry: r };
}

const CLI = { name: "@rqml/cli", version: "0.12.2" };
const CLI_URL = "https://registry.npmjs.org/@rqml%2fcli/0.12.2";
const CLI_ATTESTATIONS =
  "https://registry.npmjs.org/-/npm/v1/attestations/@rqml%2fcli@0.12.2";
const CLI_MANIFEST = {
  ...MANIFEST,
  name: CLI.name,
  version: CLI.version,
  dist: { attestations: { url: CLI_ATTESTATIONS } },
};
const cliAttestations = () => attestations({ subject: "pkg:npm/%40rqml/cli@0.12.2" });
const ONE = JSON.stringify([PKG]);
const BOTH = JSON.stringify([PKG, CLI]);
/** A registry's answers for a version whose record is right from the first request. */
const CORE_RIGHT = {
  [VERSION_URL]: () => ok(MANIFEST),
  [ATTESTATIONS_URL]: () => ok(attestations()),
};
const CLI_RIGHT = {
  [CLI_URL]: () => ok(CLI_MANIFEST),
  [CLI_ATTESTATIONS]: () => ok(cliAttestations()),
};
/** How many rounds fit before the time is up: one at the start, one after every interval. */
const ROUNDS = WAIT.total / WAIT.interval + 1;

test("one ask says what the registry answers now, and does not wait", async () => {
  const right = registry(CORE_RIGHT);
  assert.deepEqual(await recordFindings(PKG, EXPECTED, right.clock.fetch), []);
  assert.deepEqual(right.asked, [VERSION_URL, ATTESTATIONS_URL]);
  // Every request can end by itself: none waits on the registry for ever.
  for (const init of right.options) {
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers.accept, "application/json");
  }

  const unlisted = registry({ [VERSION_URL]: () => notFound });
  assert.deepEqual(await recordFindings(PKG, EXPECTED, unlisted.clock.fetch), [
    "is not listed by the registry (the registry answered 404).",
  ]);
  assert.deepEqual(unlisted.asked, [VERSION_URL]);

  const down = registry({ [VERSION_URL]: () => new Error("network") });
  assert.deepEqual(await recordFindings(PKG, EXPECTED, down.clock.fetch), [
    "is not listed by the registry (network).",
  ]);

  const unfetched = registry({
    [VERSION_URL]: () => ok(MANIFEST),
    [ATTESTATIONS_URL]: () => notFound,
  });
  assert.deepEqual(await recordFindings(PKG, EXPECTED, unfetched.clock.fetch), [
    "names attestations that could not be fetched (the registry answered 404).",
  ]);
  for (const r of [right, unlisted, down, unfetched]) assert.equal(r.time, 0);
});

test("the statement is asked for at the registry only, whatever the entry says", async () => {
  const elsewhere = "https://example.invalid/-/npm/v1/attestations/@rqml%2fcore@0.10.2";
  const r = registry({
    [VERSION_URL]: () => ok({ ...MANIFEST, dist: { attestations: { url: elsewhere } } }),
    [elsewhere]: () => ok(attestations()),
  });
  assert.deepEqual(await recordFindings(PKG, EXPECTED, r.clock.fetch), [
    `names its attestations at ${elsewhere}, which is not the registry.`,
  ]);
  assert.equal(r.count(elsewhere), 0);
  assert.deepEqual(r.asked, [VERSION_URL]);
});

test("a version is waited for until the registry lists it", async () => {
  const result = await check({
    json: ONE,
    routes: {
      [VERSION_URL]: (n) => (n >= 9 ? ok(MANIFEST) : notFound),
      [ATTESTATIONS_URL]: () => ok(attestations()),
    },
  });
  assert.equal(result.code, 0);
  assert.deepEqual(result.err, []);
  assert.equal(result.registry.count(VERSION_URL), 9);
  assert.equal(result.registry.count(ATTESTATIONS_URL), 1);
  assert.equal(result.registry.time, 8 * WAIT.interval);
});

test("a request that fails is tried again in the next round", async () => {
  const result = await check({
    json: ONE,
    routes: {
      [VERSION_URL]: (n) => (n <= 2 ? new Error("network") : ok(MANIFEST)),
      [ATTESTATIONS_URL]: (n) => (n === 1 ? new Error("network") : ok(attestations())),
    },
  });
  assert.equal(result.code, 0);
  assert.equal(result.registry.count(VERSION_URL), 4);
  assert.equal(result.registry.count(ATTESTATIONS_URL), 2);
});

test("a version the registry never lists is a failure, found when the time is up", async () => {
  const result = await check({ json: ONE, routes: { [VERSION_URL]: () => notFound } });
  assert.equal(result.code, 1);
  assert.deepEqual(result.out, []);
  assert.equal(result.err.length, 2);
  assert.equal(
    result.err[0],
    "✗ @rqml/core@0.10.2 is not listed by the registry (the registry answered 404).",
  );
  assert.ok(result.err[1].startsWith("The registry was asked for 600 seconds."));
  assert.ok(result.err[1].includes("stays published"));
  assert.equal(result.registry.time, WAIT.total);
  assert.equal(result.registry.count(VERSION_URL), ROUNDS);
});

test("attestations served later than the version is listed are waited for (the release of 2026-12-30)", async () => {
  // As the registry answered then: one version listed after a minute and a
  // half, its attestations not served for more than a minute after that; the
  // other version listed only after five minutes.
  const result = await check({
    json: JSON.stringify([CLI, PKG]),
    routes: {
      [CLI_URL]: (n) => (n >= 7 ? ok(CLI_MANIFEST) : notFound),
      [CLI_ATTESTATIONS]: (n) => (n >= 7 ? ok(cliAttestations()) : notFound),
      [VERSION_URL]: (n) => (n >= 21 ? ok(MANIFEST) : notFound),
      [ATTESTATIONS_URL]: () => ok(attestations()),
    },
  });
  assert.equal(result.code, 0);
  assert.deepEqual(result.err, []);
  assert.deepEqual(
    result.outAt.map((o) => [o.line.split(":")[0], o.time]),
    [
      // Listed at 90 seconds, right at 180: six rounds without its attestations.
      ["✓ @rqml/cli@0.12.2", 12 * WAIT.interval],
      ["✓ @rqml/core@0.10.2", 20 * WAIT.interval],
    ],
  );
});

test("a record that is not complete when the version is first listed is asked for again", async () => {
  // The entry first without its attestations, then with them.
  const late = await check({
    json: ONE,
    routes: {
      [VERSION_URL]: (n) =>
        ok(n >= 3 ? MANIFEST : { ...MANIFEST, dist: { tarball: "x" } }),
      [ATTESTATIONS_URL]: () => ok(attestations()),
    },
  });
  assert.equal(late.code, 0);
  assert.equal(late.registry.count(VERSION_URL), 3);

  // The attestations document not yet whole, and the publisher named later.
  const growing = await check({
    json: ONE,
    routes: {
      [VERSION_URL]: (n) => ok(n >= 5 ? MANIFEST : BY_TOKEN),
      [ATTESTATIONS_URL]: (n) => ok(n >= 3 ? attestations() : { attestations: [] }),
    },
  });
  assert.equal(growing.code, 0);
  assert.equal(growing.registry.time, 4 * WAIT.interval);
});

test("a record that stays wrong is a failure when the time is up, as the last round found it", async () => {
  const result = await check({
    json: ONE,
    routes: {
      [VERSION_URL]: (n) => (n >= 3 ? ok(BY_TOKEN) : notFound),
      [ATTESTATIONS_URL]: () => ok(attestations({ path: ".github/workflows/ci.yml" })),
    },
  });
  assert.equal(result.code, 1);
  assert.equal(result.registry.time, WAIT.total);
  assert.equal(result.registry.count(VERSION_URL), ROUNDS);
  // What the first rounds found (not listed) is not what is reported.
  assert.equal(result.err.length, 3);
  assert.ok(result.err[0].startsWith("✗ @rqml/core@0.10.2 was not published under"));
  assert.ok(result.err[1].startsWith("✗ @rqml/core@0.10.2 was built by the workflow"));
  assert.ok(result.err[1].includes("ci.yml"));
  assert.ok(result.err[2].startsWith("The registry was asked for 600 seconds."));
});

test("every published version right: the check passes in the first round and says so for each", async () => {
  const result = await check({ json: BOTH, routes: { ...CORE_RIGHT, ...CLI_RIGHT } });
  assert.equal(result.code, 0);
  assert.deepEqual(result.err, []);
  assert.equal(result.out.length, 2);
  assert.ok(
    result.out[0].startsWith("✓ @rqml/core@0.10.2: published under a run's identity"),
  );
  assert.ok(result.out[1].startsWith("✓ @rqml/cli@0.12.2: "));
  assert.equal(result.registry.time, 0);
  assert.equal(result.registry.asked.length, 4);
});

test("one version wrong among several fails the check; the others are reported at once and not asked about again", async () => {
  const result = await check({
    json: BOTH,
    routes: {
      [VERSION_URL]: () => ok(BY_TOKEN),
      [ATTESTATIONS_URL]: () => ok(attestations()),
      ...CLI_RIGHT,
    },
  });
  assert.equal(result.code, 1);
  assert.deepEqual(
    result.outAt.map((o) => [o.line.split(":")[0], o.time]),
    [["✓ @rqml/cli@0.12.2", 0]],
  );
  assert.equal(result.registry.count(CLI_URL), 1);
  assert.equal(result.registry.count(CLI_ATTESTATIONS), 1);
  assert.equal(result.registry.count(VERSION_URL), ROUNDS);
  assert.equal(result.err.length, 2);
  assert.ok(
    result.err[0].startsWith(
      "✗ @rqml/core@0.10.2 was not published under a run's identity",
    ),
  );
  assert.ok(result.err[1].includes("stays published"));
});

test("a version never listed fails the check and does not keep the versions after it waiting", async () => {
  const result = await check({
    json: BOTH,
    routes: { [VERSION_URL]: () => notFound, ...CLI_RIGHT },
  });
  assert.equal(result.code, 1);
  assert.ok(
    result.err[0].startsWith("✗ @rqml/core@0.10.2 is not listed by the registry"),
  );
  assert.deepEqual(
    result.outAt.map((o) => [o.line.split(":")[0], o.time]),
    [["✓ @rqml/cli@0.12.2", 0]],
  );
  assert.equal(result.registry.count(CLI_URL), 1);
});

test("no version named is a failure, not a pass, and the registry is not asked", async () => {
  for (const json of ["[]", "", undefined]) {
    const result = await check({ json });
    assert.equal(result.code, 1);
    assert.deepEqual(result.out, []);
    assert.equal(result.err.length, 1);
    assert.ok(result.err[0].startsWith("✗ no published version was named."));
    assert.deepEqual(result.registry.asked, []);
  }
  const unreadable = await check({ json: '{"published":true}' });
  assert.equal(unreadable.code, 1);
  assert.ok(unreadable.err[0].includes("is not a list"));
  const words = await check({ json: undefined, words: ["@rqml/core@latest"] });
  assert.equal(words.code, 1);
  assert.ok(words.err[0].includes("not a package name and version"));
});

test("run as a program it exits with a failure when no version is named, also when reached through a link", (t) => {
  const scripts = fileURLToPath(new URL(".", import.meta.url));
  const links = mkdtempSync(join(tmpdir(), "provenance-link-"));
  symlinkSync(scripts, join(links, "scripts"));
  t.after(() => rmSync(links, { recursive: true, force: true }));

  // None of these asks the registry anything.
  for (const through of [scripts, join(links, "scripts")]) {
    const script = join(through, "check-published-provenance.mjs");
    for (const [args, json] of [
      [[], "[]"],
      [[], undefined],
      [["@rqml/core@latest"], undefined],
    ]) {
      const env = { PATH: process.env.PATH };
      if (json !== undefined) env.PUBLISHED_PACKAGES = json;
      const result = spawnSync(process.execPath, [script, ...args], {
        encoding: "utf8",
        env,
      });
      assert.equal(result.status, 1, `${through} ${JSON.stringify(args)} ${json}`);
      assert.match(result.stderr, /^✗ /);
      assert.equal(result.stdout, "");
    }
  }
});
