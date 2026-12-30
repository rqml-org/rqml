# ADR-0025: An element edit finds its place by the one scan of the markup, and is confirmed by an ordered reading that keeps comments

- Status: Accepted
- Date: 2026-12-30
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-EDIT-ELEMENT, REQ-CORE-EDIT-REQUIREMENT, REQ-CORE-EDIT-CONFIRMED, REQ-CORE-SETSTATUS-DECLARED, REQ-CORE-API, REQ-CORE-DEPS, REQ-ENFORCE-DETERMINISM
- Related ADRs: ADR-0020 and ADR-0021 (the scan and the read-back of the status change, which this record builds on), ADR-0009 (an edit is textual), ADR-0013 (the default entry of `@rqml/core` loads no validator)
- Affected components: core (`edit/markup.ts`, new `edit/element.ts` and `edit/requirement.ts`, `parse/parse.ts`, the package's exports)

## Context

The three requirements ask the library for edits on one element named by its
identifier: add, replace and remove, with the element given as text, a read of
an element's text, and a requirement or a package given as data. Each edit
changes that element alone, and it reports success only after the result has
been read back.

What the library has today:

- **The scan** (`edit/markup.ts`, ADR-0020). It finds every opening tag that is
  markup and where its attributes lie, and it never takes text in a comment, a
  CDATA section or a processing instruction for a tag. It knows no closing tag,
  so it cannot say where an element ends or which element holds which.
- **The read-back of the status change** (ADR-0021). It compares two trees of
  the parser with entity references left as written. Those trees group the
  children of an element by name. They do not hold the order of two children
  with different names, and they hold no comment.
- **The link edits** (`edit/link.ts`). They blank out comments and then find
  their place with patterns. Nothing removes a trace edge.

An integration already carries code for these edits, written so that it could
move here: a scan of its own that knows closing tags and nesting, and the
writing of a package, a requirement and the parts of a requirement. It refuses
every document that holds a declaration, and it does not confirm its own
result; a comparison in the integration does that and stays there.

Two things about the parser matter for the design. The typed model leaves out
the content of markup that stands inside a text, and it holds no comment. So
the model cannot be the yardstick for "nothing else changed", and a requirement
cannot be rewritten whole from its data without losing what the model does not
hold.

The confirmation chosen below was tried before this record was written, on
the removal of every element that carries an identifier in the spec files at
hand. The numbers are in the Decision.

## Decision drivers

- A reported edit must be true (REQ-CORE-EDIT-CONFIRMED): what the request
  asked for happened, and nothing else that the parser reads changed.
- The confirmation must not depend on the scan being right, since the scan is
  the part that can be wrong (ADR-0021).
- One reader of positions in the library, not one for each edit.
- No new dependency, and the default entry stays free of the validator
  (REQ-CORE-DEPS, ADR-0013).
- The callers that exist: one holds a requirement as data, and it puts an
  earlier text of a requirement back, with the status that text had.

## Options considered

### How the place of an element in the text is found

1. **A parser that reports positions.** The library's parser reports none, so
   this is a second parser. What the document declares would then be decided by
   one parser and where it lies by another.
2. **Take over the integration's scan as it is.** A second scan in the library
   beside `edit/markup.ts`, with rules of its own for what a tag is, and one
   that refuses every document with a declaration.
3. **Teach the one scan closing tags and nesting (chosen).** `edit/markup.ts`
   then gives every element with where it begins and ends and what it holds.
   The status change keeps reading opening tags from the same scan.

### How success is confirmed

1. **Compare the trees that the status change compares.** They cannot show a
   package that was put after a requirement, and they cannot show a comment
   that a wrong cut took out with the element.
2. **Compare the typed model before and after.** The model leaves out comments
   and the content of markup inside a text, and it holds only the kinds of
   element it knows.
3. **Compare an ordered reading that keeps comments (chosen).** The same parser
   library, with entity references left as written, the children of every
   element in the order of the document, and each comment and CDATA section as
   a node of its own. The edit works out what this reading must be after it:
   the reading before, with the one node added, replaced or gone. The reading
   of the result must be exactly that.

### How the place of a new element is named

1. **Only as data:** a requirement into a package, a package into the
   requirements section. Every other kind of element stays a hand edit.
2. **Generally (chosen):** before or after a named element, or first or last
   in a named element or section. The edits that take data are built on it.

### How a requirement given as data is revised

1. **Write the whole requirement anew from the data.** Loses every comment in
   it and all markup inside its texts.
2. **Rewrite the parts that read differently (chosen),** and nothing else. The
   new text of the requirement is put together from the old text, with only
   those parts written anew, and is then put in place by the replace edit, so
   that it is confirmed as every replacement is.

### Where the result is checked against the schema

1. **In the edit.** The default entry would have to load the validator.
2. **By the caller (chosen),** as for the status change and the link. The edit
   runs the integrity check, which needs no validator.

## Decision

**The scan.** `edit/markup.ts` also reads closing tags and single tags, and
gives every element with the offsets of its opening tag, of its content and of
its end, and with the elements it holds. A document type declaration is passed
over as one piece of markup. Where the tags do not balance, the scan gives
nothing and the edit is refused.

**The ordered reading.** `parse/parse.ts` gets a third reading beside the two
it has: entity references as written, children in document order, comments and
CDATA sections kept. It is internal to `@rqml/core`, as the scan is.

**Every edit takes these steps.**

1. The document must parse. The named identifier must be declared exactly once
   in the ordered reading, on an element that is not a locator.
2. The scan must find exactly one element with that name and that identifier
   as it is written, and its tags must hold nothing but attributes
   (ADR-0021, step 3).
3. The text is changed in one place:
   - **remove** cuts the element out, with the lines it stood on where they
     hold nothing else;
   - **replace** puts the given text where the element stood. The given text
     must itself read as one element of the same name with the same
     identifier, and nothing beside it;
   - **add** puts a line break, the indentation and the given text at the
     place. The indentation is that of the element it is placed beside, or one
     step further in than the container where the container is empty. A step
     is the indentation of the first element inside the document's root, or
     two spaces. A container written as a single tag, or with both tags on one
     line, is opened onto lines of its own first.
   The line break is the one the document uses: a carriage return and a line
   feed where the document has one, a line feed otherwise.
4. **Read back.** The ordered reading of the result must equal the ordered
   reading before with that one node gone, replaced by the reading of the given
   text, or added at the stated place. Otherwise the edit is refused.
5. **Integrity.** The integrity check runs on both texts. The edit is refused
   where the result has a finding that the text before did not have, and the
   refusal gives those findings in the check's own words. The findings are
   compared one by one, not counted.
6. **Status.** Unless the request says that the status is stated with the text,
   the edit is refused where an identifier declared in both texts carries
   another status after than before, or where an identifier that is new carries
   a status other than `draft`.
7. A refused edit returns its reason and no text.

**The place of an add** is one of: after or before the element declared under
an identifier; first or last in the element declared under an identifier; first
or last in a section. A section is named by the element names that lead to it
from the root, such as `requirements` or `trace`, and must be one element.

**A requirement as data.**

- *Add* writes the requirement as text, with `status="draft"`, the document's
  indentation step and its line breaks, and adds it last in the named package,
  or after the last requirement that stands in no package, or after the last
  package. After the edit the parsed requirement must read as the data.
- *Revise* compares each part with the data as the parser reads it, white space
  collapsed: each attribute, the statement, the rationale, the notes, and each
  acceptance criterion. Criteria are matched in order; one that reads the same
  keeps its text, one that does not is written anew, one that the data no
  longer have is taken out with its lines, a new one is put in at its place.
  A part that the data do not have is taken out. The status attribute is never
  touched. The requirement's new text is then put in place by the replace edit.
  After it the parsed requirement must read as the data, its status aside.
- *A package* is added after the last package, or first in the requirements
  section.

**What is exported** from `@rqml/core`: `elementText`, `addElement`,
`replaceElement`, `removeElement`, `addRequirement`, `reviseRequirement`,
`addPackage`, and the types of their requests and results. A result is
`{ ok: true, xml }` or `{ ok: false, error }`, as for the status change.

**The trial.** The removal was tried as described, before the build, on every
element with an identifier in the 33 spec files at hand, some of them copies of
one another, which hold 508 comments: 7,025 removals, every one confirmed by
the ordered reading and none refused. As a control, 847 cuts that were wrong
on purpose were made in two of the files: the next element or the element that
holds it cut instead, a comment before or after cut with the element, the last
character left standing, nothing cut. All 847 were refused. The trial was of
the removal alone, and of a scan written for it; add, replace and the edits
that take data are tried in the build.

## Consequences

### Positive

- One scan gives positions for every textual edit that needs them. The
  integration's scan is not copied.
- The confirmation sees what the earlier one could not: the order of elements
  and every comment. A cut that took a neighbouring comment with it, or an
  element put at the wrong place, is refused.
- A trace edge can be removed by its identifier.
- The authoring commands of the command line and the MCP server, a later
  matter, need no code of their own for the text.

### Negative

- An edit reads the document several times: the ordered reading before and
  after, the typed model before and after, the integrity check before and
  after. The status change makes three readings and takes 0.2 to 0.3 s on the
  largest spec at hand (881 KB), so about twice that is to be expected for an
  element edit; it is measured in the build. There is no edit that takes
  several changes at once, so a caller that makes many pays for each.
- The ordered reading is a third configuration of the parser that has to be
  kept in step with the other two.
- The read-back does not see white space between elements. That the lines an
  edit adds and removes are right is tested, not confirmed at each edit.
- A document in which the scan and the parser disagree is refused, where a
  hand edit would have been possible.
- A revise compares what the parser reads. Words that stand inside markup in a
  text are not part of that, so a difference that lies only there is not seen.
  The request to write the statement and the criteria anew exists for this
  case.
- The result is not checked against the schema. An edit can return a text that
  is well-formed and breaks no reference but does not validate, such as a
  package placed after a requirement by a caller that named that place. A
  caller validates before it writes.
- An element that a trace edge names cannot be removed in one step. The caller
  removes the edges first; the refusal names them.

### Left as it is

- The status change and the link edits keep their own ways of finding their
  place. The link edits still write a line feed in every document.
- The library writes no file. The baseline of a removed link stays in the
  baseline store until a caller that owns the file takes it out.
- Commands and MCP tools for these edits, a starting spec with no example
  requirement, and an edit that takes several changes at once are not part of
  this record.

## Supersession

None. ADR-0020 and ADR-0021 stand; this record extends their scan and applies
their rule, that the parser confirms what the scan found, to whole elements.
