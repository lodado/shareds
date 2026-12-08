---
'@lodado/eslint-config': minor
---

One defect, one report, for three pairs that reported twice:

- An unused import: `sonarjs/unused-import` is off; `unused-imports/no-unused-imports` owns it.
- An unused binding: core `no-unused-vars` is off in JavaScript files, where Antfu left it on beside `unused-imports/no-unused-vars`. `sonarjs/no-dead-store` is off too, since it reported the same binding again.
- A comparison the types rule out (`value === undefined` on a `string`): `sonarjs/different-types-comparison` is off; `ts/no-unnecessary-condition` (`strict-types`) owns it.

`quality` turns on core `no-useless-assignment` (error) for a value replaced before it is read. It leaves unread bindings to the unused-vars rule and also reports a first value that every branch replaces, which `sonarjs/no-dead-store` missed, so expect a few new findings (2 in a 2,089-file sample).
