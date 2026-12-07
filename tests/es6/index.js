'use strict'
const { beforeEach, afterEach } = require('node:test')
const log = require('../../lib/logger')

// Only show the output (logging and cmake/compiler output) of failing tests.
// Set UT_VERBOSE=1 to show all output
if (!process.env.UT_VERBOSE) {
	let output = []
	beforeEach(() => {
		output = []
		log.capture = (text) => output.push(text)
	})
	afterEach((t) => {
		log.capture = null
		if (!t.passed) process.stderr.write(output.join(''))
	})
}

require('./dist')
require('./downloader')
require('./buildSystem')
require('./locateNAN')
require('./npmrc')
require('./cli')
