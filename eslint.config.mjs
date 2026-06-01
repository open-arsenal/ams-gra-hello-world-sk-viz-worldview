import js from '@eslint/js';
import globals from 'globals';

/**
 * ESLint flat config for the browser-based client source.
 */
export default [
  {
    ignores: ['dist/**'],
  },
  {
    files: ['src/**/*.js'],
    ...js.configs.recommended,
    languageOptions: {
      sourceType: 'module',
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
];
