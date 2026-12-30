/**
 * The repository's half of trusted publishing — REQ-RELEASE-NO-STORED-CREDENTIAL
 * (ADR-0022, ADR-0023).
 *
 * The release publishes under the short-lived identity GitHub issues to the
 * run, and holds no npm token. Which workflow of which repository may publish
 * a package is set in that package's settings at the registry, where nothing
 * here can read it. What can be kept true here is this side of it:
 *
 *   1. The release workflow exists under the file name the registry's settings
 *      name, reads no secret but GitHub's own token, and sets no npm
 *      credential (CRIT-RELEASE-NO-NPM-SECRET).
 *   2. The job that publishes may ask for the run's identity token, runs on a
 *      runner GitHub hosts, and asks for a Node.js whose own npm can use it
 *      (CRIT-RELEASE-RUN-IDENTITY).
 *   3. That job checks its runner before it publishes and the registry's
 *      record after, so neither step can be dropped unnoticed
 *      (CRIT-RELEASE-NPM-FLOOR, CRIT-RELEASE-PROVENANCE).
 *   4. Every published package names this repository and its own directory;
 *      the registry refuses a publish whose manifest does not match the
 *      repository the run came from (CRIT-RELEASE-REPOSITORY-NAMED).
 *
 * The workflow is read as the document it is, not as text: a permission
 * counts where it applies to the publishing job, and a name counts wherever it
 * stands outside a comment. The rules are strict on purpose. They refuse some
 * workflows that would work, and say what to write instead.
 *
 * With `--runner` it checks the machine it runs on instead: the release job
 * calls it before publishing, so that an npm too old for trusted publishing
 * stops the job with both numbers rather than failing at the publish with an
 * error that names no reason (CRIT-RELEASE-NPM-FLOOR). That mode loads nothing
 * but Node.js itself.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository the registry's settings name, as owner/name. */
export const REPOSITORY = "rqml-org/rqml";
/** The workflow file the registry's settings name. Renaming it means making them again. */
export const RELEASE_WORKFLOW = ".github/workflows/release.yml";
/** What trusted publishing needs, by the registry's documentation. */
export const NODE_FLOOR = "22.14.0";
export const NPM_FLOOR = "11.5.1";
/**
 * The first Node.js release that brings an npm at NPM_FLOOR (nodejs.org's
 * release index). The job publishes with the npm its Node.js brings, so the
 * workflow has to ask for this or later: Node.js 22 never brings one.
 */
export const NODE_WITH_NPM_FLOOR = "24.5.0";

const REGISTRY_URL = "https://registry.npmjs.org";
const REPOSITORY_URL = `git+https://github.com/${REPOSITORY}.git`;
const DEFAULT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

/**
 * Compare two versions; returns <0, 0 or >0. Missing parts count as 0, and a
 * pre-release counts as older than the release of the same number.
 */
export function compareVersions(a, b) {
  const parts = (v) => v.split("-")[0].split(".").map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  }
  return Number(b.includes("-")) - Number(a.includes("-"));
}

/**
 * Whether a `node-version` value is certain to give a Node.js at or above
 * NODE_WITH_NPM_FLOOR. A bare major (24) or major.minor (24.5) means the
 * newest release of that line, which is how the setup action reads it.
 */
export function nodeVersionBringsNpm(value) {
  const m = /^(\d+)(?:\.(\d+|x))?(?:\.(\d+|x))?$/.exec(value);
  if (!m) return false;
  const [floorMajor, floorMinor, floorPatch] = NODE_WITH_NPM_FLOOR.split(".").map(Number);
  const major = Number(m[1]);
  if (major !== floorMajor) return major > floorMajor;
  if (m[2] === undefined || m[2] === "x") return true;
  const minor = Number(m[2]);
  if (minor !== floorMinor) return minor > floorMinor;
  if (m[3] === undefined || m[3] === "x") return true;
  return Number(m[3]) >= floorPatch;
}

/** Parse a workflow's text into the document the rules read. */
export async function readWorkflow(text) {
  const { default: yaml } = await import("js-yaml");
  return yaml.load(text);
}

