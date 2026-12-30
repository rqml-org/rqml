/**
 * REQ-RELEASE-NO-STORED-CREDENTIAL — the rules that keep the repository's half
 * of trusted publishing true.
 *
 * The release cannot be rehearsed: whether the registry accepts the run's
 * identity shows only when a real version is published. So what these rules
 * refuse matters more than what they allow. Each refusal below is a change that
 * would otherwise be found out at a release.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  NODE_FLOOR,
  NODE_WITH_NPM_FLOOR,
  NPM_FLOOR,
  RELEASE_WORKFLOW,
  compareVersions,
  manifestFindings,
  nodeVersionBringsNpm,
  readWorkflow,
  repositoryFindings,
  runnerFindings,
  workflowFindings,
} from "./check-release-publishing.mjs";

const root = new URL("..", import.meta.url);
const realWorkflow = readFileSync(new URL(RELEASE_WORKFLOW, root), "utf8");
const scripts = fileURLToPath(new URL(".", import.meta.url));

/** A workflow that passes, small enough to change one thing at a time. */
const GOOD = `name: Release
on:
  push:
    branches: [main]
permissions:
  contents: write
  pull-requests: write
  id-token: write
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          registry-url: https://registry.npmjs.org
      - name: The runner can publish
        run: node scripts/check-release-publishing.mjs --runner
      - uses: changesets/action@v1
        id: changesets
        with:
          publish: pnpm release
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
      - name: Provenance
        if: \${{ !cancelled() && steps.changesets.outputs.published == 'true' }}
        env:
          PUBLISHED_PACKAGES: \${{ steps.changesets.outputs.publishedPackages }}
        run: node scripts/check-published-provenance.mjs
`;

const TOKEN_LINE = "          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n";
const RUNNER_STEP =
  "      - name: The runner can publish\n        run: node scripts/check-release-publishing.mjs --runner\n";
const PROVENANCE_STEP = GOOD.slice(GOOD.indexOf("      - name: Provenance\n"));
const PERMISSIONS =
  "permissions:\n  contents: write\n  pull-requests: write\n  id-token: write\n";

/** What the rules find in a workflow given as text. */
const findings = async (text) => workflowFindings(await readWorkflow(text));
/** The passing workflow with one text replaced by another; the text must be there. */
function changed(from, to) {
  assert.ok(GOOD.includes(from), `the passing workflow has no ${JSON.stringify(from)}`);
  return GOOD.replace(from, to);
}
/** The passing workflow with one more entry in the publishing step's environment. */
const withEnv = (line) => changed(TOKEN_LINE, `${TOKEN_LINE}          ${line}\n`);
/** The passing workflow with one more step at the end of the publishing job. */
const withStep = (step) => `${GOOD}${step}\n`;

/** Assert that exactly one finding contains each of the given texts, and that there are no others. */
async function refusedFor(text, ...reasons) {
  const found = await findings(text);
  for (const reason of reasons) {
    assert.ok(
      found.some((f) => f.includes(reason)),
      `no finding with ${JSON.stringify(reason)} among ${JSON.stringify(found)}`,
    );
  }
  assert.equal(found.length, reasons.length, JSON.stringify(found));
}

test("the release workflow in the repository passes (CRIT-RELEASE-NO-NPM-SECRET, CRIT-RELEASE-RUN-IDENTITY)", async () => {
  assert.deepEqual(await findings(realWorkflow), []);
});

test("a workflow with the permission, a new Node.js, both checks and GitHub's own token passes", async () => {
  assert.deepEqual(await findings(GOOD), []);
});

test("a token put back into the workflow is refused (CRIT-RELEASE-NO-NPM-SECRET)", async () => {
  await refusedFor(
    withEnv("NPM_TOKEN: ${{ secrets.NPM_TOKEN }}"),
    "names NPM_TOKEN",
    "reads the secret NPM_TOKEN",
  );
  await refusedFor(
    withEnv("NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}"),
    "names NODE_AUTH_TOKEN",
    "names NPM_TOKEN",
    "reads the secret NPM_TOKEN",
  );
  await refusedFor(withEnv("NODE_AUTH_TOKEN: ''"), "names NODE_AUTH_TOKEN");
  await refusedFor(withEnv("node_auth_token: abc"), "names node_auth_token");
});

