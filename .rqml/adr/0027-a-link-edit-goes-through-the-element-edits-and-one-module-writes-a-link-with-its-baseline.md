# ADR-0027: A link edit goes through the element edits, and one module writes a link together with its baseline

- Status: Accepted
- Date: 2026-12-31
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-LINK-CONFIRMED, REQ-CORE-LINK-BASELINE, REQ-LOOP-LINK, REQ-LOOP-RELINK, REQ-CORE-DRIFT-BASELINE, REQ-CORE-EDIT-CONFIRMED
- Related ADRs: ADR-0025 and ADR-0026 (how an element edit finds its place and is confirmed, which the link edits now use), ADR-0019 (one check function in an entry of its own, the pattern followed here), ADR-0013 (the default entry of `@rqml/core` loads no validator), ADR-0017 (the compact trace edge and the link operation), ADR-0018 (the forms of a baseline entry)
- Affected components: core (`edit/link.ts`, `edit/element.ts`, new `link/` entry, `check/drift.ts`, the package's exports), cli (`commands/link.ts`), mcp (`tools.ts`)

## Context

Two requirements were approved for this: REQ-CORE-LINK-CONFIRMED (a link edit
lands in the trace section the parser reads, and is read back) and
REQ-CORE-LINK-BASELINE (one library operation records a link together with its
baseline).

The library has two link edits, `appendTraceEdge` and `updateTraceEdge`. Each
finds its place by searching the text, with comments masked out and nothing
else, and each accepts its result when it parses and has no more integrity
findings than before. The command-line tool and the MCP server then each do
the rest themselves: validate the result, write the spec file, hash the linked
file and write the baseline store. Tried on the released build (`@rqml/core`
0.11.0, `@rqml/cli` 0.12.3):

- **A link is reported that does not exist.** Where the text of a closing
  trace tag stands in a CDATA section or in a processing instruction after the
  trace section, the new edge is written into that text. `rqml link` prints its
  line of success and exits with 0. The parsed document has no such edge.
- **A repoint is reported that did not happen.** Where a copy of the edge
  stands in a CDATA section before it, `rqml link --update` changes the copy,
  prints "updated, baseline recorded" and exits with 0. The edge still names
  the old file, the hash recorded is the old file's, and the check passes.
- **Valid spellings are refused.** An edge whose id stands in single quotes
  cannot be found. An edge with a ">" in an attribute value is cut at that
  character. A trace section written as one empty tag gets a second trace
  section beside it, which the command then refuses as invalid; with a space
  before the closing bracket of the closing tag, the library returns such a
  text as a success.
- **Line ends.** A new edge is written with line feeds into a document whose
  lines end in a carriage return and a line feed.
- **A removed link leaves its hash.** The element edit takes an edge out of
  the text; its entry stays in the baseline store.
- **A baseline store that cannot be read is replaced.** With the store made
  unreadable, as a merge conflict leaves it, `rqml link` wrote a new store
  that holds the new entry alone. The recorded hashes of every other link
  were gone, and a changed file was no longer reported.

The element edits of ADR-0025 and ADR-0026 were tried on the same documents.
Adding the edge as the last element of the trace section lands in the trace
section in every one of them, opens a trace section that is one empty tag, and
writes the document's line ends. Reading and removing an edge find the edge
and not its copy. One case they do not cover: a document with no trace section
has no place to name.

## Decision drivers

- A reported link must be true (REQ-CORE-LINK-CONFIRMED). A link that is
  reported and is not there makes the gate answer for something that does not
  exist.
- The library should have one way of finding an element and one way of
  confirming an edit. The status change and the element edits share it; the
  link edits are the last that do not.
- A baseline entry accepts a file as it is now. It is written for the edges
  that were named and for no other (REQ-CORE-LINK-BASELINE).
- Whatever can be known before a file is written is settled before the first
  write.
- The commands keep their arguments, their output and their exit codes.
- The requirements already approved keep their wording.

## Options considered

### How a link edit finds its place

1. **Mask more than comments** before the search: CDATA sections, processing
   instructions, declarations. This is a third reading of the markup beside
   the scan and the parser, and each new case needs another mask.
2. **Keep the search and add a read-back.** The false reports become
   refusals. The documents concerned are valid, so they would be refused
   where the edit can be made, and the valid spellings stay refused.
3. **Go through the element edits (chosen).** An append is the add of one
   element at the end of the trace section; a repoint is a change to the edge
   that the scan finds under its id. Finding and confirming are those of
   ADR-0025 and ADR-0026, and nothing of the text search remains.

### A document with no trace section

1. **Refuse, and let the caller add the section.** The requirement says the
   document gets one, and a first link is the common case.
2. **Search the text for the governance section or the end of the document**,
   as today.
3. **Add the section as an element (chosen).** The trace section with its
   first edge is one element text, added inside the root element by the same
   add: before the governance section where the document has one, otherwise
   last. It is confirmed as one added element.

### What a repoint rewrites

1. **The whole opening tag, written anew from the typed model.** This is what
   is done today for the compact form. The attributes come out in a fixed
   order, and a kind hint is added where the edge had none.
2. **The value of the attribute that holds the locator, in place (chosen).**
   In the compact form that is `from` or `to`; in the nested form of 2.0.1 and
   2.1.0 it is the `uri` of the one external locator element. A kind or a
   title is changed where the request gives one, and written beside the
   locator where the edge has none. Every other byte of the edge stays.

### Where the whole operations live

1. **In the command and in the MCP server**, as today. This is the duplicate
   the requirement removes.
2. **In the default entry of the library.** The operations validate, and the
   default entry loads no validator (ADR-0013); ADR-0019 weighed the same for
   the check.
3. **In `@rqml/core/check`.** That entry reads and gives a verdict. These
   operations write files.
4. **In an entry of its own, `@rqml/core/link` (chosen).** The import path
   says what it does, as `./validate` and `./check` do.

### What the operations take

1. **The text of the spec, returning the new text.** Every caller then writes
   the two files itself, in an order of its own.
2. **The path of the spec file, and the directory that its code links resolve
   against (chosen).** The operation reads the file, edits, validates and
   writes. The directory is the spec's own unless the caller gives another.
   Finding the governing spec of a directory stays with the caller, as it is
   today.

### The order of the two writes, and a write that fails

1. **The store first, then the spec.** A spec that then cannot be written
   leaves an entry for a link that is not there, which the requirement rules
   out.
2. **The spec first, then the store, and an exception where the store cannot
   be written.** The caller gets an error after the spec has changed and
   cannot tell what was done.
3. **The spec first, then the store, and undo the spec where the store cannot
   be written.** A third write that can fail as well, after another program
   may have read the new spec.
4. **The spec first, then the store, with the outcome in the result (chosen).**
   Before the first write the edit is confirmed, the result is validated, the
   store is read and the file is hashed. A store that still cannot be written
   is not thrown: the result says that the link is written, that no baseline
   was recorded, and why. A refresh records it later.

### A baseline store that cannot be read

1. **Take it for empty**, as today. A new link then replaces the store, and
   every other recorded hash is lost without a word.
2. **Refuse the operation (chosen).** Neither file is written, and the reason
   says that the store cannot be read. A store that is not there is no fault:
   it is created with the first entry.

### The commands

1. **Give `rqml link` a removal and a refresh of several now.** New forms of a
   command are the matter of the authoring commands, which is still to come.
2. **Keep the command and the MCP tool as they are, on top of the library
   (chosen).** Same arguments, same output, same exit codes. Removing a link
   and refreshing several are in the library alone for now.

## Decision

**The edits on the text** stay in the default entry, since they load no
validator.

1. `appendTraceEdge` and `updateTraceEdge` keep their names, their requests
   and their results. Each reads the document as an element edit does: the
   scan of the markup and the parser's ordered readings, refused where the two
   cannot be shown to read alike (ADR-0026).
2. An append builds the text of the edge as today (the derived id, the
   orientation, the order of the attributes, the nested form for 2.0.1 and
   2.1.0), with the line ends and the step of indentation of the document, and
   adds it as the last element of the trace section. A status given with the
   request is the caller's word for it, as it is today.
3. A document with no trace section gets the section and the edge as one
   element, inside the root element: before the governance section where
   there is one, otherwise last.
4. A repoint finds the edge by its id through the scan, and it must be the
   edge that the typed model has under that id. It changes the value of the
   attribute that holds the external locator, and a kind or a title where the
   request gives one. Nothing else in the edge is written.
5. A third edit, `removeTraceEdge`, takes an edge out by the element remove.
   It refuses an id that names anything but a trace edge.
6. Each of the three is confirmed as an element edit is: the result differs
   from the input in that one element and in nothing else, the integrity
   findings are compared one by one, and a refused edit returns its reason
   and no text. On top of that the typed model of the result is read: after
   an append it has one more edge, which reads as the request asked; after a
   repoint the named edge reads as before but for its locator and the hints
   given; after a removal the edge is gone and every other edge reads as
   before.

**The whole operations** are a new entry, `@rqml/core/link`.

7. It exports four operations: record a link, repoint a link, refresh the
   baseline of one or several edges, and remove a link. Each takes the path of
   the spec file and, where it differs from the spec's own, the directory that
   code links resolve against. Each returns a result and throws nothing for a
   refusal: what was done; for each edge whether a baseline was recorded, with
   the recorded value or the reason why not; and where the result did not
   validate, the findings.
8. The order is: read the spec, make the edit, validate the result, read the
   store, hash the file, write the spec, write the store. Nothing is written
   before all that comes before the first write has succeeded.
9. A store that cannot be written after the spec was written is part of the
   result and not an exception: the link stands, no baseline was recorded, and
   the reason is given.
10. The store is read strictly. A store that is not there is empty. A store
    that is there and is not a JSON object is a refusal. An entry in a form
    this version does not know is written back as it was read. Only the
    entries of the edges named are set or taken out, and the store is written
    with its keys in order, as today. A removal of a link that has no entry
    does not write the store.
11. A refresh takes one or several edge ids, each counted once. Every one must
    be an implements edge with an external locator whose file can be read. If
    one is not, nothing is recorded and the result names each such edge with
    its reason. The spec file is read and never written.
12. `rqml link` and the MCP link tool call these operations. Their two copies
    of recording a baseline and of the refresh go. Their arguments, their
    output and their exit codes stay as they are. The functions that read,
    compute and write a baseline stay exported for other callers.

## Consequences

### Positive

- A link that is reported is in the trace section, and a repoint that is
  reported changed the edge. The cases in the context become tests.
- The valid spellings in the context are found.
- One document has one kind of line end after a link.
- The order of the steps is held once. A third program that records links
  takes it from the library.
- A store that cannot be read is no longer replaced.
- Several intentionally changed files are settled in one call, for all of
  them or for none.
- A link can be removed together with its recorded hash.

### Negative

- A link edit now refuses a document that the element edits refuse: one whose
  document type declaration the scan cannot follow, or one with a declaration
  after the first element. Such a document could be linked before.
- A repointed edge keeps the order of its attributes as written, and gets no
  kind hint that it did not have and the request did not give. For such an
  edge the text differs from what 0.11.0 writes.
- The integrity findings are compared one by one and no longer by their
  number. An edit that took one finding away and brought another was accepted
  and is refused now.
- A link edit reads the document more often than before. The times are
  measured in the build.
- `rqml link` exits with a failure where the store cannot be read, where it
  wrote a new store before.
- The two files are not written as one step. A program that is stopped
  between the two writes leaves a link without a recorded hash, as today.
- Removing a link and refreshing several have no command yet.

### Not part of this

These were seen while this was prepared and are recorded as matters of their
own:

- **The check reads a baseline store that cannot be read as no store, and
  passes.** Tried: with the store unreadable, a changed file is no longer
  reported and `rqml check` exits with 0. This is the check's own behaviour
  and needs a requirement of its own.
- Writing a file by way of a temporary file and a rename.
- Two programs that write the store at the same time.
- A link into another spec, which `rqml link` refuses to write.
- The line ends that a migration of a document writes were not tried.

## Supersession

None. ADR-0025 and ADR-0026 apply to the link edits from here on. ADR-0009 and
ADR-0017 speak of the link edits as textual splices that are parsed again and
checked for integrity; they stay textual, and how they find their place and
how they are confirmed is as decided here.
