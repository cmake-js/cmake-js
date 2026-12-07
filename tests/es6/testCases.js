'use strict'
const assert = require('assert')
const lib = require('../../')
const BuildSystem = lib.BuildSystem
const path = require('path')
const fs = require('fs/promises')

const testCases = {
	buildPrototypeWithDirectoryOption: async function (options) {
		options = {
			directory: path.resolve(path.join(__dirname, './prototype')),
			...options,
		}
		const buildSystem = new BuildSystem(options)
		await buildSystem.rebuild()
		assert.ok((await fs.stat(path.join(__dirname, 'prototype/build/Release/addon.node'))).isFile())
	},
	buildPrototype2WithCWD: async function (options) {
		const cwd = process.cwd()
		process.chdir(path.resolve(path.join(__dirname, './prototype2')))
		const buildSystem = new BuildSystem(options)
		try {
			await buildSystem.rebuild()
			assert.ok((await fs.stat(path.join(__dirname, 'prototype2/build/Release/addon2.node'))).isFile())
		} finally {
			process.chdir(cwd)
		}
	},
	buildPrototypeNapi: async function (options) {
		const cwd = process.cwd()
		process.chdir(path.resolve(path.join(__dirname, './prototype-napi')))
		const buildSystem = new BuildSystem(options)
		try {
			await buildSystem.rebuild()
			assert.ok((await fs.stat(path.join(__dirname, 'prototype-napi/build/Release/addon_napi.node'))).isFile())
		} finally {
			process.chdir(cwd)
		}
	},
	shouldConfigurePreC11Properly: async function (options) {
		options = {
			directory: path.resolve(path.join(__dirname, './prototype')),
			std: 'c++98',
			...options,
		}
		const buildSystem = new BuildSystem(options)
		if (!/visual studio/i.test(buildSystem.toolset.generator)) {
			const command = await buildSystem.getConfigureCommand()
			assert.equal(command.indexOf('-std=c++'), -1, 'c++ version still forced')
		}
	},
	configureWithCustomOptions: async function (options) {
		options = {
			directory: path.resolve(path.join(__dirname, './prototype')),
			cMakeOptions: {
				foo: 'bar',
			},
			...options,
		}
		const buildSystem = new BuildSystem(options)

		const command = await buildSystem.getConfigureCommand()
		assert.notEqual(command.indexOf('-Dfoo=bar'), -1, 'custom options added')
	},
	shouldMatchV8Abi: async function () {
		const directory = path.resolve(path.join(__dirname, './prototype'))
		const hasDefine = (command, define) => command.some((arg) => new RegExp(`[-/]D${define}\\b`).test(arg))

		// Electron is built with pointer compression and the V8 sandbox, which changes the layout of V8 objects
		const electron = await new BuildSystem({
			directory,
			runtime: 'electron',
			runtimeVersion: '45.6.1',
			arch: 'x64',
		}).getConfigureCommand()
		assert.ok(hasDefine(electron, 'V8_COMPRESS_POINTERS'), 'electron: V8_COMPRESS_POINTERS')
		assert.ok(hasDefine(electron, 'V8_31BIT_SMIS_ON_64BIT_ARCH'), 'electron: V8_31BIT_SMIS_ON_64BIT_ARCH')
		assert.ok(hasDefine(electron, 'V8_ENABLE_SANDBOX'), 'electron: V8_ENABLE_SANDBOX')

		// Node.js is not
		const node = await new BuildSystem({
			directory,
			runtime: 'node',
			runtimeVersion: '26.14.0',
			arch: 'x64',
		}).getConfigureCommand()
		assert.ok(!hasDefine(node, 'V8_COMPRESS_POINTERS'), 'node: no V8_COMPRESS_POINTERS')
		assert.ok(!hasDefine(node, 'V8_ENABLE_SANDBOX'), 'node: no V8_ENABLE_SANDBOX')
	},
	shouldForwardExtraCMakeArgs: async function (options) {
		options = {
			directory: path.resolve(path.join(__dirname, './prototype')),
			...options,
		}

		options.extraCMakeArgs = ['--debug-find-pkg=Boost', '--trace-source=FindBoost.cmake']
		const configure = await new BuildSystem(options).getConfigureCommand()
		assert.deepEqual(configure.slice(-2), options.extraCMakeArgs, 'extra CMake args appended')

		options.extraCMakeArgs = ['--', 'CMakeFiles/x.dir/y.cpp.o']
		const build = await new BuildSystem(options).getBuildCommand()
		assert.deepEqual(build.slice(-2), options.extraCMakeArgs, 'extra CMake args appended')

		options.extraCMakeArgs = ['.cache', '/tmp/jest_rs']
		const clean = await new BuildSystem(options).getCleanCommand()
		assert.deepEqual(clean.slice(-2), options.extraCMakeArgs, 'extra CMake args appended')
	},
}

module.exports = testCases