test("an npm credential under any of npm's own names is refused (CRIT-RELEASE-NO-NPM-SECRET)", async () => {
  await refusedFor(
    withEnv('"npm_config_//registry.npmjs.org/:_authToken": abc'),
    "names _authToken",
    "configures npm through the variable npm_config_//registry.npmjs.org/:_authToken",
  );
  await refusedFor(withEnv('X: "//registry.npmjs.org/:_auth=abc"'), "names :_auth,");
  await refusedFor(
    withEnv('X: "//registry.npmjs.org/:_password=abc"'),
    "names :_password,",
  );
  await refusedFor(
    withEnv("NPM_CONFIG__AUTH: abc"),
    "names NPM_CONFIG__AUTH",
    "configures npm through the variable NPM_CONFIG__AUTH",
  );
  // Pointing npm at another configuration file, or switching provenance off.
  await refusedFor(
    withEnv("NPM_CONFIG_USERCONFIG: ./ci-config"),
    "configures npm through the variable NPM_CONFIG_USERCONFIG",
  );
  await refusedFor(
    withEnv("NPM_CONFIG_PROVENANCE: false"),
    "configures npm through the variable NPM_CONFIG_PROVENANCE",
  );
});

test("a credential written by a step is refused", async () => {
  await refusedFor(
    withStep(`      - run: echo "//registry.npmjs.org/:_authToken=$T" >> ~/.npmrc`),
    "names _authToken",
    "names .npmrc",
  );
  await refusedFor(withStep("      - run: cp ci-config ~/.npmrc"), "names .npmrc");
  await refusedFor(
    withStep("      - run: pnpm config set //registry.npmjs.org/:tokenHelper ./helper"),
    "names tokenHelper",
  );
  // A quoted # and an escaped quote hide nothing: the workflow is read as YAML.
  await refusedFor(
    withStep(
      `      - run: "echo \\" # \\"; echo //registry.npmjs.org/:_authToken=x >> $HOME/npm-config"`,
    ),
    "names _authToken",
  );
});

test("any secret other than GitHub's own token is refused (CRIT-RELEASE-NO-NPM-SECRET)", async () => {
  await refusedFor(
    withEnv("OTHER: ${{ secrets.DEPLOY_KEY }}"),
    "reads the secret DEPLOY_KEY",
  );
  // GitHub reads context names without regard to case, and in two forms.
  for (const use of [
    "${{ SECRETS.PUBLISH_KEY }}",
    "${{ Secrets['PUBLISH_KEY'] }}",
    '${{ secrets["PUBLISH_KEY"] }}',
    "${{ secrets . PUBLISH_KEY }}",
    "${{ format('{0}', secrets.PUBLISH_KEY) }}",
  ]) {
    await refusedFor(withEnv(`OTHER: ${use}`), "reads the secret PUBLISH_KEY");
  }
  // Handing over every secret at once reads the npm token too, if there is one.
  for (const use of ["${{ toJSON(secrets) }}", "${{ secrets[format('{0}', 'X')] }}"]) {
    await refusedFor(withEnv(`ALL: ${use}`), "as a whole");
  }
  await refusedFor(
    changed(
      "    runs-on: ubuntu-latest\n",
      "    runs-on: ubuntu-latest\n    secrets: inherit\n",
    ),
    "under a `secrets` key",
  );
  // A condition is an expression without the braces.
  await refusedFor(
    changed(
      "      - uses: actions/checkout@v4\n",
      "      - uses: actions/checkout@v4\n        if: secrets.PUBLISH_KEY != ''\n",
    ),
    "reads the secret PUBLISH_KEY",
  );
});