const isMapping = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Every key and every scalar of a document, each with the key it stands under. */
function* entries(node, key) {
  if (Array.isArray(node)) {
    for (const item of node) yield* entries(item, key);
  } else if (isMapping(node)) {
    for (const [k, v] of Object.entries(node)) {
      yield { kind: "key", text: k };
      yield* entries(v, k);
    }
  } else if (typeof node === "string") {
    yield { kind: "value", text: node, key };
  }
}

/** The parts of a string that GitHub evaluates as an expression. */
function expressions(text, key) {
  const found = [...text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((m) => m[1]);
  // An `if` is an expression as a whole, with or without the braces.
  if (key === "if") found.push(text);
  return found;
}

/** What is wrong with the secrets and credentials a workflow names. */
function credentialFindings(doc) {
  const findings = new Set();
  // GitHub reads context names without regard to case.
  const secretUse =
    /\bsecrets\b(?:\s*\.\s*([A-Za-z_][\w-]*)|\s*\[\s*['"]([^'"]*)['"]\s*\])?/gi;
  const credential =
    /\b(?:NPM_TOKEN|NODE_AUTH_TOKEN)\b|_authToken|:_auth\b|:_password\b|tokenHelper|\.npmrc\b|npm_config_[^\s:='"]*(?:token|auth)/gi;

  for (const entry of entries(doc)) {
    if (entry.kind === "key") {
      if (entry.text.toLowerCase() === "secrets") {
        findings.add(
          "hands secrets on under a `secrets` key; the release reads no secret but GITHUB_TOKEN.",
        );
      }
      if (/^npm_config_/i.test(entry.text)) {
        findings.add(
          `configures npm through the variable ${entry.text}; the release leaves npm's configuration as the setup action writes it.`,
        );
      }
    } else {
      for (const expression of expressions(entry.text, entry.key)) {
        for (const m of expression.matchAll(secretUse)) {
          const name = m[1] ?? m[2];
          if (name === undefined) {
            findings.add(
              "uses the secrets context as a whole; the release reads no secret but GITHUB_TOKEN.",
            );
          } else if (name.toUpperCase() !== "GITHUB_TOKEN") {
            findings.add(
              `reads the secret ${name}; the release reads no secret but GITHUB_TOKEN.`,
            );
          }
        }
      }
    }
    for (const m of entry.text.matchAll(credential)) {
      findings.add(
        `names ${m[0]}, an npm credential or the file npm reads one from; the release publishes under the run's identity and holds none.`,
      );
    }
  }
  return [...findings];
}

const uses = (step, action) =>
  typeof step?.uses === "string" && step.uses.startsWith(`${action}@`);
const runs = (step, command) =>
  typeof step?.run === "string" && step.run.includes(command);

/** The events that start a workflow, whichever way `on` is written. */
function triggers(doc) {
  const on = doc.on;
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) return on.map(String);
  return isMapping(on) ? Object.keys(on) : [];
}

/** What is wrong with the job that publishes. */
function publishingJobFindings(doc) {
  const jobs = isMapping(doc?.jobs) ? Object.entries(doc.jobs) : [];
  const publishing = jobs.filter(
    ([, job]) =>
      Array.isArray(job?.steps) && job.steps.some((s) => uses(s, "changesets/action")),
  );
  if (publishing.length !== 1) {
    return [
      `has ${publishing.length} jobs with a changesets/action step; the rules below need exactly one job that publishes.`,
    ];
  }
  const [jobName, job] = publishing[0];
  const steps = job.steps;
  const at = steps.findIndex((s) => uses(s, "changesets/action"));
  const publish = steps[at];
  const findings = [];
  if (triggers(doc).includes("workflow_call")) {
    findings.push(
      "can be called by another workflow (`workflow_call`); the registry's settings name this file as the workflow that publishes, and a called workflow is not the one its run started in.",
    );
  }
  if (steps.filter((s) => uses(s, "changesets/action")).length !== 1) {
    findings.push(`has more than one changesets/action step in the job ${jobName}.`);
  }

  // A job's own permissions replace the workflow's, they do not add to them.
  const permissions = job.permissions !== undefined ? job.permissions : doc.permissions;
  if (!isMapping(permissions) || permissions["id-token"] !== "write") {
    findings.push(
      `does not grant \`id-token: write\` to the job ${jobName} (its permissions are ${JSON.stringify(permissions ?? null)}); without it the run cannot ask for its identity token and the publish is refused. Name the permission, also where everything is granted.`,
    );
  }

  if (
    typeof job["runs-on"] !== "string" ||
    !/^(ubuntu|macos|windows)-/.test(job["runs-on"])
  ) {
    findings.push(
      `runs the job ${jobName} on ${JSON.stringify(job["runs-on"] ?? null)}; trusted publishing works on runners GitHub hosts, named plainly (for example ubuntu-latest).`,
    );
  }

  const setup = steps.slice(0, at).filter((s) => uses(s, "actions/setup-node"));
  if (setup.length !== 1) {
    findings.push(
      `sets up Node.js ${setup.length} times before publishing; once, by actions/setup-node, is what can be checked here.`,
    );
  } else {
    const options = isMapping(setup[0].with) ? setup[0].with : {};
    if (options["node-version-file"] !== undefined) {
      findings.push(
        "takes its Node.js version from a file; state it as `node-version` so that it can be checked here.",
      );
    }
    // YAML reads an unquoted 24.10 as the number 24.1, and so does GitHub.
    const version = options["node-version"];
    if (version === undefined) {
      findings.push(
        `asks for no Node.js version; the job publishes with the npm that Node.js brings, and ${NODE_WITH_NPM_FLOOR} is the first that brings npm ${NPM_FLOOR}.`,
      );
    } else if (!nodeVersionBringsNpm(String(version))) {
      findings.push(
        `asks for Node.js ${version}; the job publishes with the npm that Node.js brings, and ${NODE_WITH_NPM_FLOOR} is the first that brings npm ${NPM_FLOOR}. State a plain version at or above it, such as 24.`,
      );
    }
    const registry = options["registry-url"];
    if (registry !== undefined && String(registry).replace(/\/$/, "") !== REGISTRY_URL) {
      findings.push(
        `points npm at ${registry}; the packages' settings are at ${REGISTRY_URL}.`,
      );
    }
  }

  if (!steps.slice(0, at).some((s) => runs(s, "check-release-publishing.mjs --runner"))) {
    findings.push(
      "does not run `node scripts/check-release-publishing.mjs --runner` before the publishing step; an npm too old would then fail at the publish with no reason named.",
    );
  }

  const id = publish.id;
  const after = steps
    .slice(at + 1)
    .filter((s) => runs(s, "check-published-provenance.mjs"));
  if (typeof id !== "string" || id === "") {
    findings.push(
      "gives the publishing step no `id`; the step that checks provenance reads its outputs by it.",
    );
  } else if (after.length !== 1) {
    findings.push(
      `runs \`node scripts/check-published-provenance.mjs\` ${after.length} times after the publishing step; once is what checks the registry's record of each release.`,
    );
  } else {
    const [check] = after;
    const condition = String(check.if ?? "");
    const versions = String(check.env?.PUBLISHED_PACKAGES ?? "");
    const published = new RegExp(
      `steps\\.${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.outputs\\.published\\s*==\\s*'true'`,
    );
    if (!published.test(condition)) {
      findings.push(
        `runs the provenance check without the condition \`steps.${id}.outputs.published == 'true'\`.`,
      );
    }
    // Some packages can be out although the publishing step failed.
    if (!/!\s*cancelled\(\)|always\(\)/.test(condition)) {
      findings.push(
        "skips the provenance check when the publishing step failed; with `!cancelled()` in its condition it also checks the versions that went out before the failure.",
      );
    }
    if (!versions.includes(`steps.${id}.outputs.publishedPackages`)) {
      findings.push(
        `does not hand \`steps.${id}.outputs.publishedPackages\` to the provenance check as PUBLISHED_PACKAGES.`,
      );
    }
  }
  return findings;
}

/** What is wrong with the release workflow, read as a document. Empty when nothing is. */
export function workflowFindings(doc) {
  if (!isMapping(doc)) return ["is not a workflow document."];
  return [...credentialFindings(doc), ...publishingJobFindings(doc)];
}

/**
 * What is wrong with one package's manifest. `directory` is where the package
 * lies, relative to the repository. A private package is never published.
 */
export function manifestFindings(manifest, directory) {
  if (manifest.private) return [];
  const expected = { type: "git", url: REPOSITORY_URL, directory };
  const found = manifest.repository;
  if (found === null || typeof found !== "object") {
    return [
      `has no \`repository\` entry; the registry refuses the publish. Expected ${JSON.stringify(expected)}.`,
    ];
  }
  const findings = [];
  for (const key of Object.keys(expected)) {
    if (found[key] !== expected[key]) {
      findings.push(
        `has repository.${key} ${JSON.stringify(found[key])}; expected ${JSON.stringify(expected[key])}.`,
      );
    }
  }
  return findings;
}

/** What is wrong with the machine a release would run on. */
export function runnerFindings({ node, npm }) {
  const findings = [];
  for (const [name, found, floor] of [
    ["Node.js", node, NODE_FLOOR],
    ["npm", npm, NPM_FLOOR],
  ]) {
    if (!/^\d+\.\d+\.\d+/.test(found ?? "")) {
      findings.push(`${name} version could not be read (got ${JSON.stringify(found)}).`);
    } else if (compareVersions(found, floor) < 0) {
      findings.push(
        `${name} is ${found}; trusted publishing needs ${floor} or later. Nothing was published.`,
      );
    }
  }
  return findings;
}

/** Everything wrong with the repository at `root`, and how many packages it publishes. */
export async function repositoryFindings(root = DEFAULT_ROOT) {
  const failures = [];
  const workflowPath = join(root, RELEASE_WORKFLOW);
  if (!existsSync(workflowPath)) {
    failures.push(
      `${RELEASE_WORKFLOW} is missing. Each package's setting at the registry names this file; after a rename the settings have to be deleted and made again.`,
    );
  } else {
    let doc;
    try {
      doc = await readWorkflow(readFileSync(workflowPath, "utf8"));
    } catch (error) {
      failures.push(`${RELEASE_WORKFLOW} could not be read as YAML: ${error.message}`);
    }
    if (doc !== undefined) {
      for (const f of workflowFindings(doc)) failures.push(`${RELEASE_WORKFLOW} ${f}`);
    }
  }

  let published = 0;
  const packages = join(root, "packages");
  for (const name of existsSync(packages) ? readdirSync(packages).sort() : []) {
    const directory = `packages/${name}`;
    const manifestPath = join(root, directory, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (!manifest.private) published++;
    for (const f of manifestFindings(manifest, directory)) {
      failures.push(`${directory}/package.json ${f}`);
    }
  }
  if (published === 0) failures.push("no published package was found under packages/.");
  return { failures, published };
}

function fail(failures) {
  for (const f of failures) console.error(`✗ ${f}`);
  process.exit(1);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--runner")) {
    const node = process.versions.node;
    let npm;
    try {
      npm = execFileSync("npm", ["--version"], { encoding: "utf8" }).trim();
    } catch {
      npm = undefined;
    }
    const failures = runnerFindings({ node, npm });
    if (failures.length > 0) fail(failures);
    console.log(
      `✓ Node.js ${node} and npm ${npm} can publish under the run's identity (needs ${NODE_FLOOR} and ${NPM_FLOOR})`,
    );
    return;
  }

  const rootAt = args.indexOf("--root");
  const root = rootAt === -1 ? DEFAULT_ROOT : resolve(args[rootAt + 1] ?? "");
  const { failures, published } = await repositoryFindings(root);
  if (failures.length > 0) fail(failures);
  console.log(
    `✓ ${RELEASE_WORKFLOW} holds no npm credential and its publishing job may ask for the run's identity; ${published} published packages name ${REPOSITORY}`,
  );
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
  main().catch((error) => fail([error?.message ?? String(error)]));
}
