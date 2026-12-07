'use strict'
const js = require('@eslint/js')
const globals = require('globals')
const prettier = require('eslint-config-prettier')

module.exports = [
	js.configs.recommended,
	prettier,
	{
		files: ['**/*.js', 'bin/cmake-js'],
		languageOptions: {
			ecmaVersion: 2023,
			sourceType: 'commonjs',
			globals: {
				...globals.node,
			},
		},
	},
	{
		files: ['tests/**/*.js'],
		languageOptions: {
			globals: {
				...globals.mocha,
			},
		},
	},
]
