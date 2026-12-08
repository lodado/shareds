---
'@lodado/eslint-config': major
'@lodado/eslint-plugin-local-rules': minor
---

This is a major release of `@lodado/eslint-config`, as 2.0.0 was: presets a repo already has on report new errors, and two warnings now fail the lint.

Two local rules fail the lint instead of warning: `require-effect-annotation` and `no-complex-ternary`. A warning does not fail a run, so it was printed on every run and never fixed; `no-complex-ternary` alone was 1,096 of 5,905 CLI rows in a 30-day sample.

`no-complex-ternary` now reports a condition that combines two or more logical operators or optional chains. One operator or one optional chain (`a && b ? x : y`, `user?.name ? x : y`) passes: that was 80% of what the wider rule reported in consumer code (160 of 201 hits in 2,089 files), and none of it was rewritten. Operators inside a callback in the condition (`items.some((item) => item.a || item.b) ? x : y`) are not counted: the callback is read where it is written.

Upgrading a repo with existing violations: record them once, then only new ones fail.

```bash
npx eslint . --suppress-rule @lodado/local-rules/require-effect-annotation --suppress-rule @lodado/local-rules/no-complex-ternary
```
