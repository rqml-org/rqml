# ADR-0026: An element edit refuses what its two readers cannot be shown to read alike, and writes no text it cannot read back for certain

- Status: Accepted
- Date: 2026-12-30
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-EDIT-ELEMENT, REQ-CORE-EDIT-REQUIREMENT, REQ-CORE-EDIT-CONFIRMED, REQ-ID-UNIQUE, REQ-TRACE-INTEGRITY
- Related ADRs: ADR-0025 (amended here in step 3 of its decision, in its sentence on a part that the data do not have, and made exact in steps 2, 4 and 6)
- Affected components: core (`edit/markup.ts`, `edit/element.ts`, `edit/requirement.ts`, `analyze/integrity.ts`)

## Context

ADR-0025 decided how an element edit finds its place and how it is confirmed.
The build that followed passed its tests, a trial on every spec file at hand
and a run of planted faults. An independent read of it then found cases where
an edit reported success and was wrong, or threw where it should refuse. Each
of these was reproduced before anything was changed.

- **A revise deleted content.** A rationale or notes that hold markup and no
  text of their own, such as two paragraphs, read as nothing in the typed
  model. Data taken from that model therefore have no rationale, and the revise
  took the element out, with what it held.
- **The scan could be led into the document type declaration.** It ended a
  declaration at the first `]>`. An entity whose text holds those characters
  made it read the rest of the declaration as elements. The read then returned
  text from inside the declaration, and a replacement was reported as made
  though the change lay in the text of an entity. The read-back did not see
  it, because the parser's reading does not hold the declaration.
- **A text given could carry a declaration.** The parser reads a declaration
  wherever it stands and lets it give the entities of the whole document
  another text. An added element could so change how every other element
  reads.
- **The integrity check read a processing instruction as an element.** The
  text `<?note id="REQ-1"?>` counted as a declaration of `REQ-1`. A removal of
  the real `REQ-1` then left its trace edges without a finding, and a spec
  that held both was reported with a duplicate identifier.
- **The parser does not resolve character references.** It gives `&#8212;` as
  those eight characters, and it gives the same for `&amp;#8212;`. A revise
  that wrote a text taken from the typed model turned the one into the other:
  a dash became eight characters for every other reader. An identifier written
  with such a reference could repeat a declared identifier without a finding.
- **An element without an identifier could come in with any status.** The
  status rule looked only at elements that have one.
- **Any value counted as a yes.** `statusWithText: "false"` stated the status
  with the text, and `anew: "false"` wrote anew.
- **Characters that XML does not allow were written**, and the result did not
  parse elsewhere.
- **A no-break space counted as white space.** Data that put one for a space
  read the same, so the change was not made.
- **A request of the wrong shape threw**: no document, no request, a section
  that is not a text.
- **A place that named two kinds** silently took one. A place whose first kind
  had no value was refused with a reason about an element called "undefined".
- **An element between two texts could not be removed.** The parser reads the
  two texts as one afterwards, and the read-back took that for another change.
- **Lines.** One carriage return anywhere, inside a comment say, made every
  added line end with one. A part added by a revise went between an element
  and the comment that follows it on its line. A closing tag stayed on the line
  of the last part put into a requirement or an acceptance block that was
  written on one line.

## Decision drivers

- A reported edit must be true (REQ-CORE-EDIT-CONFIRMED). The cases above are
  the ones in which it was not.
- The library has two readers, the scan and the parser. Where it cannot show
  that they read a document alike, it refuses and does not guess.
- A text the library cannot read back for certain is not written.
- A refusal says what stands in the way and what to give instead.
- The approved requirements keep their wording.

## Options considered

### A declaration that can mislead the scan

1. **Refuse every document that holds a declaration.** Simple, and it refuses
   specs that use entities, which the requirement's check of an identifier
   written through an entity expects to work.
2. **Leave it to the read-back.** The read-back cannot see into a declaration.
3. **Follow the declaration, and check the root (chosen).** The scan passes
   over quoted texts, comments and processing instructions inside a
   declaration, so what they hold ends nothing. What the scan takes for the
   root must then stand alone: before it at most one declaration, comments and
   processing instructions, after it only the last two. A declaration that the
   scan cannot follow, or one that stands after the first element has begun,
   fails that check and the edit is refused.

### Character references in data

1. **Write the data as given, the ampersand escaped.** This is what was built.
   A dash taken from the typed model comes back as eight characters.
2. **Write a well-formed reference as it is.** A text from the typed model then
   keeps its meaning. A caller who means the eight characters themselves gets a
   dash, and the library still cannot tell which of the two it wrote.