test("GitHub's own token is allowed in either case, and the word secrets outside an expression is no finding", async () => {
  assert.deepEqual(await findings(withEnv("AGAIN: ${{ secrets.github_token }}")), []);
  assert.deepEqual(
    await findings(
      withStep(
        "      - name: Say that no secrets are read\n        run: echo no secrets.X",
      ),
    ),
    [],
  );
});

test("a token named only in a comment is not a finding", async () => {
  const commented = changed(
    "        env:\n          GITHUB_TOKEN",
    "        # NPM_TOKEN is gone, and so is secrets.NPM_TOKEN. No .npmrc is written.\n        env:\n          GITHUB_TOKEN",
  );
  assert.deepEqual(await findings(commented), []);
});

test("a publishing job that may not ask for the run's identity is refused (CRIT-RELEASE-RUN-IDENTITY)", async () => {
  const refused = [
    changed("  id-token: write\n", ""),
    changed("id-token: write", "id-token: read"),
    changed("id-token: write", "# id-token: write"),
    changed(PERMISSIONS, ""),
    // Everything granted at once: allowed by GitHub, refused here on purpose.
    changed(PERMISSIONS, "permissions: write-all\n"),
    // A job's own permissions replace the workflow's.
    changed(
      "    runs-on: ubuntu-latest\n",
      "    runs-on: ubuntu-latest\n    permissions:\n      contents: write\n      pull-requests: write\n",
    ),
    changed(
      "    runs-on: ubuntu-latest\n",
      "    runs-on: ubuntu-latest\n    permissions: {}\n",
    ),
    // The permission on another job only.
    `${changed("  id-token: write\n", "")}  other:\n    runs-on: ubuntu-latest\n    permissions:\n      id-token: write\n    steps:\n      - run: echo hello\n`,
    // The words somewhere else than among the permissions.
    withEnv("NOTE: 'id-token: write'").replace("  id-token: write\n", ""),
    `${changed("  id-token: write\n", "")}      - run: |\n          echo "id-token: write"\n`,
  ];
  for (const text of refused) {
    await refusedFor(text, "does not grant `id-token: write` to the job release");
  }
});

test("the permission counts wherever it applies to the publishing job", async () => {
  const allowed = [
    changed(
      PERMISSIONS,
      "permissions: { contents: write, pull-requests: write, id-token: write }\n",
    ),
    changed("id-token: write", "id-token: 'write'"),
    // Granted to the job itself, with none at the top.
    changed(PERMISSIONS, "").replace(
      "    runs-on: ubuntu-latest\n",
      "    runs-on: ubuntu-latest\n    permissions:\n      contents: write\n      pull-requests: write\n      id-token: write\n",
    ),
  ];
  for (const text of allowed) assert.deepEqual(await findings(text), [], text);
});

test("a Node.js whose own npm cannot publish under the run's identity is refused (CRIT-RELEASE-RUN-IDENTITY)", async () => {
  for (const old of [
    "20",
    "20.x",
    "22",
    "22.x",
    "22.14.0",
    "24.0.0",
    "24.4",
    "24.4.1",
    // YAML reads an unquoted 24.10 as the number 24.1.
    "24.10",
    "lts/*",
    "latest",
    "v24",
    "'>=24'",
    "'20'",
  ]) {
    await refusedFor(
      changed("node-version: 24", `node-version: ${old}`),
      `${NODE_WITH_NPM_FLOOR} is the first that brings npm ${NPM_FLOOR}`,
    );
  }
  for (const enough of [
    "24",
    "'24'",
    '"24.x"',
    "24.5",
    "24.5.0",
    "24.16.0",
    "'24.10'",
    "26",
  ]) {
    assert.deepEqual(
      await findings(changed("node-version: 24", `node-version: ${enough}`)),
      [],
      `refused: ${enough}`,
    );
  }
  await refusedFor(
    changed("          node-version: 24\n", ""),
    "asks for no Node.js version",
  );
  await refusedFor(
    changed("node-version: 24", "node-version-file: .nvmrc"),
    "from a file",
    "asks for no Node.js version",
  );
});

