import { writeFileSync } from "node:fs";
import { MIGRATE_TARGET, migrateDocument } from "@rqml/core";
import { printDiagnostics } from "../report.js";
import {
  type CommandArguments,
  EXIT,
  argumentsFor,
  flagOn,
  readSpec,
} from "../runtime.js";

/**
 * What `rqml migrate` takes (ADR-0033, point 9). Anything else is refused by
 * the reader rather than passed over (REQ-CLI-SAFE-INVOCATION,
 * REQ-CLI-ARGUMENTS-PLACED): migrate rewrites the user's source of truth and
 * needs no argument, so an argument it cannot place must never fall through to
 * a write. `--dry-run` takes no value, so a path after it is still the file
 * named: it used to become the value of the option, which switched the dry run
 * off and rewrote the spec of the working directory.
 */
export const MIGRATE_ARGUMENTS: CommandArguments = {
  command: "migrate",
  usage:
    "usage: rqml migrate [path] [--dry-run] [--json] [--spec <path>] [--base-dir <dir>]",
  values: ["spec", "base-dir"],
  switches: ["json", "dry-run"],
  plain: ["[path]"],
};

/**
 * `rqml migrate` — rewrite a 2.0.1/2.1.0 spec to the current schema version
 * (REQ-LOOP-MIGRATE, RFC-0003): root version/namespace updated, every trace
 * edge re-emitted in canonical compact form, everything else byte-identical.
 * The drift baseline is deliberately NOT touched: baselines hash linked
 * ARTIFACT content keyed by edge id, and migration changes neither, so the
 * recorded state carries over exactly — including any pre-existing drift,
 * which must stay visible rather than be silently blessed. The file is only
 * written when the migrated document validates against the target schema.
 */
export async function runMigrate(rest: string[]): Promise<number> {
  const args = argumentsFor(rest, MIGRATE_ARGUMENTS);
  const dryRun = flagOn(args, "dry-run");

  // The plain argument is the spec file, as the usage shows it
  // (REQ-CLI-SPEC-NAMED). It used to be thrown away before the spec was looked
  // for, so `rqml migrate other.rqml` rewrote the spec of the working
  // directory and left the file named as it was.
  const { path, xml } = readSpec(args);
  const result = migrateDocument(xml);
  if (!result.ok) {
    process.stderr.write(`✗ migrate failed: ${result.error}\n`);
    return EXIT.VALIDATION;
  }
  if (!result.changed) {
    if (args.json) {
      const report = { spec: path, changed: false, version: MIGRATE_TARGET };
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(`✓ ${path} is already ${MIGRATE_TARGET}\n`);
    }
    return EXIT.OK;
  }

  const { validate } = await import("@rqml/core/validate");
  const validation = validate(result.xml);
  if (!validation.valid) {
    printDiagnostics(validation.diagnostics);
    process.stderr.write(
      `✗ migrated document does not validate against ${MIGRATE_TARGET}; nothing written\n`,
    );
    return EXIT.VALIDATION;
  }

  if (dryRun) {
    if (args.json) {
      const report = {
        spec: path,
        dryRun: true,
        from: result.fromVersion,
        to: result.toVersion,
        edgesRewritten: result.edgesRewritten,
        bytesBefore: Buffer.byteLength(xml),
        bytesAfter: Buffer.byteLength(result.xml),
      };
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(
        `✓ would migrate ${path}: ${result.fromVersion} → ${result.toVersion}, ` +
          `${result.edgesRewritten} edges, ${Buffer.byteLength(xml)} → ${Buffer.byteLength(result.xml)} bytes (dry run)\n`,
      );
    }
    return EXIT.OK;
  }

  writeFileSync(path, result.xml);

  if (args.json) {
    const report = {
      spec: path,
      from: result.fromVersion,
      to: result.toVersion,
      edgesRewritten: result.edgesRewritten,
      bytesBefore: Buffer.byteLength(xml),
      bytesAfter: Buffer.byteLength(result.xml),
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      `✓ migrated ${path}: ${result.fromVersion} → ${result.toVersion}, ` +
        `${result.edgesRewritten} edges rewritten, ` +
        `${Buffer.byteLength(xml)} → ${Buffer.byteLength(result.xml)} bytes\n`,
    );
  }
  return EXIT.OK;
}
