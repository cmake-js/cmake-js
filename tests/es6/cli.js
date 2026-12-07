'use strict'

const { describe, it } = require('node:test')
const assert = require('assert')
const { execFile } = require('child_process')
const path = require('path')
const { promisify } = require('util')
const headers = require('node-api-headers')

const cli = path.join(__dirname, '../../bin/cmake-js')

describe('cli', function () {
	// CMakeLists.txt files run eg `cmake-js print-cmakejs-include` and use its stdout, so logging must not go there
	it('should only print the value to stdout, and log to stderr', async function () {
		const { stdout, stderr } = await promisify(execFile)(
			process.execPath,
			[cli, 'print-cmakejs-include', '--log-level', 'verbose'],
			{ cwd: path.join(__dirname, 'prototype-napi') },
		)
		const lines = stdout.trim().split('\n')
		assert.strictEqual(lines.length, 1, 'stdout should only contain the value:\n' + stdout)
		assert.ok(lines[0].split(';').includes(headers.include_dir), lines[0])
		assert.match(stderr, /VERBOSE/)
	})
})
