// Lint for GNOME Shell's JavaScript (GJS, ES modules).
export default [
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 2023,
            sourceType: 'module',
            globals: {
                global: 'readonly', console: 'readonly', TextDecoder: 'readonly', TextEncoder: 'readonly',
                log: 'readonly', logError: 'readonly', print: 'readonly', printerr: 'readonly',
            },
        },
        rules: {
            'no-undef': 'error',
            'no-unused-vars': ['error', {args: 'none', varsIgnorePattern: '^_'}],
            'no-unreachable': 'error',
            'no-dupe-keys': 'error',
            'no-redeclare': 'error',
            'prefer-const': 'error',
            'no-var': 'error',
            'eqeqeq': ['error', 'smart'],
        },
    },
];
