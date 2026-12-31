# ADR-0028: A link operation refuses instead of throwing, and reads the baseline store only for an edge that carries a baseline

- Status: Accepted
- Date: 2026-12-31
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-LINK-CONFIRMED, REQ-CORE-LINK-BASELINE, REQ-LOOP-LINK, REQ-LOOP-RELINK
- Related ADRs: ADR-0027 (made exact here in points 2, 5, 7, 8, 10 and 12 of its decision, and two choices of its build written down), ADR-0025 and ADR-0026 (the element edits; how they find the neighbour of a new element is narrowed here, and their rule for an attribute value is taken over)
- Affected components: core (`edit/link.ts`, `edit/element.ts`, `link/index.ts`), mcp (`tools.ts`)

## Context

ADR-0027 decided how a link edit finds its place and that one module writes a
link together with its baseline. The build that followed passed its tests, a
trial on every spec file at hand and a run of planted faults. An independent
read of it then found no link that was reported and not there, and no byte
changed outside an edge. It found faults at the edges of the whole operations,
and places where the record said more than the code did. Each was reproduced
before anything was changed.

- **Three exceptions where the record says "refuses".** A `file:` address
  that the machine cannot turn into a path (`file://src/a.ts`, a likely slip)
  made record, repoint and refresh throw. The validator itself throws for a
  document that uses an entity it declares, and the operations passed that
  on. A base directory given as something other than a text threw.
- **A line break inside notes was written as it was given.** A document with
  CRLF line ends got a bare line feed in the notes of a new edge. The
  requirement says that what an edit adds is written with the line ends of
  the document. A line break in a title went into the attribute value, where
  an XML processor reads a space and the library's parser reads the break.
- **An append was refused because of its neighbour.** Where the last edge of
  the trace section carries an identifier that is written twice, the new
  edge was refused. A 2.1.0 document like that validates, and the build
  before linked it.
- **A spec file that is not UTF-8 was rewritten as a whole.** Every byte that
  is not UTF-8 came back as another character, under a success. This was so
  before the change; the new module now owns the reading and the writing.
- **A link that carries no baseline was refused for the state of the store.**
  With conflict markers in the baseline file, a `dependsOn` link between two
  requirements was refused. The build before wrote it.
- **The MCP tool answered where it used to fail.** A spec file that cannot be
  read or written, and a refresh that cannot write the store, came back as an
  answer with `ok: false`. Before, each was an error of the tool.
- **The removal did not know the edge of a 2.0.1 document**, which is written
  as `traceEdge`.
- **The repoint checked less than the append.** An address into another spec
  was refused only by the read-back, in words that did not say why. A type
  other than the two a repoint maintains was not refused by name.
- **Two result types had one name** in two entries of the package.

Two choices were made in the build that ADR-0027 does not state. They are
written down here as well: what becomes of the entry of a repointed edge whose
new file cannot be hashed, and what the command and the tool make of a store
that cannot be written after the spec was.

## Decision drivers

- A refusal is a result (ADR-0027, point 7). That holds for a fault in a
  file, in an address and in the validator as it does for a fault in the
  request.
- What an edit adds is written with the line ends of the document
  (REQ-CORE-LINK-CONFIRMED).
- The commands keep their arguments, their output and their exit codes
  (ADR-0027). A link that the build before wrote is refused now only where
  the refusal protects a recorded hash or the bytes of the file.
- A recorded hash is not lost, and a changed file is not passed unseen.
- The library has one rule for one thing. Where the requirement edits already
  have a rule, the link edits take it.

## Options considered

### An address that the machine cannot read as the address of a file

1. **Write the link and report no baseline**, as for a file that is not
   there. The check turns the address into a path in the same way, so every
   later check of the spec would throw.
2. **Refuse in the edit on the text.** The edit does not know the machine: a
   `file://host/…` address is the address of a file on Windows.
3. **Refuse in the whole operation, before the first write (chosen).** The
   operation measures on this machine, where the check will run.

### The store and an edge that carries no baseline

1. **Read the store in every operation**, as first built. A link that has
   nothing in the store is then refused for the state of a file it has no
   part in.
2. **Read it only where the edge carries a baseline (chosen).** That is an
   implements edge with an external locator. For such an edge the store is
   read before the file is hashed, also where the file turns out to be
   missing, in the order of ADR-0027.

### Line breaks in a text that is given

1. **Write them as given.** One file then holds two kinds of line end.
2. **Refuse a text with a line break.** Notes of several lines are ordinary.
3. **Write notes with the line breaks of the document, and an attribute value
   on one line (chosen).** In an attribute every run of white space becomes
   one space. That is how the requirement edits write a title (ADR-0026), and
   it is what an XML processor reads of a line break in an attribute.

### The neighbour of a new edge

1. **Require its identifier to stand once in the text**, as the element edits
   do for an element that an edit names. The neighbour is not named by
   anyone; it marks a place.
2. **Find it by its place alone (chosen).** The read-back still confirms that
   the result differs from the input in the one new element.

### A spec file that is not UTF-8

1. **Read and write it as before.** Bytes outside the edge change.
2. **Read it in the encoding it declares.** A second reader of encodings
   beside the parser's, for files nobody has shown to exist.
