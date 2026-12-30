---
"@rqml/schema": patch
"@rqml/core": patch
"@rqml/cli": patch
"@rqml/mcp": patch
---

**Packages name their source repository, and releases carry provenance**

Each package's manifest now names the repository and the directory it is built from.

From this release on, versions are published by the release workflow under the run's
own short-lived identity (npm trusted publishing), not with a stored token. The
registry attaches to each version a provenance statement: the repository, the
workflow and the commit it was built from. `npm audit signatures` verifies it for
anyone who installs.

Nothing changes in what the packages do.
