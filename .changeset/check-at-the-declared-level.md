---
"@rqml/core": minor
"@rqml/cli": minor
"@rqml/mcp": minor
---

**Behaviour change:** a plain `rqml check` runs at the strictness level the project declares

`rqml init` writes a `## Strictness:` heading into `AGENTS.md`, and the editor and
agent plugins gate at that level, but `rqml check` without `--strictness` ran at
`standard` whatever the heading said. A project that declared `strict` was gated at
`strict` in the editor and at `standard` in its build, with nothing to show it.

Without `--strictness`, `rqml check` now uses the nearest `AGENTS.md` that declares a
level, looking in the spec's directory and then in each parent directory as far as
the repository boundary. With `--workspace`, each spec gets the level declared for its
own directory. The MCP `rqml_check` tool does the same when `strictness` is left out.

- **Your project declares `strict` or `certified`:** a check that passed can now
  fail, on findings that level already asked for. Pass `--strictness standard` to
  keep the earlier verdict.
- **It declares `standard` or `relaxed`, or nothing:** the verdict is the same as
  before.
- **You pass `--strictness`:** nothing changes, the output included.

When the level was declared, the verdict line names the file, as in
`check fail (strict, declared in AGENTS.md)`, and the JSON report and the
`rqml_check` result carry its path in `strictnessDeclaredIn`.

**New in `@rqml/core`:** one function gives the gate's verdict. `check`, from the new
entry point `@rqml/core/check`, takes a project directory or a document's text, and a
strictness level. The CLI and the MCP server both call it, in place of a copy each of
the rules for what fails at which level. `declaredStrictness` and `resolveStrictness`
read the declared level, and `STRICTNESS_LEVELS`, `isStrictnessLevel` and
`strictnessInText` go with them.

`rqml_check` now refuses a `strictness` that is not one of the four levels. It used to
treat an unknown one like `standard`.
