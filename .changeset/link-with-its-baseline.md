---
"@rqml/core": minor
"@rqml/cli": patch
"@rqml/mcp": patch
---

**Fixed:** a link could be reported that was not there

`rqml link`, the MCP `rqml_link` tool and the library's `appendTraceEdge` and
`updateTraceEdge` found their place in a spec by searching its text. In a valid
spec that search could land on text that only looked like markup:

- A CDATA section or a processing instruction after the trace section that held
  `</trace>` took the new edge. The command printed its success line and exited 0,
  and the parsed document had no such link.
- A copy of an edge in a CDATA section or a processing instruction, standing before
  the edge, was repointed in its place. `rqml link --update` printed "updated,
  baseline recorded", the real edge still named the old file, and `rqml check`
  passed.

The link edits now go through the element edits that came with 0.11.0. They work
on the trace section and on the edge that the parsed document has, and a link is
reported only after the parsed result was read back: one more edge that reads as
the request asked, or the named edge with its new address, and every other edge as
it was. An edit that cannot be confirmed is refused with its reason and returns no
text.

Spellings that were refused, or handled wrongly, are now handled:

- an edge whose `id` stands in single quotes, and an edge with a `>` inside an
  attribute value, can be repointed;
- a trace section written as `<trace/>` gets its first edge;
- a closing tag written `</trace >` no longer leads to a second trace section;
- in a spec with CRLF line ends, the new lines get CRLF as well, also inside
  notes of several lines, and the indentation step of the document.

A kind, a title and an author are written on one line: every run of white space
in them becomes one space, as an XML reader takes a line break in an attribute.

A repoint now changes the address and nothing else in the edge. The attributes keep
their order, and no kind hint is added where the edge had none. A kind or a title
changes only where the request gives one. `edgeXml` in the result of
`updateTraceEdge` is the text of the whole edge.

A spec with two trace sections is refused by a new link; the schema allows one.

**Fixed:** `rqml link` rewrote a spec file that is not UTF-8

A spec stored in another encoding was read as UTF-8 and written back, so every
byte that is not UTF-8 came back as another character, anywhere in the file, under
a success line. The link operations now refuse such a file and write nothing. A
refresh, which never writes the spec, still works on it.

**Fixed:** a `file:` address that the machine cannot read was written

`rqml link file://src/a.ts REQ-1` (a slip for `file:src/a.ts`) wrote the edge and
then failed, and every later `rqml check` of that spec failed with an exception.
The link is now refused with the reason, and nothing is written.

**Fixed:** `rqml link` replaced a baseline file that it could not read

Where `.rqml/baseline.json` could not be read as JSON, for example with merge
conflict markers left in it, a new link wrote a new file that held the new entry
alone. Every other recorded hash was lost without a word. For a link that carries
a baseline (an implements link to a file) the operations now refuse, write neither
file, and say that the baseline file must be repaired first. A link that carries
none is written as before, and the baseline file is not read for it. A baseline
file that is not there is no fault: it is created with the first entry. An entry
in a form that this version does not know is kept.

**New:** `@rqml/core/link`, a link together with its baseline

The order of the steps (edit, validate, hash the linked file, write the spec, write
the baseline) was held twice, in the command and in the MCP server. It is now in
the library, in an entry of its own, and both call it:

```ts
import { recordLink, repointLink, refreshBaselines, removeLink } from "@rqml/core/link";
```

- `recordLink(target, request)` appends the edge and records the baseline of the
  linked file where the edge carries one.
- `repointLink(target, request)` replaces the external locator and records the
  baseline of the file it names now.
- `refreshBaselines(target, edgeIds)` re-records the baseline of one edge or of
  several in one call. Several are recorded for all of them or for none: where one
  is not an implements edge with an external locator, or its file cannot be read,
  nothing is recorded and the result names each such edge with its reason. The spec
  file is never written.
- `removeLink(target, request)` takes the edge out of the spec file and its entry
  out of the baseline file. Until now nothing removed an entry, so an edge written
  later under the same id was compared with the old hash.

`target` is the path of the spec file and, where it differs from the spec's own
directory, the directory that code links resolve against. Each operation settles
all that can be known before it writes anything, then writes the spec, then the
baseline file. It changes the entries of the edges it was given and no other. None
throws for a refusal: the result says what was done, for each edge whether a
baseline was recorded (with the value, or the reason why not), and the validator's
findings where the edited document would not validate. Where a file is the reason
for a refusal, `cause` says which (`spec-not-read`, `spec-not-written`,
`store-not-read`, `store-not-written`). A baseline file that cannot be written
after the spec was written is part of the result as well: the link stands, no
baseline was recorded, and the reason is given (`cause: "store-not-written"`).
Where a repoint names a file that is not there, the baseline recorded for the edge
before stays, and the result says so.

The main entry gains `removeTraceEdge`, the edit on the text alone, beside
`appendTraceEdge` and `updateTraceEdge`. It also takes out the `traceEdge` of a
2.0.1 document.

`rqml link` and `rqml_link` keep their arguments, their output and their exit
codes. A spec file that cannot be read or written, and a baseline file that cannot
be written, still end the command with a failure and the tool with an error; the
messages now name the file, and say that the link is written where it is. They do
not offer the removal or the refresh of several yet.
