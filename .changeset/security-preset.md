---
'@lodado/eslint-config': major
---

New opt-in preset `@lodado/eslint-config/security`. The security checks sat in `quality`, `ai` and `design`, so a repo that wanted path-traversal or SSRF checks had to take the design-token rules with them. The preset gathers them and adds two kinds no preset reported:

- a string reaching a DOM sink (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`): `eslint-plugin-no-unsanitized`. `DOMPurify.sanitize(...)` and `sanitizeHtml(...)` pass, and test files are left alone.
- a literal shaped like a provider key, whatever holds it: `eslint-plugin-no-secrets`, with its entropy check off (58 reports in 2,089 files of consumer code, nearly all long identifiers) and key prefixes for Stripe, GitHub, Google, npm and model providers added.

It needs four optional peers and goes after `quality`:

```bash
pnpm add -D @deslint/eslint-plugin eslint-plugin-ai-guard eslint-plugin-no-secrets eslint-plugin-no-unsanitized
```

**`design` no longer turns on the twelve deslint security rules** (`no-leaked-env-on-client`, `no-server-only-in-client`, `no-leaked-stack-trace`, `no-disabled-tls`, `no-unsafe-mass-assignment`, `no-shell-injection`, `no-path-traversal`, `no-ssrf`, `safe-redirect`, `require-jwt-expiry`, `no-unvalidated-input`, `no-hardcoded-localhost`). A repo that relied on `design` for them adds `security`.

`next` turns `node/prefer-global/process` off. The base rule asks for `import process from 'node:process'`, and that import is a server module in a client file (`deslint/no-server-only-in-client`), so a client file reading `process.env.NEXT_PUBLIC_*` had no spelling that passed both.

`security-corpus.test.mjs` lints vulnerable snippets in both preset orders: each reports once, from one owner, and six that lint cannot judge are pinned as silent.
