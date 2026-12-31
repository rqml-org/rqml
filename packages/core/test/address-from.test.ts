import { resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { type EndpointForm, endpointForm } from "../src/edit/link.js";
import { appendTraceEdge } from "../src/index.js";
import { addressFrom } from "../src/link/index.js";

/**
 * A path typed on a command line, written as the address that names the same
 * file from the directory of the spec file (REQ-CLI-LINK-SPEC-DIRECTORY,
 * ADR-0029, point 9). The function reads no file, so the directories here need
 * not exist.
 */

const SPEC_DIR = "/work/p";
const SRC = "/work/p/src";
const PARENT = "/work";

describe("how an endpoint reads by its form", () => {
  const forms: [string, EndpointForm][] = [
    ["", "empty"],
    ["   ", "empty"],
    ["REQ-1", "identifier"],
    ["a.ts", "identifier"],
    ["README.md", "identifier"],
    [" REQ-1 ", "identifier"],
    ["src/a.ts", "path"],
    ["./a.ts", "path"],
    ["../a.ts", "path"],
    ["/abs/a.ts", "path"],
    ["src\\a.ts", "path"],
    ["a.ts#symbol", "path"],
    [".env", "path"],
    ["x", "path"],
    ["#fragment", "path"],
    ["file:src/a.ts", "address"],
    ["file:///abs/a.ts", "address"],
    ["https://example.test/a", "address"],
    ["urn:x:y", "address"],
    ["rqml:other#REQ-1", "address"],
    ["C:\\work\\a.ts", "address"],
  ];
  it.each(forms)("%j is of the form %s", (endpoint, form) => {
    expect(endpointForm(endpoint)).toBe(form);
  });

  it("is the rule the link edit classifies by: an identifier must be declared, a path need not", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="FORM-1" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <requirements>
    <req id="REQ-1" type="FR" title="a" status="approved"><statement>s</statement></req>
  </requirements>
</rqml>
`;
    for (const [endpoint, form] of forms) {
      if (form === "empty" || endpoint.startsWith("rqml:")) continue;
      if (endpoint.trim() === "REQ-1") continue;
      const result = appendTraceEdge(xml, {
        from: endpoint,
        to: "REQ-1",
        type: "implements",
      });
      // Only a token of the identifier form is held to the declared ids.
      const undeclared =
        !result.ok && result.error.includes("is not a declared artifact id");
      expect(undeclared, endpoint).toBe(form === "identifier");
    }
  });
});

describe("what the link edit refuses by the form of an endpoint", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="FORM-3" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <requirements>
    <req id="REQ-1" type="FR" title="a" status="approved"><statement>s</statement></req>
  </requirements>
</rqml>
`;
  const errorOf = (from: string): string => {
    const result = appendTraceEdge(xml, { from, to: "REQ-1", type: "implements" });
    return result.ok ? "" : result.error;
  };

  // The same words for every address and every path, whatever marks it as one:
  // a scheme alone, a "/" or a "\\".
  it.each(["src/a b.ts", "src\\a b.ts", "urn:a b", "file:a b.ts", "./a\tb.ts"])(
    "refuses white space in %j with the advice to encode it",
    (endpoint) => {
      expect(errorOf(endpoint)).toContain("contains whitespace; percent-encode it (%20)");
    },
  );

  it("writes an address or a path without white space", () => {
    for (const endpoint of ["src/a.ts", "src\\a.ts", "urn:a:b", "file:a.ts"]) {
      expect(errorOf(endpoint), endpoint).toBe("");
    }
  });
});

describe("the address of a path from another directory (ADR-0029, point 9)", () => {
  const fromSrc: [string, string][] = [
    ["./a.ts", "src/a.ts"],
    ["a/b.ts", "src/a/b.ts"],
    ["./a/../b.ts", "src/b.ts"],
    ["../lib/b.ts", "lib/b.ts"],
    ["../../other/x.ts", "../other/x.ts"],
    // A bare name would read as an identifier, so it keeps a "./" in front.
    ["../a.ts", "./a.ts"],
    ["../README.md", "./README.md"],
    ["../.env", "./.env"],
    // The fragment is no part of the path and stays as it is.
    ["./a.ts#symbol", "src/a.ts#symbol"],
    ["a.ts#symbol", "src/a.ts#symbol"],
    ["../a.ts#a/b", "./a.ts#a/b"],
    // The first "#" starts the fragment, and nothing after it is read as a path.
    ["./x.ts#../y#z", "src/x.ts#../y#z"],
    ["../a.ts#a/b#c", "./a.ts#a/b#c"],
    ["./a.ts#", "src/a.ts#"],
    [".env", "src/.env"],
    ["x", "src/x"],
    // A first part with a colon in it would read as a scheme.
    ["../x:y/c.ts", "./x:y/c.ts"],
    ["../x:y/c.ts#f", "./x:y/c.ts#f"],
    [".", "./src"],
    ["..", "./"],
    ["  ./a.ts  ", "src/a.ts"],
  ];
  it.each(fromSrc)("in a subdirectory, %j is written as %j", (typed, address) => {
    expect(addressFrom(typed, SRC, SPEC_DIR)).toBe(address);
  });

  const fromParent: [string, string][] = [
    ["p/src/a.ts", "src/a.ts"],
    ["./p/src/a.ts", "src/a.ts"],
    ["p/a.ts", "./a.ts"],
    ["other/x.ts", "../other/x.ts"],
    ["p/src/a.ts#symbol", "src/a.ts#symbol"],
  ];
  it.each(fromParent)(
    "in the parent directory, %j is written as %j",
    (typed, address) => {
      expect(addressFrom(typed, PARENT, SPEC_DIR)).toBe(address);
    },
  );

  const asGiven = [
    "REQ-1",
    "a.ts",
    "README.md",
    " REQ-1 ",
    "file:src/a.ts",
    "file:./a.ts",
    "file:///abs/a.ts",
    "https://example.test/a#b",
    "urn:x:y",
    "rqml:other#REQ-1",
    "/abs/a.ts",
    "/abs/a.ts#symbol",
    "#fragment",
    "",
    "  ",
  ];
  it.each(asGiven)("%j is returned as given from any directory", (typed) => {
    expect(addressFrom(typed, SRC, SPEC_DIR)).toBe(typed);
    expect(addressFrom(typed, PARENT, SPEC_DIR)).toBe(typed);
  });

  it("returns everything as given where the two directories are one (CRIT-LINK-DIR-SAME)", () => {
    const typed = [...fromSrc, ...fromParent].map(([t]) => t);
    for (const endpoint of [...typed, ...asGiven]) {
      expect(addressFrom(endpoint, SPEC_DIR, SPEC_DIR), endpoint).toBe(endpoint);
      // Two spellings of one directory are one directory.
      expect(addressFrom(endpoint, "/work/p/src/..", "/work/p/"), endpoint).toBe(
        endpoint,
      );
    }
  });

  it("names the same file from the spec's directory as the path did from where it was typed", () => {
    for (const [from, cases] of [
      [SRC, fromSrc],
      [PARENT, fromParent],
    ] as const) {
      for (const [typed, address] of cases) {
        const path = (text: string) => (text.trim().split("#")[0] ?? "") || ".";
        expect(resolve(SPEC_DIR, path(address)), typed).toBe(resolve(from, path(typed)));
      }
    }
  });

  it("never changes the form of an endpoint: a path stays a path", () => {
    const all = [...fromSrc, ...fromParent].map(([t]) => t).concat(asGiven);
    for (const endpoint of all) {
      for (const from of [SRC, PARENT, SPEC_DIR]) {
        expect(endpointForm(addressFrom(endpoint, from, SPEC_DIR)), endpoint).toBe(
          endpointForm(endpoint),
        );
      }
    }
  });

  it.runIf(sep === "/")(
    "takes a backslash for part of a file name where the platform does, and still names the same file",
    () => {
      for (const typed of [".\\a.ts", "..\\lib\\b.ts", "deep\\d.ts#d"]) {
        const address = addressFrom(typed, SRC, SPEC_DIR);
        const path = (text: string) => text.split("#")[0] ?? "";
        expect(endpointForm(address), typed).toBe("path");
        expect(resolve(SPEC_DIR, path(address)), typed).toBe(resolve(SRC, path(typed)));
        expect(address.endsWith(typed), typed).toBe(true);
      }
    },
  );

  describe("a text that is known to name an artifact outside the spec", () => {
    const external = { external: true };
    const bare: [string, string, string][] = [
      ["index.ts", SRC, "src/index.ts"],
      ["README.md", SRC, "src/README.md"],
      [" index.ts ", SRC, "src/index.ts"],
      ["REQ-1", SRC, "src/REQ-1"],
      ["index.ts", PARENT, "../index.ts"],
      ["index.ts", "/work/p/src/deep", "src/deep/index.ts"],
    ];
    it.each(bare)(
      "reads the bare name %j typed in %s as the path %j",
      (typed, from, address) => {
        expect(addressFrom(typed, from, SPEC_DIR, external)).toBe(address);
        // In a new link the same text is an identifier, and stays as it is.
        expect(addressFrom(typed, from, SPEC_DIR)).toBe(typed);
        expect(addressFrom(typed, from, SPEC_DIR, {})).toBe(typed);
        expect(addressFrom(typed, from, SPEC_DIR, { external: false })).toBe(typed);
      },
    );

    it("returns the name as given in the spec's own directory, where the link edit writes it as a path", () => {
      expect(addressFrom("index.ts", SPEC_DIR, SPEC_DIR, external)).toBe("index.ts");
    });

    it("changes nothing for a text that is no bare name", () => {
      const all = [...fromSrc, ...fromParent].map(([t]) => t).concat(asGiven);
      for (const endpoint of all.filter((e) => endpointForm(e) !== "identifier")) {
        for (const from of [SRC, PARENT, SPEC_DIR]) {
          expect(addressFrom(endpoint, from, SPEC_DIR, external), endpoint).toBe(
            addressFrom(endpoint, from, SPEC_DIR),
          );
        }
      }
    });
  });

  it("takes directories that are given as paths from the working directory", () => {
    expect(addressFrom("./a.ts", "p/src", "p")).toBe("src/a.ts");
    expect(addressFrom("./a.ts", "p/src/", "./p")).toBe("src/a.ts");
  });
});
