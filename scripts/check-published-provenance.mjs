/**
 * What the registry recorded about a release — CRIT-RELEASE-PROVENANCE of
 * REQ-RELEASE-NO-STORED-CREDENTIAL (ADR-0022, ADR-0023, ADR-0024).
 *
 * For each version a release published, this asks the registry two things:
 *
 *   1. Who published it. The registry's entry for a version published under a
 *      run's identity names a trusted publisher (`_npmUser.trustedPublisher`);
 *      one published with a token names none. A provenance statement alone
 *      does not show this: a publish with a token can carry one too.
 *   2. Where it was built. The version's provenance statement names the
 *      repository and the workflow file, and they are compared with this
 *      repository and its release workflow.
 *
 * The release job runs it last, with the versions it published in
 * PUBLISHED_PACKAGES. By then they ARE published: a failure here does not take
 * them back, it says what the registry's record lacks. It can also be run by
 * hand: `node scripts/check-published-provenance.mjs @rqml/core@0.10.2 …`.
 *
 * The registry lists a new version some minutes after the publish (two to five
 * were seen), and it can serve a version's attestations later than it lists the
 * version (more than a minute later was seen). How long either takes cannot be
 * known here. So the registry is asked about all the versions in rounds, until
 * the record of each one is right or ten minutes are up. Only what is still
 * wrong then is a failure.
 *
 * It does not verify the statement's signature. The registry does when it
 * accepts the publish, and `npm audit signatures` does for anyone who installs.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RELEASE_WORKFLOW, REPOSITORY } from "./check-release-publishing.mjs";

const REGISTRY = "https://registry.npmjs.org";
const PROVENANCE = "https://slsa.dev/provenance/v1";
const NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** How long the registry is asked about the versions, and how long it is left alone between two rounds. */
export const WAIT = { total: 10 * 60 * 1000, interval: 15 * 1000 };
const REQUEST_TIMEOUT = 20 * 1000;

/** Read the versions to check, from the release action's JSON or from `name@version` words. */
export function parsePublished(json, words) {
  const list =
    json !== undefined && json.trim() !== ""
      ? JSON.parse(json)
      : words.map((w) => {
          const at = w.lastIndexOf("@");
          return { name: w.slice(0, at), version: w.slice(at + 1) };
        });
  if (!Array.isArray(list))
    throw new Error("the list of published packages is not a list");
  for (const p of list) {
    if (
      typeof p?.name !== "string" ||
      typeof p?.version !== "string" ||
      !NAME.test(p.name) ||
      !VERSION.test(p.version)
    ) {
      throw new Error(`not a package name and version: ${JSON.stringify(p)}`);
    }
  }
  return list.map(({ name, version }) => ({ name, version }));
}

/**
 * What is wrong with the registry's record of one version. `manifest` is the
 * registry's entry for the version, `attestations` the document its
 * `dist.attestations.url` gives (or undefined when there is none).
 */
export function provenanceFindings({ name, version }, manifest, attestations, expected) {
  const findings = [];
  const publisher = manifest?._npmUser?.trustedPublisher;
  if (publisher?.id !== "github") {
    findings.push(
      `was not published under a run's identity by the registry's record: its entry names ${
        publisher === undefined
          ? "no trusted publisher"
          : `the trusted publisher ${JSON.stringify(publisher)}`
      }.`,
    );
  }

  if (!manifest?.dist?.attestations?.url) {
    findings.push("carries no attestations: it was not published with provenance.");
    return findings;
  }
  const entry = (attestations?.attestations ?? []).find(
    (a) => a?.predicateType === PROVENANCE,
  );
  if (!entry) {
    findings.push("carries attestations, but no provenance statement among them.");
    return findings;
  }

  let statement;
  try {
    statement = JSON.parse(
      Buffer.from(entry.bundle.dsseEnvelope.payload, "base64").toString("utf8"),
    );
  } catch {
    findings.push("carries a provenance statement that could not be read.");
    return findings;
  }

  const subject = `pkg:npm/${name.replace("@", "%40")}@${version}`;
  const subjects = (statement?.subject ?? []).map((s) => s?.name);
  if (!subjects.includes(subject)) {
    findings.push(
      `has a provenance statement about ${JSON.stringify(subjects)}, not about ${subject}.`,
    );
  }
  const workflow =
    statement?.predicate?.buildDefinition?.externalParameters?.workflow ?? {};
  const repository = `https://github.com/${expected.repository}`;
  if (workflow.repository !== repository) {
    findings.push(
      `was built from ${JSON.stringify(workflow.repository)} by its provenance statement; expected ${repository}.`,
    );
  }
  if (workflow.path !== expected.workflow) {
    findings.push(
      `was built by the workflow ${JSON.stringify(workflow.path)} by its provenance statement; expected ${expected.workflow}.`,
    );
  }
  return findings;
}