test("node-version values are read as the setup action reads them", () => {
  for (const enough of [
    "24",
    "24.x",
    "24.5",
    "24.5.x",
    "24.5.0",
    "24.24.0",
    "25",
    "26.1.0",
  ]) {
    assert.equal(nodeVersionBringsNpm(enough), true, enough);
  }
  for (const old of [
    "24.4",
    "24.4.9",
    "24.0.0",
    "23",
    "22.14.0",
    "",
    ">=24",
    "v24",
    "24.x.1.2",
  ]) {
    assert.equal(nodeVersionBringsNpm(old), false, old);
  }
});

test("Node.js is set up once, by the setup action, before the publishing step", async () => {
  const setup =
    "      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n          registry-url: https://registry.npmjs.org\n";
  await refusedFor(changed(setup, ""), "sets up Node.js 0 times");
  await refusedFor(
    changed(setup, `${setup}${setup.replace("node-version: 24", "node-version: 20")}`),
    "sets up Node.js 2 times",
  );
  // Set up only after the publish: the publish ran on whatever the runner had.
  await refusedFor(`${changed(setup, "")}${setup}`, "sets up Node.js 0 times");
});

test("npm is pointed at the public registry or at none", async () => {
  await refusedFor(
    changed(
      "registry-url: https://registry.npmjs.org",
      "registry-url: https://npm.pkg.github.com",
    ),
    "points npm at https://npm.pkg.github.com",
  );
  assert.deepEqual(
    await findings(
      changed(
        "registry-url: https://registry.npmjs.org",
        "registry-url: https://registry.npmjs.org/",
      ),
    ),
    [],
  );
  assert.deepEqual(
    await findings(changed("          registry-url: https://registry.npmjs.org\n", "")),
    [],
  );
});

test("the publishing job runs on a runner GitHub hosts", async () => {
  for (const runner of ["self-hosted", "[self-hosted, linux]", "${{ matrix.os }}"]) {
    await refusedFor(
      changed("runs-on: ubuntu-latest", `runs-on: ${runner}`),
      "trusted publishing works on runners GitHub hosts",
    );
  }
  assert.deepEqual(
    await findings(changed("runs-on: ubuntu-latest", "runs-on: ubuntu-24.04")),
    [],
  );
});

test("the runner is checked before the publishing step (CRIT-RELEASE-NPM-FLOOR)", async () => {
  const reason =
    "does not run `node scripts/check-release-publishing.mjs --runner` before";
  await refusedFor(changed(RUNNER_STEP, ""), reason);
  // After the publish it stops nothing.
  await refusedFor(`${changed(RUNNER_STEP, "")}${RUNNER_STEP}`, reason);
  // The rules of the repository are another check than the runner's.
  await refusedFor(changed(" --runner\n", "\n"), reason);
});