3. **Refuse where the operation would write the file (chosen).** A refresh
   reads the spec and never writes it, so it still works on such a file.

### What the MCP tool makes of a file that cannot be read or written

1. **An answer with `ok: false`**, as first built. That changes what the tool
   gives back.
2. **An error, as before (chosen).** A refusal of the library says which file
   was the reason, and the tool turns that into its error.

### The entry of a repointed edge whose new file cannot be hashed

1. **Take the entry out.** The check passes a link that has no entry, as long
   as the file exists. A file that appears later would pass unseen.
2. **Leave it (chosen).** The file that appears is then compared with what
   was last accepted and is reported as changed until someone accepts it.

## Decision

ADR-0027 stands, with these parts made exact or changed.

1. **Refusals** (point 7). An operation refuses, and writes nothing, where
   the validator throws for the document; where the address of an implements
   link cannot be read as the address of a file on this machine; and where
   the base directory is not given as a text. In a refresh an edge with such
   an address is named with its reason, like an edge whose file is missing.
2. **The reason as a value.** A refusal that lies in a file says which:
   the spec file not read or not written, the store not read or not written.
   A refusal for the request or for the document carries no such value.
3. **The store** (points 8 and 10). It is read only where the edge carries a
   baseline. A link that carries none is written, repointed and removed
   whatever the state of the store, and the store is not read for it.
4. **Lines and white space** (point 2). Notes are written with the line
   breaks of the document. A kind, a title and an author are written on one
   line, every run of white space as one space. The same holds for the kind
   and the title of a repoint.
5. **The neighbour** (ADR-0025, ADR-0026). The element beside which a new
   element is placed is found by its place. Its identifier need not stand
   once in the text. This holds for every add, not for the link alone.
6. **UTF-8.** An operation that writes the spec file reads it strictly and
   refuses a file that is not UTF-8. A byte order mark stays where it is.
7. **The command and the tool** (point 12). A spec file that cannot be read
   or written, and a store that cannot be written, end the tool with an error
   and the command with a failure, as before. This includes a store that
   cannot be written after the spec was: the library tells it in the result
   (point 9), and the command and the tool report it as the error it has
   always been, in words that now say that the link is written. A store that
   cannot be read is an answer of the tool with `ok: false`, since nothing was
   written.
8. **The removal** (point 5) takes out the edge of a 2.0.1 document as well.
9. **The repoint** refuses an address into another spec in the words of the
   append, and a type other than `implements` and `verifiedBy` by name.
10. **Names.** The request and the result of `removeTraceEdge` are named after
    it. The entry `@rqml/core/link` exports the request types of its
    operations under the operations' names.
11. **A repoint at a file that cannot be hashed** leaves the entry of the
    edge as it is, and the result says that the earlier baseline stays.

One sentence of ADR-0027 is not accurate and is corrected here: point 2 names
"the nested form for 2.0.1 and 2.1.0". The nested form belongs to 2.1.0. A
2.0.1 document writes an edge in a third, flat form, and the library has never
written that form (see below).

## Consequences

### Positive

- The four operations return a result for every fault that the read found.
  A caller other than the command no longer meets an exception.
- One document has one kind of line end after a link, also inside notes.
- A link with nothing in the store is not stopped by the store, as before
  this work.
- A spec file's bytes outside the edge stay, or the file is not written.
- The tool fails where it failed before.

### Negative

- A title, a kind or an author with two spaces in a row is written with one.
  The build before wrote it as given.
- A spec file that is not UTF-8 cannot be linked. It could before, with its
  other bytes replaced.
- A link whose `file:` address the machine cannot read is refused. It was
  written before, and the check then threw.
- An implements link to a file that is not there is refused while the store
  cannot be read, because the edge carries a baseline. The build before wrote
  the edge.

### Not part of this

These were seen in the same read and are recorded as matters of their own.
Each is as it was before this work.

- **`rqml link` and `rqml check` do not agree on the directory.** The command
  resolves a link and keeps the store against the working directory, or
  against `--base-dir`. The check, the library's default and the tool use the
  directory of the spec. Run in a subdirectory of the spec's directory, the
  command records a baseline in a store that the check never reads. This
  belongs with the check and the store (the matter that ADR-0027 names
  first).
- **A link cannot be added to a 2.0.1 document.** The append writes the
  nested form, which the 2.0.1 schema rejects, so the operation refuses. A
  repoint of a 2.0.1 edge is refused as well. Migrating the document is the
  way.
- **The check throws** for a spec that already holds a `file:` address the
  machine cannot read.
- **The validator throws** for a document that uses an entity it declares,
  and `rqml validate` with it.
- **An entry left behind.** Where the store cannot be written after a link
  was removed, the result says that the entry was kept, and no operation
  takes it out later. The check reads an entry only for an edge that exists.
  A link recorded later under the same id replaces the entry, or, where its
  file cannot be hashed yet, is held against it and reported.
- **Other writers of a spec file** (the status change, the migration) read a
  file that is not UTF-8 as before.
- A number in the store that is too large for the language to hold, in an
  entry of a form this version does not know, is not written back digit for
  digit.
- A document whose lines end in a carriage return alone gets line feeds in
  what is added.

## Supersession

None. ADR-0027 stands as amended above.