3. **Refuse a text to be written that holds one (chosen).** The reason names
   the reference and says to give the character itself. A part that stays as
   it is is not written at all, so a requirement that holds a reference can
   still be revised in its other parts.
4. **Make the parser resolve character references.** This is the repair at the
   root. It changes what every tool reads from a spec, so it is a matter of its
   own and is recorded as one.

### What counts as white space

1. **What the language of the library calls white space**, which includes the
   no-break space and others.
2. **The white space of XML (chosen):** space, tab, carriage return and line
   feed. The requirement speaks of runs of white space in an XML document.

### A part with markup and no text of its own, when the data have none

1. **Take it out**, since the data do not have it. Content is lost on a revise
   that asked for no change.
2. **Refuse the revise.** A requirement with such a part could then not be
   revised by data at all.
3. **Leave it byte for byte (chosen).** The parser reads the same of the
   requirement with it and without it, so the data cannot ask for either. A
   part of which the parser reads a text is still taken out when the data have
   none.

### The identifier in a processing instruction

1. **Leave the integrity check, and pass over instructions in the edits.** The
   check would still report a duplicate that is none.
2. **Repair the integrity check (chosen).** An instruction declares nothing and
   names nothing. The check's verdict changes for a spec that holds such an
   instruction: a wrong duplicate goes, and a trace edge that only an
   instruction satisfied is found.

## Decision

ADR-0025 stands, with these parts made exact or changed.

1. **The scan** (step 2). It follows a declaration through its quoted texts,
   comments and processing instructions. It takes a name as the parser does,
   whatever its first character. It gives nothing where a declaration stands
   after the first element has begun, and a declaration it cannot follow to its
   end counts as one. What it takes for the root must stand alone, as above.
2. **The read** of an element's text is confirmed as an edit is: the text, read
   on its own, must be the element that the parser has at that place. Otherwise
   nothing is returned.
3. **A text given** is refused where it holds a declaration, a character that
   XML does not allow, or an identifier written with a character reference.
4. **The read-back** (step 4) is also made with entity references resolved,
   for everything around the element: nothing an edit brings may change how
   another element reads. A removal from between two texts is confirmed where
   the two are left as one text with nothing but white space between them.
5. **The status rule** (step 6) covers elements without an identifier: an edit
   may not leave more of them, by name and status, with a status other than
   `draft`. Only the value `true` states the status with the text, and only
   `true` asks for writing anew.
6. **A request** that is not of the kind an edit needs is refused with a
   reason, without an exception. A place names exactly one kind, with a text.
7. **Lines** (step 3, changed). The line break of a document is the one that
   ends its first line. A container written on one line that holds a comment
   is opened onto lines as an empty one is. On a revise a new part goes after
   the comment that follows a part on its line, and the closing tag of a
   requirement or an acceptance block written on one line goes to a line of
   its own.
8. **Data.** White space is that of XML. A part of which the parser reads
   nothing because it holds only markup stays byte for byte when the data have
   none (the sentence "a part that the data do not have is taken out" of
   ADR-0025 is narrowed by this). A text that stays is not written. A text to
   be written that holds a character XML does not allow, or a character
   reference, is refused.
9. **The integrity check** passes over processing instructions.

## Consequences

### Positive

- Each case in the context is held by a test, and the tests that confirm an
  edit no longer rest on the library's own scan: where each element lies is
  taken from a second reader written for the tests.
- The confirmation itself is tested. No text makes the parser read back
  something other than what was asked, so a set of tests changes what the
  parser answers and holds every edit to refusing.
- The numbers of the checks are in the pull request that carries this record.

### Negative

- A document whose declaration the scan cannot follow is refused, also where
  a hand edit would be safe. So is a document with two declarations.
- A requirement whose statement holds a character reference cannot have that
  statement written by data until the caller gives the character itself. It
  cannot be written anew either.
- A text of the data that begins or ends with a no-break space is refused: the
  parser trims it, so the result would not read as the data.
- The integrity check gives another verdict than before for a spec that holds
  an identifier inside a processing instruction. None of the spec files at hand
  holds one.
- An edit reads its result once more than ADR-0025 described, and a read of an
  element's text parses that text. The times are measured in the build.

### Not part of this

These were seen in the same read and are recorded as matters of their own:

- the parser does not resolve character references, so the typed model shows
  them as written and the integrity check compares identifiers as written;
- a top-level section that a document does not have, such as a trace section,
  cannot be added by naming a place;
- the parser's own limits apply to every edit: a document with more than a
  thousand entity references, or a processing instruction that holds one
  apostrophe, does not parse;
- a document whose lines end with a carriage return alone gets line feeds in
  what is added.

## Supersession

None. ADR-0025 stands as amended above.
