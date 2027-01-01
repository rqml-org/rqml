import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COMMANDS } from "../src/arguments.js";

const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const README = read("../README.md");

/**
 * The names of the commands, from the table that the entry point runs them
 * from: the authoritative surface.
 */
const commands = Object.keys(COMMANDS);

describe("the published CLI README tracks the command surface (drift guard)", () => {
  it("derives a non-trivial command set from the table of commands", () => {
    expect(commands).toContain("validate");
    expect(commands).toContain("lint");
    expect(commands.length).toBeGreaterThanOrEqual(12);
  });

  it("lists every dispatched command as a README entry", () => {
    for (const cmd of commands) {
      // A command entry is a list line that *begins* (after indentation) with the
      // command name — so the word appearing inside a description does not count.
      const listed = new RegExp(`^\\s+${cmd}\\b`, "m").test(README);
      expect(listed, `packages/cli/README.md is missing the "${cmd}" command`).toBe(true);
    }
  });
});