test("the registry's record is checked after the publishing step (CRIT-RELEASE-PROVENANCE)", async () => {
  await refusedFor(
    changed(PROVENANCE_STEP, ""),
    "runs `node scripts/check-published-provenance.mjs` 0 times after",
  );
  // Before the publish there is nothing to check.
  await refusedFor(
    changed(PROVENANCE_STEP, "").replace(
      "      - uses: changesets/action@v1\n",
      `${PROVENANCE_STEP}      - uses: changesets/action@v1\n`,
    ),
    "runs `node scripts/check-published-provenance.mjs` 0 times after",
  );
  await refusedFor(
    changed("        id: changesets\n", ""),
    "gives the publishing step no `id`",
  );
  // Skipped when the publishing step failed, although some versions can be out.
  await refusedFor(
    changed(
      "if: ${{ !cancelled() && steps.changesets.outputs.published == 'true' }}",
      "if: steps.changesets.outputs.published == 'true'",
    ),
    "skips the provenance check when the publishing step failed",
  );
  await refusedFor(
    changed("!cancelled() && steps.changesets.outputs.published == 'true'", "always()"),
    "without the condition `steps.changesets.outputs.published == 'true'`",
  );
  // The list of versions is not the answer to whether anything was published.
  await refusedFor(
    changed(
      "steps.changesets.outputs.published == 'true'",
      "steps.changesets.outputs.publishedPackages != '[]'",
    ),
    "without the condition `steps.changesets.outputs.published == 'true'`",
  );
  // Outputs read from a step of another name are empty.
  await refusedFor(
    changed("        id: changesets\n", "        id: publish\n"),
    "without the condition `steps.publish.outputs.published == 'true'`",
    "does not hand `steps.publish.outputs.publishedPackages`",
  );
  await refusedFor(
    changed(
      "PUBLISHED_PACKAGES: ${{ steps.changesets.outputs.publishedPackages }}",
      "OTHER: ${{ steps.changesets.outputs.publishedPackages }}",
    ),
    "does not hand `steps.changesets.outputs.publishedPackages`",
  );
  await refusedFor(
    `${GOOD}${PROVENANCE_STEP}`,
    "runs `node scripts/check-published-provenance.mjs` 2 times after",
  );
});

test("exactly one job publishes, and the workflow is not one that others call", async () => {
  await refusedFor(
    changed("      - uses: changesets/action@v1\n", "      - uses: someone/else@v1\n"),
    "has 0 jobs with a changesets/action step",
  );
  const second = GOOD.slice(GOOD.indexOf("  release:\n")).replace(
    "  release:",
    "  again:",
  );
  await refusedFor(`${GOOD}${second}`, "has 2 jobs with a changesets/action step");
  await refusedFor(
    withStep("      - uses: changesets/action@v1"),
    "has more than one changesets/action step in the job release",
  );
  for (const on of [
    "on: workflow_call\n",
    "on: [push, workflow_call]\n",
    "on:\n  push:\n    branches: [main]\n  workflow_call:\n",
  ]) {
    await refusedFor(
      changed("on:\n  push:\n    branches: [main]\n", on),
      "can be called by another workflow",
    );
  }
});

test("a job that does not publish is not held to the publishing job's rules", async () => {
  const other =
    "  notes:\n    runs-on: self-hosted\n    permissions: {}\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 20\n      - run: echo notes\n";
  assert.deepEqual(await findings(`${GOOD}${other}`), []);
  // Its secrets and credentials still count: the rule is about the workflow.
  await refusedFor(
    `${GOOD}${other}        env:\n          K: \${{ secrets.DEPLOY_KEY }}\n`,
    "reads the secret DEPLOY_KEY",
  );
});

test("what is not a workflow document is refused, not passed", () => {
  for (const doc of [undefined, null, "name: Release", 7, []]) {
    assert.deepEqual(workflowFindings(doc), ["is not a workflow document."]);
  }
  assert.deepEqual(workflowFindings({}), [
    "has 0 jobs with a changesets/action step; the rules below need exactly one job that publishes.",
  ]);
});

test("a published package names the repository and its directory (CRIT-RELEASE-REPOSITORY-NAMED)", () => {
  const repository = {
    type: "git",
    url: "git+https://github.com/rqml-org/rqml.git",
    directory: "packages/core",
  };
  assert.deepEqual(
    manifestFindings({ name: "@rqml/core", repository }, "packages/core"),
    [],
  );

  // No entry at all, or the short forms npm also accepts elsewhere.
  for (const missing of [undefined, null, "github:rqml-org/rqml", "rqml-org/rqml"]) {
    const found = manifestFindings({ name: "x", repository: missing }, "packages/core");
    assert.equal(found.length, 1);
    assert.ok(found[0].includes("no `repository` entry"));
  }
  // Another repository: a fork that kept the manifests, or a typing error.
  assert.ok(
    manifestFindings(
      { repository: { ...repository, url: "git+https://github.com/someone/rqml.git" } },
      "packages/core",
    ).some((f) => f.includes("repository.url")),
  );
  assert.ok(
    manifestFindings(
      { repository: { ...repository, url: "https://github.com/rqml-org/rqml" } },
      "packages/core",
    ).some((f) => f.includes("repository.url")),
  );
  // The directory of another package, or none.
  assert.ok(
    manifestFindings({ repository }, "packages/cli").some((f) =>
      f.includes("repository.directory"),
    ),
  );
  assert.ok(
    manifestFindings(
      { repository: { type: "git", url: repository.url } },
      "packages/core",
    ).some((f) => f.includes("repository.directory")),
  );
});

