const { fixupConfigRules } = require('@eslint/compat');
const js = require('@eslint/js');
const ts = require('@typescript-eslint/eslint-plugin');
const parser = require('@typescript-eslint/parser');
const prettier = require('eslint-config-prettier/flat');
const { defineConfig, globalIgnores } = require('eslint/config');
const imports = require('eslint-plugin-import');
const jest = require('eslint-plugin-jest');
const globals = require('globals');

module.exports = defineConfig([
  globalIgnores([
    'dist/**',
    'coverage/**',
    'reports/mutation/**',
    '**/*.d.ts',
    'src/main/public/**',
    'src/main/types/**',
    'src/main/views/govuk/**',
    'src/test/config.ts',
    '**/*.js',
    '.pnp.*',
    '.yarn/**',
  ]),
  {
    files: ['**/*.ts'],
    extends: [
      js.configs.recommended,
      fixupConfigRules([imports.flatConfigs.recommended, imports.flatConfigs.typescript]),
      ts.configs['flat/recommended'],
      jest.configs['flat/recommended'],
      prettier,
    ],
    languageOptions: {
      parser,
      ecmaVersion: 2018,
      sourceType: 'module',
      parserOptions: {
        project: './tsconfig.eslint.json',
        tsconfigRootDir: __dirname,
      },
      globals: { ...globals.browser, ...globals.node, Atomics: 'readonly', SharedArrayBuffer: 'readonly' },
    },
    rules: {
      '@typescript-eslint/array-type': 'error',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-shadow': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          ignoreRestSiblings: true,
          argsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-require-imports': 'off',
      curly: 'error',
      eqeqeq: 'error',
      'import/no-duplicates': 'error',
      'import/no-named-as-default': 'error',
      'import/order': [
        'error',
        {
          alphabetize: {
            caseInsensitive: false,
            order: 'asc',
          },
          'newlines-between': 'always',
        },
      ],
      'jest/prefer-to-have-length': 'error',
      'jest/valid-expect': 'off',
      'linebreak-style': ['error', 'unix'],
      'no-console': 'warn',
      'no-prototype-builtins': 'off',
      'no-return-await': 'error',
      'no-unneeded-ternary': [
        'error',
        {
          defaultAssignment: false,
        },
      ],
      'object-curly-spacing': ['error', 'always'],
      'object-shorthand': ['error', 'properties'],
      quotes: [
        'error',
        'single',
        {
          allowTemplateLiterals: false,
          avoidEscape: true,
        },
      ],
      semi: ['error', 'always'],
      'sort-imports': [
        'error',
        {
          allowSeparatedGroups: false,
          ignoreCase: false,
          ignoreDeclarationSort: true,
          ignoreMemberSort: false,
        },
      ],
    },
  },
]);
