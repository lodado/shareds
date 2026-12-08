/**
 * Security preset (flat) - opt-in. The security checks sat in three presets (`quality`, `ai`,
 * `design`), so a repo that wanted path-traversal or SSRF checks had to take the design-token
 * rules with them. This preset gathers them and adds the two gaps a measured corpus showed: DOM
 * sinks fed a string, and key-shaped literals. `security-corpus.test.mjs` holds that corpus and
 * the snippets lint cannot judge.
 *
 * One defect reports once, so each kind has one owner:
 * - request input reaching a sink, server code reaching the client: `@deslint/eslint-plugin`
 * - a secret held by a telling name, SQL built from strings: `eslint-plugin-ai-guard`
 * - a literal shaped like a provider key, whatever holds it: `eslint-plugin-no-secrets`
 * - `innerHTML`, `document.write` and the like fed a string: `eslint-plugin-no-unsanitized`
 * - `eval`, weak hashes, weak randomness, JWT `none`, ReDoS: `base` and `quality`, as before
 *
 * The four plugins are optional peers. Spread this preset after `quality`: it turns off the
 * SonarJS rules that the owners above replace.
 */
import { createRequire } from 'node:module'
import deslint from '@deslint/eslint-plugin'
import noSecrets from 'eslint-plugin-no-secrets'
import noUnsanitized from 'eslint-plugin-no-unsanitized'
import { CODE_FILES, TEST_FILES } from './code-files.js'

// eslint-plugin-ai-guard ships one object to `import` and another to `require`, and ESLint refuses
// a plugin name bound to two objects. `ai` requires it, so this preset does too: both can be on.
const aiGuard = createRequire(import.meta.url)('eslint-plugin-ai-guard')

/** The deslint rules this preset owns; `design` no longer turns them on. */
export const DESLINT_SECURITY = {
  // Server-only values and modules must not reach a client file or a response.
  'no-leaked-env-on-client': 'error',
  'no-server-only-in-client': 'error',
  'no-leaked-stack-trace': 'error',

  // Request input reaching a sink, or a protection switched off.
  'no-disabled-tls': 'error',
  'no-unsafe-mass-assignment': 'error',
  'no-shell-injection': 'error',
  'no-path-traversal': 'error',
  'no-ssrf': 'error',

  // Smells that need a human look.
  'safe-redirect': 'warn',
  'require-jwt-expiry': 'warn',
  'no-unvalidated-input': 'warn',
  'no-hardcoded-localhost': 'warn',
}

// Provider key shapes eslint-plugin-no-secrets does not ship. Each starts a word with a fixed
// prefix, so ordinary text and the middle of an encoded blob do not match.
const KEY_SHAPES = {
  'Stripe live key': String.raw`\b[sr]k_live_[0-9a-zA-Z]{16,}`,
  'GitHub token': String.raw`\bgh[pousr]_[0-9a-zA-Z]{36,}|\bgithub_pat_[0-9a-zA-Z_]{22,}`,
  'Google API key': String.raw`\bAIza[0-9A-Za-z_-]{35}`,
  // Named prefixes, and the older form with no prefix, told by the marker in its middle.
  'Anthropic or OpenAI key': String.raw`\bsk-(?:ant|proj|svcacct|admin)-[0-9a-zA-Z_-]{20,}|\bsk-[0-9a-zA-Z]{20}T3BlbkFJ[0-9a-zA-Z]{20}`,
  'npm token': String.raw`\bnpm_[0-9a-zA-Z]{36}`,
  'Private key': '-----BEGIN (?:ENCRYPTED )?PRIVATE KEY-----',
}

// eslint-plugin-ai-guard's no-hardcoded-secret reports a literal held by one of these names (its
// SECRET_NAME_PATTERN, 1.3.0, matched in any letter case). no-secrets skips the same names, so a
// key-shaped literal under such a name reports once; the corpus pins the two lists to each other.
// A member assignment (`config.apiKey = '...'`) still reports from both: no-secrets does not
// read the name there.
const NAMED_SECRET = 'secret|password|passwd|api[_-]?key|auth[_-]?token|access[_-]?token|private[_-]?key|encryption[_-]?key|signing[_-]?key'
// The option takes pattern text with no flags, so each letter becomes a two-case class.
const inAnyCase = (pattern) => pattern.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`)

// The entropy check of no-secrets reported 58 strings in 2,089 consumer files, nearly all of them
// long identifiers. Its alphabet has 80 characters, so no string reaches 7 bits (the most is about
// 6.3) and only the key shapes report.
const NO_STRING_REACHES = 7

// The fix for a DOM sink is a sanitizer call, and the plugin's own list knows neither of the two
// common ones. A repo whose sanitizer has another name restates the two rules with it.
const SANITIZED = { escape: { methods: ['DOMPurify.sanitize', 'sanitizeHtml'] } }

export default [
  {
    name: 'lodado/security',
    files: CODE_FILES,
    plugins: {
      'deslint': deslint.default ?? deslint,
      'ai-guard': aiGuard.default ?? aiGuard,
      'no-secrets': noSecrets.default ?? noSecrets,
      'no-unsanitized': noUnsanitized.default ?? noUnsanitized,
    },
    rules: {
      ...Object.fromEntries(Object.entries(DESLINT_SECURITY).map(([rule, severity]) => [`deslint/${rule}`, severity])),

      'ai-guard/no-hardcoded-secret': 'error',
      'ai-guard/no-sql-string-concat': 'error',
      'sonarjs/no-hardcoded-passwords': 'off', // ai-guard/no-hardcoded-secret
      'sonarjs/no-hardcoded-secrets': 'off', // ai-guard/no-hardcoded-secret
      'sonarjs/sql-queries': 'off', // ai-guard/no-sql-string-concat

      'no-secrets/no-secrets': [
        'error',
        { tolerance: NO_STRING_REACHES, additionalRegexes: KEY_SHAPES, ignoreIdentifiers: [inAnyCase(NAMED_SECRET)] },
      ],

      'no-unsanitized/property': ['error', SANITIZED],
      // The plugin also checks `import(name)`. In a bundled app that is a module path, not markup,
      // so it is left out and the rule judges DOM sinks only.
      'no-unsanitized/method': ['error', SANITIZED, { import: { properties: [] } }],
    },
  },
  {
    name: 'lodado/security/tests',
    files: TEST_FILES,
    // A test builds its page from strings it wrote itself: no input from outside reaches the sink.
    rules: {
      'no-unsanitized/property': 'off',
      'no-unsanitized/method': 'off',
    },
  },
]