test("a private package is not asked for a repository", () => {
  assert.deepEqual(manifestFindings({ private: true }, "packages/internal"), []);
});

test("an npm or Node.js too old stops the release before it publishes (CRIT-RELEASE-NPM-FLOOR)", () => {
  assert.deepEqual(runnerFindings({ node: "24.16.0", npm: "11.13.0" }), []);
  assert.deepEqual(runnerFindings({ node: NODE_FLOOR, npm: NPM_FLOOR }), []);

  const oldNpm = runnerFindings({ node: "24.16.0", npm: "11.5.0" });
  assert.equal(oldNpm.length, 1);
  assert.ok(oldNpm[0].includes("npm is 11.5.0") && oldNpm[0].includes(NPM_FLOOR));
  assert.equal(runnerFindings({ node: "24.16.0", npm: "10.9.9" }).length, 1);
  // A pre-release of the floor is older than the floor.
  assert.equal(runnerFindings({ node: "24.16.0", npm: `${NPM_FLOOR}-pre.1` }).length, 1);

  const oldNode = runnerFindings({ node: "20.20.2", npm: "11.13.0" });
  assert.equal(oldNode.length, 1);
  assert.ok(oldNode[0].includes("Node.js is 20.20.2") && oldNode[0].includes(NODE_FLOOR));

  // A version that could not be read is a failure, never a pass.
  for (const unread of [undefined, "", "npm: command not found"]) {
    assert.ok(
      runnerFindings({ node: "24.16.0", npm: unread }).some((f) =>
        f.includes("could not be read"),
      ),
    );
  }
});

test("versions compare by number, not by text", () => {
  assert.ok(compareVersions("11.13.0", "11.5.1") > 0);
  assert.ok(compareVersions("11.5.0", "11.5.1") < 0);
  assert.equal(compareVersions("11.5.1", "11.5.1"), 0);
  assert.ok(compareVersions("12.0.0-pre.1", "11.99.99") > 0);
  assert.ok(compareVersions("11.5.1-pre.1", "11.5.1") < 0);
  assert.ok(compareVersions("11.5.1", "11.5.1-pre.1") > 0);
});

/** A repository in a temporary directory: the passing workflow and one package. `workflow: null` leaves the file out. */
function repository({ workflow = GOOD, manifests = { a: {} } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "release-rules-"));
  if (workflow !== null) {
    mkdirSync(join(dir, ".github/workflows"), { recursive: true });
    writeFileSync(join(dir, RELEASE_WORKFLOW), workflow);
  }
  for (const [name, extra] of Object.entries(manifests)) {
    mkdirSync(join(dir, "packages", name), { recursive: true });
    const manifest = {
      name: `@x/${name}`,
      version: "1.0.0",
      repository: {
        type: "git",
        url: "git+https://github.com/rqml-org/rqml.git",
        directory: `packages/${name}`,
      },
      ...extra,
    };
    writeFileSync(join(dir, "packages", name, "package.json"), JSON.stringify(manifest));
  }
  return dir;
}

