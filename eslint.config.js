import js from '@eslint/js'
import globals from 'globals'
// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from 'eslint-plugin-storybook'

import tsPlugin from '@typescript-eslint/eslint-plugin'
import unusedImports from 'eslint-plugin-unused-imports'
import reactHooks from 'eslint-plugin-react-hooks'

// Generated artifacts and the Leyline submodule stay outside the lint surface.
const ignored = [
  'leyline/**',
  'node_modules/**',
  'dist/**',
  'server/build/**',
  'browser-engine/build/**',
  'client/public/browser-engine/**',
  'test-results/**',
  'playwright-report/**',
  'storybook-static/**',
  'client/src/engine/generated/**',
  '**/*.module.css.d.ts',
]

const unusedVarsOptions = {
  vars: 'all',
  varsIgnorePattern: '^_',
  args: 'after-used',
  argsIgnorePattern: '^_',
  caughtErrors: 'all',
  caughtErrorsIgnorePattern: '^_',
}

const authored = ['**/*.{js,mjs,cjs,ts,mts,cts,tsx}']

export default [
  { ignores: ignored },
  {
    files: [
      'eslint.config.js',
      '*.config.{js,mjs,cjs}',
      'client/tools/**/*.{js,mjs,cjs}',
      'browser-engine/tools/**/*.{js,mjs,cjs}',
      'content/tools/**/*.{js,mjs,cjs}',
      'tools/**/*.{js,mjs,cjs}',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['client/public/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  js.configs.recommended,
  ...tsPlugin.configs['flat/recommended'],
  {
    files: authored,
    plugins: { 'unused-imports': unusedImports },
    rules: {
      'unused-imports/no-unused-imports': 'error',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', unusedVarsOptions],
      // Explicit `any` cleanup is a later ratchet.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-empty-object-type': [
        'error',
        { allowInterfaces: 'with-single-extends' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      curly: 'error',
      // `== null` intentionally matches `undefined`; keep that idiom.
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'object-shorthand': 'error',
      'prefer-const': 'error',
    },
  },
  {
    // Type-aware correctness rules run only where the parser can resolve a
    // project: the app, the end-to-end suite, and the browser driver each have
    // their own tsconfig.
    files: ['client/src/**/*.{ts,tsx}', 'e2e/**/*.ts', 'tools/browser-driver/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/only-throw-error': 'error',
    },
  },
  {
    // Only the two classic hook rules. The plugin's `recommended` set also
    // carries the React Compiler rules, which are a separate decision — this app
    // does not run the compiler.
    files: ['client/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  ...storybook.configs['flat/recommended'],
  {
    // The UI reads the engine's view surface (view and prompt types, constants, labels), not the
    // protocol tables, legal-action derivation or view builders behind it.
    files: [
      'client/src/features/**/*.{ts,tsx}',
      'client/src/shared/**/*.{ts,tsx}',
      'client/src/app/**/*.{ts,tsx}',
      'client/src/shell/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@engine/state/gre-tables',
                '@engine/state/gre-legal-actions',
                '@engine/state/gre-candidates',
                '@engine/state/gre-card-view',
              ],
              message:
                'UI code imports the engine view surface (gre-view-types, gre-prompt-types, @engine/generated/gre, gre-labels), not protocol internals.',
            },
          ],
        },
      ],
    },
  },
  {
    // Blocked or full browser storage throws; `@shared/browser-storage` keeps the page working.
    files: ['client/src/**/*.{ts,tsx}'],
    ignores: [
      'client/src/**/*.test.{ts,tsx}',
      'client/src/**/*.stories.tsx',
      'client/src/shared/browser-storage.ts',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'Use localStore from @shared/browser-storage.' },
        { name: 'sessionStorage', message: 'Use sessionStore from @shared/browser-storage.' },
      ],
      'no-restricted-properties': [
        'error',
        ...['window', 'globalThis', 'self'].flatMap((object) => [
          {
            object,
            property: 'localStorage',
            message: 'Use localStore from @shared/browser-storage.',
          },
          {
            object,
            property: 'sessionStorage',
            message: 'Use sessionStore from @shared/browser-storage.',
          },
        ]),
      ],
    },
  },
]
