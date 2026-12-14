const js = require('@eslint/js');
const globals = require('globals');

const sourceTypeAndGlobals = (sourceType, languageGlobals) => ({
  languageOptions: {
    ecmaVersion: 'latest',
    sourceType,
    globals: languageGlobals,
  },
});

module.exports = [
  {
    ignores: ['**/node_modules/**', 'npm-cache/**', 'payroll/js/vendor/**'],
  },
  js.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    files: [
      'eslint.config.cjs',
      'inventory/playwright.config.js',
      'inventory/tailwind.config.js',
      'tools/**/*.js',
      'inventory/tools/**/*.js',
      'scripts/**/*.mjs',
    ],
    ...sourceTypeAndGlobals('module', { ...globals.node }),
  },
  {
    files: ['inventory/tests/**/*.js'],
    ...sourceTypeAndGlobals('commonjs', { ...globals.node, ...globals.browser }),
  },
  {
    files: ['tests/**/*.js'],
    ...sourceTypeAndGlobals('commonjs', { ...globals.node }),
  },
  {
    files: ['inventory/js/**/*.js'],
    ...sourceTypeAndGlobals('script', { ...globals.browser }),
  },
  {
    files: ['pegawai/js/**/*.js', 'payroll/js/**/*.js', 'payroll/js/**/*.mjs'],
    ...sourceTypeAndGlobals('module', { ...globals.browser }),
    rules: {
      'no-useless-escape': 'off',
    },
  },
  {
    files: ['payroll/tests/**/*.mjs'],
    ...sourceTypeAndGlobals('module', { ...globals.node }),
  },
  {
    files: ['shared/**/*.js'],
    ...sourceTypeAndGlobals('module', { ...globals.browser }),
  },
  {
    files: ['Pesanan/js/**/*.js'],
    ...sourceTypeAndGlobals('script', {
      ...globals.browser,
      supabase: 'readonly',
      html2canvas: 'readonly',
    }),
    rules: {
      'no-useless-escape': 'off',
      'no-unreachable': 'off',
      'no-unused-vars': [
        'error',
        { vars: 'local', args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },
  {
    files: [
      'sw.js',
      'payroll/sw.js',
      'pegawai/sw.js',
      'Pesanan/sw.js',
      'inventory/service-worker.js',
    ],
    ...sourceTypeAndGlobals('script', { ...globals.serviceworker, ...globals.browser }),
  },
];
