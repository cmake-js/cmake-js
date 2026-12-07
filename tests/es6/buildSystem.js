'use strict'

const { describe, it, before, after } = require('node:test')
const assert = require('assert')
const lib = require('../../')
const locateNAN = require('../../lib/locateNAN')
const CMake = lib.CMake
const path = require('path')
const log = require('../../lib/logger')
const testRunner = require('./testRunner')
const testCases = require('./testCases')

const BUILD_TIMEOUT = 5 * 60 * 1000

describe('BuildSystem', function () {
	before(function () {
		if (process.env.UT_LOG_LEVEL) {
			log.level = process.env.UT_LOG_LEVEL
		}
		locateNAN.__projectRoot = path.resolve(path.join(__dirname, '../../'))
	})

	after(function () {
		locateNAN.__projectRoot = undefined
	})

	describe('Build with various options', function () {
		testRunner.runCase(testCases.buildPrototypeWithDirectoryOption)
	})

	it('should provide list of generators', { timeout: BUILD_TIMEOUT }, async function () {
		const gens = await CMake.getGenerators()
		assert(Array.isArray(gens))
		assert(gens.length > 0)
		assert.equal(
			gens.filter(function (g) {
				return g.length
			}).length,
			gens.length,
		)
	})

	it('should rebuild prototype if cwd is the source directory', { timeout: BUILD_TIMEOUT }, async function () {
		await testCases.buildPrototype2WithCWD()
	})

	it('should build prototpye with nodeapi', { timeout: BUILD_TIMEOUT }, async function () {
		await testCases.buildPrototypeNapi()
	})

	it('should run with old GNU compilers', { timeout: BUILD_TIMEOUT }, async function () {
		await testCases.shouldConfigurePreC11Properly()
	})

	it('should configure with custom option', { timeout: BUILD_TIMEOUT }, async function () {
		await testCases.configureWithCustomOptions()
	})

	it('should match the V8 ABI of the runtime', { timeout: BUILD_TIMEOUT }, async function () {
		await testCases.shouldMatchV8Abi()
	})

	it('should forward extra arguments to CMake', { timeout: BUILD_TIMEOUT }, async function () {
		await testCases.shouldForwardExtraCMakeArgs()
	})
})
