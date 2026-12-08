/**
 * Next.js preset (flat): @next/eslint-plugin-next core-web-vitals only. React, hooks and
 * a11y rules come from the sibling presets, so this preset does not depend on
 * eslint-config-next and its ESLint-9-only copies of eslint-plugin-react and jsx-a11y.
 */
const next = require('@next/eslint-plugin-next')
const { CODE_FILES, forCode } = require('./code-files')

module.exports = [
  forCode(next.configs['core-web-vitals']),
  {
    name: 'lodado/next',
    files: CODE_FILES,
    rules: {
      '@next/next/no-html-link-for-pages': 'off',
      // Certain defects, not judgement calls.
      '@next/next/no-async-client-component': 'error',
      '@next/next/no-typos': 'error',
      // Next replaces `process.env.NEXT_PUBLIC_X` where the code reads it from the global, and a
      // client file must not import `node:process` (security: deslint/no-server-only-in-client),
      // so the base rule that asks for that import had no spelling that passed both.
      'node/prefer-global/process': 'off',
    },
  },
]
