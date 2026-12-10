import oracles from '@tanstack/eslint-plugin-oracles'
import tsParser from '@typescript-eslint/parser'

export default [
	{
		ignores: [
			'dist/**',
			'web/**',
			'react/**',
			'vite-plugin/**',
			'babel-plugin/**',
			'transform-core/**',
			'benchmark*.ts',
		],
	},
	{
		files: ['**/*.ts', '**/*.tsx'],
		languageOptions: { parser: tsParser },
	},
	oracles.configs.recommended,
	oracles.configs.production,
]
