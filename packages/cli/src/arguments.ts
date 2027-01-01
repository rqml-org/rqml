import { APPROVE_ARGUMENTS, runApprove } from "./commands/approve.js";
import { CHECK_ARGUMENTS, runCheck } from "./commands/check.js";
import { GATE_ARGUMENTS, runGate } from "./commands/gate.js";
import { IMPACT_ARGUMENTS, runImpact } from "./commands/impact.js";
import { INIT_ARGUMENTS, runInit } from "./commands/init.js";
import { LINK_ARGUMENTS, isRefresh, refreshRequest, runLink } from "./commands/link.js";
import { LINT_ARGUMENTS, runLint } from "./commands/lint.js";
import { MATRIX_ARGUMENTS, runMatrix } from "./commands/matrix.js";
import { MIGRATE_ARGUMENTS, runMigrate } from "./commands/migrate.js";
import { OVERVIEW_ARGUMENTS, runOverview } from "./commands/overview.js";
import { SHOW_ARGUMENTS, runShow } from "./commands/show.js";
import { SKELETON_ARGUMENTS, runSkeleton } from "./commands/skeleton.js";
import { STATUS_ARGUMENTS, runStatus } from "./commands/status.js";
import { VALIDATE_ARGUMENTS, runValidate } from "./commands/validate.js";
import { type CommandArguments, parseArgs } from "./runtime.js";

/** A command of `rqml`: what runs it, and what it takes. */
export interface Command {
  run: (rest: string[]) => Promise<number>;
  takes: CommandArguments;
}

/**
 * The commands of `rqml`, by the name that is typed (ADR-0033, point 9). The
 * entry point runs a command from this table and from nowhere else, so a
 * command cannot be reached without a declaration of what it takes, and the
 * tests that hold every command to its declaration read the same table.
 */
export const COMMANDS: Readonly<Record<string, Command>> = {
  validate: { run: runValidate, takes: VALIDATE_ARGUMENTS },
  status: { run: runStatus, takes: STATUS_ARGUMENTS },
  lint: { run: runLint, takes: LINT_ARGUMENTS },
  check: { run: runCheck, takes: CHECK_ARGUMENTS },
  init: { run: runInit, takes: INIT_ARGUMENTS },
  link: { run: runLink, takes: LINK_ARGUMENTS },
  show: { run: runShow, takes: SHOW_ARGUMENTS },
  impact: { run: runImpact, takes: IMPACT_ARGUMENTS },
  matrix: { run: runMatrix, takes: MATRIX_ARGUMENTS },
  overview: { run: runOverview, takes: OVERVIEW_ARGUMENTS },
  approve: { run: runApprove, takes: APPROVE_ARGUMENTS },
  gate: { run: runGate, takes: GATE_ARGUMENTS },
  skeleton: { run: runSkeleton, takes: SKELETON_ARGUMENTS },
  migrate: { run: runMigrate, takes: MIGRATE_ARGUMENTS },
};

/** The command of that name, where the name is one of the table's own. */
export function commandNamed(name: string | undefined): Command | undefined {
  return name !== undefined && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
}

/** What each command takes, by the name of the command. */
export const COMMAND_ARGUMENTS: Readonly<Record<string, CommandArguments>> =
  Object.fromEntries(
    Object.entries(COMMANDS).map(([name, command]) => [name, command.takes]),
  );

/**
 * Place the words of an invocation as its command does, without running the
 * command: the name of the command, then its arguments. It throws the usage
 * error that the command would end with before it reads a file. It opens no
 * file itself, so it is how the invocations that the documentation shows are
 * held to what the commands take (CRIT-CLI-ARGS-SHOWN-FORMS).
 */
export function placeArguments(words: readonly string[]): void {
  const [name, ...rest] = words;
  const command = commandNamed(name);
  if (command === undefined) throw new Error(`"${name ?? ""}" is no command of rqml`);
  if (name === "link" && isRefresh(rest)) {
    refreshRequest(rest);
    return;
  }
  parseArgs(rest, command.takes);
}
