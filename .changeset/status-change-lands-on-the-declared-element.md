---
"@rqml/core": patch
"@rqml/cli": patch
"@rqml/mcp": patch
---

**Fix:** `rqml approve` could report an approval that had not happened

The status change found a requirement's opening tag with a pattern over the raw
text of the spec. Three faults followed:

- A copy of the tag that stood before the real one, inside an XML comment, a CDATA
  section or a processing instruction, took the change. The command printed
  `deprecated → approved` and exited 0, and the requirement itself stayed `draft`.
- A valid spec that writes the tag with single quotes, or with a `>` inside an
  attribute value, was refused.
- Naming an acceptance criterion wrote a `status` attribute that the schema does not
  allow. The command reported success and left a file that no longer validates.

The status change now finds the element that the parsed document declares, in every
well-formed spelling of its tag. It reports success only after it has read its
result back: the parsed result must differ from the parsed input in that one status
and in nothing else. `rqml approve` and the MCP `rqml_approve` tool write the file
only if the result validates, as `rqml link` does. The previous status they report
is the one the parsed document declared.

Two things that went through before are now refused:

- **An id that is declared twice.** The earlier version changed the first of the two
  and reported success.
- **A spec that does not validate.** Repair it first; `rqml approve` then works as
  before. `rqml link` already behaves this way.

An id that names an element without a lifecycle status, such as an acceptance
criterion, is refused with the reason. So is a tag that the parser lets through
although it is not well-formed (a bare quoted string or an attribute without a value
inside the tag).

`setStatus` in `@rqml/core` keeps its signature and gives every caller the same
guarantees. The decision is recorded in ADR-0020 and ADR-0021.