/** One document from the registry: `{ value }`, or `{ reason }` when it could not be had. */
async function ask(url, fetch) {
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (!response.ok) return { reason: `the registry answered ${response.status}` };
    return { value: await response.json() };
  } catch (error) {
    return { reason: error?.message ?? String(error) };
  }
}

/** What is wrong with a version the registry lists, by its entry and its attestations. */
async function listedFindings(pkg, manifest, expected, fetch) {
  const url = manifest?.dist?.attestations?.url;
  let attestations;
  if (typeof url === "string") {
    // The statement is asked for at the registry only, whatever the entry says.
    if (!url.startsWith(`${REGISTRY}/`)) {
      return [`names its attestations at ${url}, which is not the registry.`];
    }
    const answer = await ask(url, fetch);
    if (answer.value === undefined) {
      return [`names attestations that could not be fetched (${answer.reason}).`];
    }
    attestations = answer.value;
  }
  return provenanceFindings(pkg, manifest, attestations, expected);
}

/**
 * What is wrong with the registry's record of one version, as the registry
 * answers now. Asks once for the version's entry and, when the entry names
 * attestations, once for those.
 */
export async function recordFindings(pkg, expected, fetch) {
  const url = `${REGISTRY}/${pkg.name.replace("/", "%2f")}/${pkg.version}`;
  const answer = await ask(url, fetch);
  if (answer.value === undefined) {
    return [`is not listed by the registry (${answer.reason}).`];
  }
  return listedFindings(pkg, answer.value, expected, fetch);
}

/**
 * Check every published version and report through `print` and `printError`.
 * Returns the exit code: 0 only when at least one version was named and the
 * registry's record of every one is right.
 *
 * `clock` gives `fetch`, `now`, `sleep`, the `deadline` (a time as `now()`
 * gives it) and the `interval` between two rounds. In each round the registry
 * is asked about every version whose record was not right in the round
 * before. A version is reported as right in the round that finds it so. What
 * a version lacks is reported only when the time is up, as the last round
 * found it.
 */
export async function run({ json, words, expected, clock, print, printError }) {
  let published;
  try {
    published = parsePublished(json, words);
  } catch (error) {
    printError(`✗ ${error?.message ?? error}`);
    return 1;
  }
  if (published.length === 0) {
    // The release job runs this only when something was published.
    printError(
      "✗ no published version was named. In the release job that means the publishing step's outputs are not what this check reads; by hand, name each one as name@version.",
    );
    return 1;
  }

  const started = clock.now();
  const label = (pkg) => `${pkg.name}@${pkg.version}`;
  /** The versions whose record is not right yet, each with what the last round found. */
  const open = new Map(published.map((pkg) => [pkg, []]));
  for (;;) {
    for (const pkg of [...open.keys()]) {
      const findings = await recordFindings(pkg, expected, clock.fetch);
      if (findings.length > 0) {
        open.set(pkg, findings);
        continue;
      }
      open.delete(pkg);
      print(
        `✓ ${label(pkg)}: published under a run's identity, built from ${expected.repository} by ${expected.workflow}, by the registry's record`,
      );
    }
    if (open.size === 0) return 0;
    if (clock.now() + clock.interval > clock.deadline) break;
    await clock.sleep(clock.interval);
  }

  for (const [pkg, findings] of open) {
    for (const f of findings) printError(`✗ ${label(pkg)} ${f}`);
  }
  printError(
    `The registry was asked for ${Math.round((clock.now() - started) / 1000)} seconds. A version it lists stays published; this check does not take it back. What failed is the registry's record of who published it and where it was built.`,
  );
  return 1;
}

async function main() {
  process.exitCode = await run({
    json: process.env.PUBLISHED_PACKAGES,
    words: process.argv.slice(2),
    expected: { repository: REPOSITORY, workflow: RELEASE_WORKFLOW },
    clock: {
      fetch,
      now: () => Date.now(),
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
      deadline: Date.now() + WAIT.total,
      interval: WAIT.interval,
    },
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
  });
}

/** Whether this file is the program being run, also when reached through a link. */
function isProgram() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isProgram()) {
  main().catch((error) => {
    console.error(`✗ ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