test("the repository is read as a whole: the workflow file by its name, and every manifest", async (t) => {
  const dirs = [];
  t.after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });
  const make = (options) => {
    const dir = repository(options);
    dirs.push(dir);
    return dir;
  };

  assert.deepEqual(await repositoryFindings(make()), { failures: [], published: 1 });
  assert.deepEqual(
    await repositoryFindings(make({ manifests: { a: {}, b: {}, c: { private: true } } })),
    { failures: [], published: 2 },
  );

  // Renamed or deleted: the registry's settings name the file.
  const missing = await repositoryFindings(make({ workflow: null }));
  assert.equal(missing.failures.length, 1);
  assert.ok(missing.failures[0].startsWith(`${RELEASE_WORKFLOW} is missing.`));

  const unreadable = await repositoryFindings(make({ workflow: "jobs: [unclosed" }));
  assert.equal(unreadable.failures.length, 1);
  assert.ok(unreadable.failures[0].includes("could not be read as YAML"));

  const credential = await repositoryFindings(
    make({ workflow: withEnv("NPM_TOKEN: abc") }),
  );
  assert.equal(credential.failures.length, 1);
  assert.ok(credential.failures[0].startsWith(`${RELEASE_WORKFLOW} names NPM_TOKEN,`));

  // One manifest of two without the entry.
  const unnamed = await repositoryFindings(
    make({ manifests: { a: {}, b: { repository: undefined } } }),
  );
  assert.equal(unnamed.failures.length, 1);
  assert.ok(
    unnamed.failures[0].startsWith("packages/b/package.json has no `repository`"),
  );

  // Nothing to publish is not a pass.
  const none = await repositoryFindings(make({ manifests: { a: { private: true } } }));
  assert.deepEqual(none.failures, ["no published package was found under packages/."]);
  assert.equal((await repositoryFindings(make({ manifests: {} }))).failures.length, 1);
});

test("the repository itself passes, with its four published packages", async () => {
  assert.deepEqual(await repositoryFindings(), { failures: [], published: 4 });
});

/** Run the script as a program; `through` is the directory it is reached by. */
function program(args, through = scripts) {
  return spawnSync(
    process.execPath,
    [join(through, "check-release-publishing.mjs"), ...args],
    { encoding: "utf8" },
  );
}

test("run as a program it exits with a failure when a rule is broken, also when reached through a link", (t) => {
  const good = repository();
  const bad = repository({ workflow: withEnv("NPM_TOKEN: abc") });
  const links = mkdtempSync(join(tmpdir(), "release-rules-link-"));
  symlinkSync(scripts, join(links, "scripts"));
  t.after(() => {
    for (const dir of [good, bad, links]) rmSync(dir, { recursive: true, force: true });
  });

  for (const through of [scripts, join(links, "scripts")]) {
    const passed = program(["--root", good], through);
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /^✓ .*1 published packages name rqml-org\/rqml\n$/);

    const failed = program(["--root", bad], through);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /^✗ .*names NPM_TOKEN/);
    assert.equal(failed.stdout, "");
  }
});

test("the runner check gives the verdict of the machine it runs on, also when reached through a link (CRIT-RELEASE-NPM-FLOOR)", (t) => {
  const links = mkdtempSync(join(tmpdir(), "release-rules-link-"));
  symlinkSync(scripts, join(links, "scripts"));
  t.after(() => rmSync(links, { recursive: true, force: true }));

  let npm;
  try {
    npm = execFileSync("npm", ["--version"], { encoding: "utf8" }).trim();
  } catch {
    npm = undefined;
  }
  const expected = runnerFindings({ node: process.versions.node, npm });
  for (const through of [scripts, join(links, "scripts")]) {
    const result = program(["--runner"], through);
    assert.equal(result.status, expected.length === 0 ? 0 : 1, result.stderr);
    if (expected.length === 0) {
      assert.match(result.stdout, /^✓ Node\.js .* can publish under the run's identity/);
    } else {
      assert.deepEqual(
        result.stderr.trim().split("\n"),
        expected.map((f) => `✗ ${f}`),
      );
    }
  }
});
