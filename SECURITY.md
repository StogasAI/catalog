# Security Policy

[Report a vulnerability privately](https://github.com/StogasAI/catalog/security/advisories/new) on
GitHub. Do not report it in a public issue.

Name the record or the code, and the steps that show the problem. Only the newest release receives
fixes.

We reply there. When a fix is released, we publish an advisory, which names you if you want. Please
wait for it, or for 90 days, before you publish the vulnerability yourself.

Catalog releases are data, never executable configuration. The gateway loads only releases that
Stogas's signed evidence approves, and verifies their content digest, monotonically increasing
sequence, bounded response size, and semantic invariants before atomic activation. A route may
describe its endpoint, but the catalog cannot configure network hosts, credentials,
authentication, or request transformations, which the gateway's own code sets.
