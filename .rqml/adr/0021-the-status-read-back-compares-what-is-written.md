# ADR-0021: The read-back of a status change compares what is written, not what is resolved

- Status: Accepted
- Date: 2026-12-30
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-SETSTATUS-DECLARED, REQ-CORE-SETSTATUS, REQ-ENFORCE-DETERMINISM
- Related ADRs: ADR-0020 (amended here in steps 3 to 5), ADR-0009 (the status change is a textual edit)
- Affected components: core (`edit/status.ts`, `edit/markup.ts`, `parse/parse.ts`)

## Context

ADR-0020 decided that a status change finds the element by one scan of the
markup and reads its result back by comparing the parser's trees of the text
before and after. An independent read of the build that followed found four
things. Each was reproduced.

- **A success that was not true.** A document may carry a document type
  declaration that declares entities of its own, and the parser resolves them.
  The scan does not know such a declaration, so text inside it can look like a
  tag. In a document whose requirement wrote its status through an entity that
  was declared twice, the scan took text in the declaration for the opening tag.
  Replacing its "status value" deleted the later of the two declarations, the
  parser then read `approved` in the requirement, and the two trees differed in
  exactly that status. Success was returned, and the requirement's own tag was
  untouched. The result did not validate, so `rqml approve` would have written
  nothing; another caller of the library would have been given the success.
- **A valid spelling that was refused.** An id written with white space around
  it (`id=" REQ-A "`) is valid, since the schema's id type is a token, and the
  parser trims it. The scan compared the untrimmed text and found no tag.
- **A tag that is not well-formed but parses.** The parser lets through a tag
  that holds a bare quoted string or an attribute without a value. In such a tag
  the scan read an attribute inside the bare string, and the status was added
  there.
- **A sentence in ADR-0020 that is not exact.** It says the parser does not
  resolve a numeric character reference in an attribute value. The parser
  resolves the numeric references of the five predefined characters (such as
  `&#62;` for ">") and no other.

## Decision drivers

- A reported approval must be true (REQ-CORE-SETSTATUS-DECLARED): the named
  element carries the status, and no other byte changed.
- The read-back is what stands behind that. It must not depend on the scan
  being right, since the scan is the part that can be wrong.
- Every well-formed spelling of the opening tag is found.
- No list of cases that grows with each report.

## Options considered

### How the read-back is kept from being misled

1. **Refuse every document that carries a document type declaration.** Certain
   and small, and no spec at hand carries one. But it refuses plainly written
   tags because of a construct the format allows.
2. **Teach the scan the document type declaration.** The scan would then have
   to agree with the parser's reading of a declaration on every input, and that
   reading is lax. Where the two disagree, the fault is back.
3. **Compare trees in which entity references are left as written (chosen).**
   In such a tree the value of an attribute is decided by the text of its own
   tag and by nothing else. A difference at the element's status therefore
   means that the change lies in that element's opening tag. A change that
   lands in a declaration, or anywhere else outside the tree, leaves the two
   trees equal and is refused.

### How a tag is matched to the declared element

1. **By the resolved id.** The scan would have to resolve references as the
   parser does, the document's own entities included.
2. **By the id as it is written (chosen).** The element's id is read from the
   as-written tree, and the scan compares the text between the quotes, trimmed
   as the parser trims it. No table of references is needed, and an id written
   with white space or through an entity is found.

### A tag that holds more than attributes

1. **Change it as the scan reads it.** The scan's reading of such a tag is not
   to be relied on.
2. **Refuse it (chosen),** and say that the tag holds more than `name="value"`
   attributes. Such a tag is not well-formed XML and fails validation anyway.

## Decision

ADR-0020 stands, with its steps 3 to 5 made exact:

- **Step 3.** The opening tag is matched by the element's id as it is written
  (the text between the quotes, trimmed). There must be exactly one such tag,
  and after its name it must hold nothing but attributes, each a name, an
  equals sign and a quoted value, each after white space, and no name twice.
  Otherwise the change is refused.
- **Step 4.** The previous status that is reported is the one the parsed
  document declared, as the requirement says. Where the status is written
  plainly this is the value that stood in the tag.
- **Step 5.** The trees that are compared are the parser's trees with entity
  references left as written. They must differ in exactly one place, the status
  of the declared element, holding the requested value.

`parseTree(xml, "as-written")` in `parse/parse.ts` gives that tree: the same
parser and options, with the resolving of references switched off. It is
internal to `@rqml/core`, as the scan is.

Built this way, the change was run in memory on every element that may carry a
status in the 31 spec files at hand: 3,457 changes, each confirmed by the
read-back, and none refused. The document from the independent read is changed
in the requirement's own tag, with its declaration byte for byte as it was. A
valid document in which the scan alone would change the wrong text is refused
by the read-back. Both are tests now.

## Consequences

### Positive

- The fault is closed by what the comparison looks at, not by a case added to
  the scan. Whatever the scan takes for the tag, a change outside the element's
  own opening tag cannot be reported as success.
- A document with a document type declaration and plainly written tags is
  changed as any other.
- An id written with white space around it, or through an entity of the
  document's own, is found.

### Negative

- A status that was written through an entity is replaced by the plain value:
  `status="&st;"` becomes `status="approved"`. The reference is gone from that
  tag; the declaration is untouched.
- A document in which the text of an entity reads as the same opening tag as
  the declared one (the same element name and the same id as written) is
  refused: the scan finds two tags and cannot tell them apart.
- A tag that holds more than attributes is refused, where the first build
  changed it.
- One more run of the parser for each change (three trees where there were
  two). One change on the largest spec at hand (878 KB) takes about 0.2 to
  0.3 s of processor time.

## Supersession

Amends ADR-0020 in steps 3 to 5 of its decision, as set out above, and corrects
its sentence on numeric character references (see Context). ADR-0020 otherwise
stands.
