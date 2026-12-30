import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        ignores: [
            'dist/**',
            'node_modules/**',
            'scripts/**/*.min.js',
            'peerweb.js',
            'peerweb.min.js',
            'peerweb-sw.js',
            'types.d.ts',
            'examples/**',
            'coverage/**',
            'test-results/**'
        ]
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['src/**/*.ts', 'tests/**/*.ts'],
        languageOptions: {
            globals: {
                console: 'readonly',
                URL: 'readonly',
                URLSearchParams: 'readonly',
                TextEncoder: 'readonly',
                TextDecoder: 'readonly',
                DOMParser: 'readonly',
                indexedDB: 'readonly',
                location: 'readonly',
                history: 'readonly',
                navigator: 'readonly',
                document: 'readonly',
                window: 'readonly',
                self: 'readonly',
                crypto: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                ServiceWorkerRegistration: 'readonly'
            }
        },
        rules: { '@typescript-eslint/no-unused-vars': 'off' }
    },
    {
        files: ['scripts/*.mjs', '*.config.*'],
        languageOptions: {
            globals: {
                process: 'readonly',
                console: 'readonly',
                URL: 'readonly',
                fetch: 'readonly',
                document: 'readonly',
                navigator: 'readonly',
                setTimeout: 'readonly',
                setInterval: 'readonly',
                clearTimeout: 'readonly',
                Buffer: 'readonly',
                WebSocket: 'readonly'
            }
        }
    },
    {
        files: [],
        languageOptions: {
            globals: {
                process: 'readonly',
                console: 'readonly',
                setTimeout: 'readonly',
                setInterval: 'readonly',
                clearTimeout: 'readonly',
                Buffer: 'readonly'
            }
        }
    },
    eslintConfigPrettier
);
