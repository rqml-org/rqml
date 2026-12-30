---
"@rqml/core": minor
---

**New:** the library adds, replaces and removes an element of a spec

Until now `@rqml/core` could write two things into a spec: a trace link and a
lifecycle status. Everything else an author changes (a new requirement, a reworded
statement, a removed criterion, a new package) had to be written by each tool with
its own text handling. The library now does it.

Seven functions, each a textual edit that leaves every other byte of the file as it
was, comments and hand formatting included:

- `addElement`, `replaceElement`, `removeElement` and `elementText` work on any one
  element named by its identifier, with the element given as text. A new element
  goes before or after a named element, or first or last in a named element or
  section. It is written byte for byte, on a line of its own, indented like its
  neighbour, with the line ends of the document.
- `addRequirement` and `reviseRequirement` take a requirement as data, in the shape
  of the typed model and without a status. A new requirement is written as a draft.
  A revise rewrites only the parts that read differently (an attribute's value, the
  statement, the rationale, the notes, one acceptance criterion), so a comment or
  markup inside an untouched part survives and the diff of a rewording holds only
  the words that changed. Data that read as the requirement already does return the
  document unchanged.
- `addPackage` adds a requirement package after the last one.

Each edit is confirmed before it is returned, in the way `setStatus` is since
0.10.1. It changes the element that the parsed document declares under the
identifier, never a copy in a comment, a CDATA section or a processing instruction,
in every well-formed spelling of its tag. It then reads its result back: the parsed
result must differ from the parsed input in that one element and in nothing else.
An edit is refused, with its reason and without a text, where:

- the identifier is not declared, or is declared twice;
- the result would have an integrity finding that the document did not have, such
  as a second element under one identifier, or a trace edge that names an element
  that is gone (remove the edges first);
- a replacement is another kind of element, or stands under another identifier;
- the text would change a lifecycle status: a status other than the one the element
  has, or a new element with a status other than `draft`. A status changes through
  `setStatus`. A caller that means the status in the text says so with
  `statusWithText: true`;
- the library cannot show that it reads the document as its parser does: a document
  type declaration it cannot follow, or one that stands after the first element;
- a text given holds a document type declaration, a character that XML does not
  allow, or an identifier written with a character reference;
- data hold a character that XML does not allow, or a character reference such as
  `&#8212;` in a text that is to be written. The library's parser does not resolve
  character references, so it could not tell what it had written; give the
  character itself. A part that stays as it is is not written, so a requirement
  that holds such a reference can still be revised in its other parts.

A request of the wrong shape is refused in the same way, with a reason and without
an exception.

The edits do not consult the schema. Validate a result before you write it, as with
a link or a status change. The commands and the MCP tools are unchanged; they do
not offer these edits yet.

**Fixed:** the integrity check took the text of a processing instruction for an element

A processing instruction such as `<?note id="REQ-1"?>` was read as a declaration of
`REQ-1`. A spec that declares `REQ-1` as well was reported with a duplicate
identifier, and a trace edge to an identifier that only such an instruction held
passed. `checkIntegrity`, and with it `rqml validate` and `rqml check`, now reads an
instruction as what it is: it declares nothing and names nothing.
