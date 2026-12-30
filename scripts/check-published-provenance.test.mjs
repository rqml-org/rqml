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
  run,
  versionFindings,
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
      settle: WAIT.settle,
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

test("a version is waited for until the registry lists it", async () => {
  const r = registry({
    [VERSION_URL]: (n) => (n >= 9 ? ok(MANIFEST) : notFound),
    [ATTESTATIONS_URL]: () => ok(attestations()),
  });
  assert.deepEqual(await versionFindings(PKG, EXPECTED, r.clock), []);
  assert.equal(r.count(VERSION_URL), 9);
  assert.equal(r.count(ATTESTATIONS_URL), 1);
  assert.equal(r.time, 8 * WAIT.interval);
  // Every request can end by itself: none waits on the registry for ever.
  for (const init of r.options) {
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers.accept, "application/json");
  }
});

test("a request that fails is tried again", async () => {
  const r = registry({
    [VERSION_URL]: (n) => (n <= 2 ? new Error("network") : ok(MANIFEST)),
    [ATTESTATIONS_URL]: () => ok(attestations()),
  });
  assert.deepEqual(await versionFindings(PKG, EXPECTED, r.clock), []);
  assert.equal(r.count(VERSION_URL), 3);
});

test("a version the registry never lists is a failure, found at the deadline", async () => {
  const r = registry({ [VERSION_URL]: () => notFound });
  assert.deepEqual(await versionFindings(PKG, EXPECTED, r.clock), [
    "is not listed by the registry (the registry answered 404).",
  ]);
  assert.ok(r.time <= WAIT.total);
  assert.equal(r.count(VERSION_URL), 41);

  const down = registry({ [VERSION_URL]: () => new Error("network") });
  assert.deepEqual(await versionFindings(PKG, EXPECTED, down.clock), [
    "is not listed by the registry (network).",
  ]);
});

test("a record that is not complete when the version is first listed is asked for again", async () => {
  // The entry first without its attestations, then with them.
  const late = registry({
    [VERSION_URL]: (n) => ok(n >= 3 ? MANIFEST : { ...MANIFEST, dist: { tarball: "x" } }),
    [ATTESTATIONS_URL]: () => ok(attestations()),
  });
  assert.deepEqual(await versionFindings(PKG, EXPECTED, late.clock), []);
  assert.equal(late.count(VERSION_URL), 3);

  // The attestations document not there at the first request, or not yet whole.
  const missing = registry({
    [VERSION_URL]: () => ok(MANIFEST),
    [ATTESTATIONS_URL]: (n) =>
      n === 1 ? notFound : n === 2 ? ok({ attestations: [] }) : ok(attestations()),
  });
  assert.deepEqual(await versionFindings(PKG, EXPECTED, missing.clock), []);
  assert.equal(missing.count(ATTESTATIONS_URL), 3);
  assert.equal(missing.time, 2 * WAIT.interval);
});

test("a record that stays wrong is a failure a minute after the version was listed, not at the deadline", async () => {
  const r = registry({
    [VERSION_URL]: (n) => (n >= 3 ? ok(BY_TOKEN) : notFound),
    [ATTESTATIONS_URL]: () => ok(attestations({ path: ".github/workflows/ci.yml" })),
  });
  const findings = await versionFindings(PKG, EXPECTED, r.clock);
  assert.equal(findings.length, 2);
  assert.ok(findings[0].includes("no trusted publisher"));
  assert.ok(findings[1].includes("ci.yml"));
  // Listed at the third request; asked about for one more minute.
  assert.equal(r.time, 2 * WAIT.interval + WAIT.settle);

  const unfetched = registry({
    [VERSION_URL]: () => ok(MANIFEST),
    [ATTESTATIONS_URL]: () => notFound,
  });
  assert.deepEqual(await versionFindings(PKG, EXPECTED, unfetched.clock), [
    "names attestations that could not be fetched (the registry answered 404).",
  ]);
  assert.equal(unfetched.time, WAIT.settle);
});

test("the statement is asked for at the registry only, whatever the entry says", async () => {
  const elsewhere = "https://example.invalid/-/npm/v1/attestations/@rqml%2fcore@0.10.2";
  const r = registry({
    [VERSION_URL]: () => ok({ ...MANIFEST, dist: { attestations: { url: elsewhere } } }),
    [elsewhere]: () => ok(attestations()),
  });
  assert.deepEqual(await versionFindings(PKG, EXPECTED, r.clock), [
    `names its attestations at ${elsewhere}, which is not the registry.`,
  ]);
  assert.equal(r.count(elsewhere), 0);
  assert.ok(r.asked.every((url) => url === VERSION_URL));
});

/** Run the whole check against a registry of the test; returns the code and the lines. */
async function check({ json, words = [], routes }) {
  const out = [];
  const err = [];
  const r = registry(routes ?? {});
  const code = await run({
    json,
    words,
    expected: EXPECTED,
    clock: r.clock,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
  });
  return { code, out, err, registry: r };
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
const BOTH = JSON.stringify([PKG, CLI]);

test("every published version right: the check passes and says so for each", async () => {
  const result = await check({
    json: BOTH,
    routes: {
      [VERSION_URL]: () => ok(MANIFEST),
      [ATTESTATIONS_URL]: () => ok(attestations()),
      [CLI_URL]: () => ok(CLI_MANIFEST),
      [CLI_ATTESTATIONS]: () =>
        ok(attestations({ subject: "pkg:npm/%40rqml/cli@0.12.2" })),
    },
  });
  assert.equal(result.code, 0);
  assert.deepEqual(result.err, []);
  assert.equal(result.out.length, 2);
  assert.ok(
    result.out[0].startsWith("✓ @rqml/core@0.10.2: published under a run's identity"),
  );
  assert.ok(result.out[1].startsWith("✓ @rqml/cli@0.12.2: "));
});

test("one version wrong among several fails the check, and the others are still checked", async () => {
  const result = await check({
    json: BOTH,
    routes: {
      [VERSION_URL]: () => ok(BY_TOKEN),
      [ATTESTATIONS_URL]: () => ok(attestations()),
      [CLI_URL]: () => ok(CLI_MANIFEST),
      [CLI_ATTESTATIONS]: () =>
        ok(attestations({ subject: "pkg:npm/%40rqml/cli@0.12.2" })),
    },
  });
  assert.equal(result.code, 1);
  assert.equal(result.out.length, 1);
  assert.ok(result.out[0].startsWith("✓ @rqml/cli@0.12.2: "));
  assert.equal(result.err.length, 2);
  assert.ok(
    result.err[0].startsWith(
      "✗ @rqml/core@0.10.2 was not published under a run's identity",
    ),
  );
  assert.ok(result.err[1].includes("stays published"));
});

test("a version never listed fails the check, and the versions after it get their one request", async () => {
  const result = await check({
    json: BOTH,
    routes: {
      [VERSION_URL]: () => notFound,
      [CLI_URL]: () => ok(CLI_MANIFEST),
      [CLI_ATTESTATIONS]: () =>
        ok(attestations({ subject: "pkg:npm/%40rqml/cli@0.12.2" })),
    },
  });
  assert.equal(result.code, 1);
  assert.ok(
    result.err[0].startsWith("✗ @rqml/core@0.10.2 is not listed by the registry"),
  );
  assert.ok(result.out[0].startsWith("✓ @rqml/cli@0.12.2: "));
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
