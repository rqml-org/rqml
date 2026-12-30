# ADR-0020: A status change finds the declared element by one scan of the markup, and reads its result back

- Status: Accepted
- Date: 2026-12-30
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-SETSTATUS-DECLARED, REQ-CORE-SETSTATUS, REQ-LOOP-APPROVE, REQ-MCP-PARITY, REQ-CORE-DEPS, REQ-ENFORCE-DETERMINISM
- Related ADRs: ADR-0009 (the status change is a textual edit), ADR-0013 (the default entry of `@rqml/core` loads no validator), ADR-0003 (deterministic checking)
- Affected components: core (`edit/status.ts`, a new `edit/markup.ts`), cli (approve), mcp (`rqml_approve`)

## Context

ADR-0009 made the status change a textual edit: find the element's opening tag
in the document text, replace the value of its status attribute, then re-parse
and run the integrity check. The edit stays textual so that comments and hand
formatting survive.

Release 0.12.0 finds the opening tag with one pattern over the raw text. Three
faults follow, each reproduced on that release:

- A copy of the tag that stands before the declared element, inside a comment,
  a CDATA section or a processing instruction, takes the change. The command
  prints "deprecated → approved" and exits 0, and the declared requirement
  stays draft. Re-parsing and the integrity check cannot see it, because what
  changed is not markup.
- A valid document that writes the tag with single quotes, or with a ">" inside
  an attribute value, is refused: the pattern knows one spelling.
- Naming an acceptance criterion writes a status attribute that the schema does
  not allow. The command reports success and the file no longer validates. The
  link command validates its result before it writes; approve does not.

REQ-CORE-SETSTATUS-DECLARED now requires that the change lands on the declared
element in every well-formed spelling, that success is reported only after the
result has been read back, and that approve writes nothing that fails
validation.

## Decision drivers

- A reported approval must be true. The check that makes it true has to look at
  what changed, not only at whether the result still parses.
- The answer to "where is this element" must hold for every well-formed
  spelling, without a list of cases that grows with each report.
- The default entry of `@rqml/core` must stay free of the validator (ADR-0013).
- The edit stays textual (ADR-0009): only the bytes of one attribute change.
- No new dependency, and no change to the parser every spec is read with.

## Options considered

### How the element is found

1. **The present pattern, on text with comments blanked.** The helper that the
   link and migrate edits already use. It repairs the comment case and nothing
   else: CDATA sections, processing instructions, single quotes and ">" inside
   a value would each need a further patch, and nothing says the list is then
   complete.
2. **One scan of the markup (chosen).** A single pattern that knows the four
   things that begin with "<" in a spec: a comment, a CDATA section, a
   processing instruction, and a tag whose attribute values are quoted with
   either quote. It gives every opening tag with where it lies and where each
   attribute value lies. Text inside the first three is never a tag.
3. **Positions from the parser.** The installed parser (fast-xml-parser 4.5.6)
   names an option for positions in its type file but does not implement it;
   version 5 does, which was not tried here. Raising the one parser that every
   spec is read with by a major version is not a repair of one command.
4. **Writing the document anew from the model.** ADR-0009 rejected it: comments
   and hand formatting do not survive.

### How success is confirmed

1. **Re-parse and integrity check, as now.** Neither looks at what changed, and
   neither can see a comment.
2. **Read the status of the named artifact from the typed model.** Confirms the
   one artifact, says nothing about any other change, and needs a lookup for
   each kind of element.
3. **Compare the parser's own trees of the text before and after (chosen).**
   They must differ in exactly one place. It holds for every kind of element
   without a list, and it catches a change inside a CDATA section, because that
   is the text of some other element.

### Which elements may carry a status

1. **Leave it to validation in the CLI and the MCP server.** Another caller of
   the library would still get a success with a document the schema refuses.
2. **A list in the library of the kinds the schema gives a status attribute
   (chosen):** req, goal, qgoal, decision, issue, approval and the trace edge.
   A test reads the schema file and fails when the list and the schema differ.

### Where the result is validated before it is written

1. **Inside the status change.** It would load the validator into the default
   entry of `@rqml/core`, which ADR-0013 rules out.
2. **In the CLI command and the MCP tool, before the write (chosen),** with the
   same call the link command makes.

## Decision

`edit/markup.ts` holds the scan. It is internal to `@rqml/core` and is not
exported; what the library offers for editing elements is decided when that is
taken up.

The status change, in order:

1. Parse the document and look the id up among the declared elements, as now.
   An id that is not declared is refused.
2. Refuse a kind of element to which the schema gives no status attribute, and
   say which kind it is.
3. Scan the markup and take the opening tags that carry the declared kind's
   element name and the given id. There must be exactly one. None, or more than
   one, is refused. A trace edge is looked for under both of its element names,
   `edge` and, in a 2.0.1 document, `traceEdge`.
4. Replace the value of the tag's status attribute, between its quotes. Where
   the tag has no status attribute, add one after the id attribute with the
   same kind of quote. The previous status that is reported is the value that
   stood in that tag.
5. Read back: parse the result and compare the parser's trees of the two texts.
   They must differ in exactly one place, which must be the status attribute of
   the element with that kind and id, holding the requested value. Otherwise
   the change is refused and the caller gets no text.
6. Run the integrity check as now.

`rqml approve` and the `rqml_approve` tool validate the returned text before
they write it, as the link command does. If it does not validate they print the
findings, write nothing, and fail.

The trial behind this record ran the six steps in memory. On seventeen scratch
cases it changed only the declared element's status in every well-formed
spelling tried (the three kinds of copy before the element, single quotes, ">"
in a value, a tag over several lines, CRLF line ends, a byte order mark),
added a status to a goal and to a trace edge that had none, and refused an
acceptance criterion, an id declared twice and an unknown id. On the 31 spec
files at hand (28 of version 2.2.0, two of 2.1.0, one of 2.0.1) the scan and
the parser agreed on all 6,547 elements that carry an id, and 3,432 status
changes were each confirmed by the read-back. The one finding was the older
name of a trace edge, which step 3 now covers.

## Consequences

### Positive

- An approval that is reported has happened. A change that lands anywhere but
  on the declared element's status cannot be reported as success.
- Every well-formed spelling of the opening tag is found.
- Approve no longer leaves a file that fails validation, and says why it
  refused.
- The CLI and the MCP server behave alike, because both call the same function
  and make the same validation call before they write.

### Negative

- The library now reads markup in a second place beside the parser. The
  read-back is what keeps the two in agreement: where they disagree, the change
  is refused.
- An id that is declared twice is refused. Release 0.12.0 changes the first of
  the two and reports success.
- A spec that already fails validation takes no approval through the tool until
  it is repaired, as it already takes no link.
- One comparison of two trees is added to each change. One change on the
  largest spec at hand (878 KB) took under a second of processor time in the
  trial.
- The list of kinds that carry a status must follow the schema. The test that
  compares them is what notices a difference.

### Left as it is

- The link and migrate edits keep their own patterns over text with comments
  blanked. Tried on 0.12.0, a link with a closing trace tag quoted in a comment
  is recorded correctly, and with the same quoted in a CDATA section it is
  refused and nothing is written. Moving those edits onto the scan belongs to
  the work on editing elements through the library.
- The parser does not resolve a numeric character reference in an attribute
  value, so an id written with one is a different id to every command. This
  record does not change that.

## Supersession

None. ADR-0009 stands: the status change stays a textual edit in the core. This
record replaces how the edit finds its place and adds the read-back.
