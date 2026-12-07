'use strict'

const { it } = require('node:test')
const lib = require('../../')
const environment = lib.environment
const log = require('../../lib/logger')
const util = require('util')

// Per test, as a timeout for the whole run would be hit on slower CI runners
const BUILD_TIMEOUT = 5 * 60 * 1000

function* generateRuntimeOptions() {
	// Newer versions don't publish 32bit windows libraries
	const hasWin32Libs = (arch) => !environment.isWin || arch !== 'ia32'

	function* generateForNode(arch) {
		// Oldest:
		yield {
			runtime: 'node',
			runtimeVersion: '20.20.2',
			arch: arch,
		}

		yield {
			runtime: 'node',
			runtimeVersion: '22.22.2',
			arch: arch,
		}

		if (hasWin32Libs(arch)) {
			yield {
				runtime: 'node',
				runtimeVersion: '24.23.0',
				arch: arch,
			}

			// Current:
			yield {
				runtime: 'node',
				runtimeVersion: '26.14.0',
				arch: arch,
			}
		}
	}

	function* generateForNWJS(arch) {
		// Old style headers, not available for windows arm64
		if (!environment.isWin || arch !== 'arm64') {
			yield {
				runtime: 'nw',
				runtimeVersion: '0.64.0',
				arch: arch,
			}
		}

		// Latest:
		// The headers need a newer libstdc++ than the armv7 CI image (bookworm, gcc 12) provides,
		// and NW.js doesn't ship linux arm builds anyway
		if (!environment.isArm) {
			yield {
				runtime: 'nw',
				runtimeVersion: '0.121.0',
				arch: arch,
			}
		}
	}

	function* generateForElectron(arch) {
		yield {
			runtime: 'electron',
			runtimeVersion: '31.7.7',
			arch: arch,
		}

		if (hasWin32Libs(arch)) {
			yield {
				runtime: 'electron',
				runtimeVersion: '45.6.1',
				arch: arch,
			}
		}
	}

	function* generateForArch(arch) {
		yield* generateForNode(arch)
		yield* generateForNWJS(arch)
		yield* generateForElectron(arch)
	}

	if (environment.isWin) {
		yield* generateForArch('x64')
		if (!environment.isArm64) {
			yield* generateForArch('ia32')
		}
		yield* generateForArch('arm64')
	} else {
		yield* generateForArch()
	}

	// Actual:
	yield {}
}

function* generateOptions() {
	for (const runtimeOptions of generateRuntimeOptions()) {
		if (environment.isWin) {
			// V C++:
			yield runtimeOptions
		} else {
			// Clang, Make
			yield { ...runtimeOptions, preferClang: true, preferMake: true }

			// Clang, Ninja
			yield { ...runtimeOptions, preferClang: true }

			// g++, Make
			yield { ...runtimeOptions, preferGnu: true, preferMake: true }

			// g++, Ninja
			yield { ...runtimeOptions, preferGnu: true }

			// Default:
			yield runtimeOptions
		}
	}
}

const testRunner = {
	runCase: function (testCase, options) {
		for (const testOptions of generateOptions()) {
			const currentOptions = { ...testOptions, ...(options || {}) }
			it('should build with: ' + util.inspect(currentOptions), { timeout: BUILD_TIMEOUT }, async function () {
				log.info('TEST', 'Running case for options of: ' + util.inspect(currentOptions))
				await testCase(currentOptions)
			})
		}
	},
}

module.exports = testRunner
