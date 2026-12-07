'use strict'

const { describe, it } = require('node:test')
const assert = require('assert')
const { execFile } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { promisify } = require('util')
const headers = require('node-api-headers')
const { parseCli, formatHelp, options: cliOptions, commands } = require('../../lib/cli')
const { version } = require('../../package.json')

const cli = path.join(__dirname, '../../bin/cmake-js')
const prototypeNapi = path.join(__dirname, 'prototype-napi')

function runCli(args, opts) {
	return promisify(execFile)(process.execPath, [cli, ...args], opts)
}

describe('cli', function () {
	describe('parseCli', function () {
		it('defaults to the build command', function () {
			const result = parseCli([], {})
			assert.strictEqual(result.command, 'build')
			assert.strictEqual(result.help, false)
			assert.strictEqual(result.version, false)
			assert.strictEqual(result.logLevel, undefined)
			assert.deepStrictEqual(result.options, { cMakeOptions: {}, extraCMakeArgs: [] })
			assert.deepStrictEqual(result.warnings, [])
		})

		it('parses every option, in long and short form', function () {
			const expected = {
				directory: 'dir',
				debug: true,
				config: 'Release',
				cmakePath: '/usr/bin/cmake',
				preferMake: true,
				preferXcode: true,
				preferGnu: true,
				generator: 'Ninja',
				toolset: 'v143',
				platform: 'x64',
				target: 'tgt',
				preferClang: true,
				cCompilerPath: 'gcc',
				cppCompilerPath: 'g++',
				runtime: 'electron',
				runtimeVersion: '22.0.0',
				arch: 'arm64',
				parallel: 4,
				silent: true,
				out: 'out',
				cacheDir: '/cache',
				cMakeOptions: {},
				extraCMakeArgs: [],
			}
			const long = parseCli(
				[
					'rebuild',
					'--directory=dir',
					'--debug',
					'--config=Release',
					'--cmake-path=/usr/bin/cmake',
					'--prefer-make',
					'--prefer-xcode',
					'--prefer-gnu',
					'--generator=Ninja',
					'--toolset=v143',
					'--platform=x64',
					'--target=tgt',
					'--prefer-clang',
					'--cc=gcc',
					'--cxx=g++',
					'--runtime=electron',
					'--runtime-version=22.0.0',
					'--arch=arm64',
					'--parallel=4',
					'--silent',
					'--out=out',
					'--cache-dir=/cache',
					'--log-level=verbose',
				],
				{},
			)
			assert.strictEqual(long.command, 'rebuild')
			assert.strictEqual(long.logLevel, 'verbose')
			assert.deepStrictEqual(long.options, expected)

			const short = parseCli(
				// prettier-ignore
				['rebuild', '-d', 'dir', '-D', '-B', 'Release', '-c', '/usr/bin/cmake', '-mxg', '-G', 'Ninja', '-t', 'v143',
				'-A', 'x64', '-T', 'tgt', '-C', '--cc', 'gcc', '--cxx', 'g++', '-r', 'electron', '-v', '22.0.0', '-a', 'arm64',
				'-p', '4', '-i', '-O', 'out', '--cache-dir', '/cache', '-l', 'verbose'],
				{},
			)
			assert.strictEqual(short.command, 'rebuild')
			assert.strictEqual(short.logLevel, 'verbose')
			assert.deepStrictEqual(short.options, expected)
		})

		it('accepts camelCase and snake_case option names', function () {
			assert.strictEqual(parseCli(['--cacheDir', '/c'], {}).options.cacheDir, '/c')
			assert.strictEqual(parseCli(['--cache_dir', '/c'], {}).options.cacheDir, '/c')
			assert.strictEqual(parseCli(['--cmakePath', '/x'], {}).options.cmakePath, '/x')
			assert.strictEqual(parseCli(['--runtime_version', '1.2.3'], {}).options.runtimeVersion, '1.2.3')
		})

		it('accepts the different forms of short options with values', function () {
			assert.strictEqual(parseCli(['-G', 'Ninja'], {}).options.generator, 'Ninja')
			assert.strictEqual(parseCli(['-GNinja'], {}).options.generator, 'Ninja')
			assert.strictEqual(parseCli(['-G=Ninja'], {}).options.generator, 'Ninja')
			assert.strictEqual(parseCli(['-DG', 'Ninja'], {}).options.generator, 'Ninja')
			assert.strictEqual(parseCli(['-p8'], {}).options.parallel, 8)
		})

		it('uses the last value of a repeated option', function () {
			assert.strictEqual(parseCli(['-G', 'Ninja', '--generator', 'Make'], {}).options.generator, 'Make')
		})

		it('accepts values for flags', function () {
			assert.strictEqual(parseCli(['--debug=false'], {}).options.debug, false)
			assert.strictEqual(parseCli(['--debug=true'], {}).options.debug, true)
			assert.strictEqual(parseCli(['--no-debug'], {}).options.debug, false)

			const separate = parseCli(['-D', 'false', 'rebuild'], {})
			assert.strictEqual(separate.options.debug, false)
			assert.strictEqual(separate.command, 'rebuild')

			assert.throws(() => parseCli(['--debug=yes'], {}), /--debug is a flag/)
		})

		it('rejects a missing value', function () {
			assert.throws(() => parseCli(['-G'], {}), /-G requires a value/)
			assert.throws(() => parseCli(['-G', '--debug'], {}), /-G requires a value/)
			assert.throws(() => parseCli(['--generator', '-D'], {}), /--generator requires a value/)
			assert.strictEqual(parseCli(['--generator=-D'], {}).options.generator, '-D')
		})

		it('validates parallel', function () {
			assert.strictEqual(parseCli(['-p', '16'], {}).options.parallel, 16)
			for (const value of ['0', '-1', '1.5', 'abc', '']) {
				assert.throws(() => parseCli(['--parallel=' + value], {}), /positive whole number/, value)
			}
		})

		it('validates the log level', function () {
			assert.strictEqual(parseCli(['-l', 'silly'], {}).logLevel, 'silly')
			assert.throws(() => parseCli(['-l', 'loud'], {}), /must be one of/)
		})

		it('rejects unknown options', function () {
			assert.throws(() => parseCli(['--bogus'], {}), /Unknown option: --bogus/)
			assert.throws(() => parseCli(['--bogus=1'], {}), /Unknown option: --bogus/)
			assert.throws(() => parseCli(['-Z'], {}), /Unknown option: -Z/)
			assert.throws(() => parseCli(['--no-generator'], {}), /Unknown option: --no-generator/)
		})

		it('rejects unknown commands', function () {
			assert.throws(() => parseCli(['bogus'], {}), /Unknown command: bogus/)
		})

		it('parses CMake variables', function () {
			const result = parseCli(['--CDFOO=bar', '--CD', 'BAZ=a=b', '--CD=EMPTY=', '--CDlower=1'], {})
			assert.deepStrictEqual(result.options.cMakeOptions, { FOO: 'bar', BAZ: 'a=b', EMPTY: '', lower: '1' })

			assert.throws(() => parseCli(['--CDFOO'], {}), /--CDFOO must be in the form/)
			assert.throws(() => parseCli(['--CD', '=x'], {}), /--CD must be in the form/)
			assert.throws(() => parseCli(['--CD', 'FOO'], {}), /--CD must be in the form/)
		})

		it('passes the remaining arguments to CMake', function () {
			const result = parseCli(['build', '-D', 'foo', '123', '--', '--CDX=1', '-G', 'x'], {})
			assert.strictEqual(result.command, 'build')
			assert.strictEqual(result.options.debug, true)
			assert.deepStrictEqual(result.options.extraCMakeArgs, ['foo', '123', '--CDX=1', '-G', 'x'])
			assert.deepStrictEqual(result.options.cMakeOptions, {})
		})

		it('parses help and version', function () {
			assert.strictEqual(parseCli(['--help'], {}).help, true)
			assert.strictEqual(parseCli(['-h'], {}).help, true)
			// An unknown command doesn't matter when showing help
			assert.strictEqual(parseCli(['bogus', '-h'], {}).help, true)
			assert.strictEqual(parseCli(['--version'], {}).version, true)
			// -v is --runtime-version
			assert.strictEqual(parseCli(['-v', '1.2.3'], {}).version, false)
		})

		describe('npm config', function () {
			it('applies cmake_js_ options', function () {
				const result = parseCli([], {
					cmake_js_G: 'Ninja',
					cmake_js_debug: true,
					'cmake_js_runtime-version': '1.2.3',
					cmake_js_cache_dir: '/c',
					cmake_js_p: '4',
					cmake_js_l: 'verbose',
					cmake_FOO: 'not a cmake-js option',
					other: 'ignored',
				})
				assert.strictEqual(result.command, 'build')
				assert.strictEqual(result.logLevel, 'verbose')
				assert.deepStrictEqual(result.options, {
					generator: 'Ninja',
					debug: true,
					runtimeVersion: '1.2.3',
					cacheDir: '/c',
					parallel: 4,
					cMakeOptions: {},
					extraCMakeArgs: [],
				})
				assert.deepStrictEqual(result.warnings, [])
			})

			it('parses flags', function () {
				assert.strictEqual(parseCli([], { cmake_js_debug: false }).options.debug, false)
				assert.strictEqual(parseCli([], { cmake_js_debug: 'false' }).options.debug, false)
				assert.strictEqual(parseCli([], { cmake_js_debug: 'true' }).options.debug, true)
				assert.strictEqual(parseCli([], { cmake_js_D: true }).options.debug, true)
				// `cmake_js_debug=` in an .npmrc
				assert.strictEqual(parseCli([], { cmake_js_debug: '' }).options.debug, true)
			})

			it('ignores empty values', function () {
				assert.strictEqual(parseCli([], { cmake_js_G: '' }).options.generator, undefined)
				// `cmake_js_G` with no value in an .npmrc
				assert.strictEqual(parseCli([], { cmake_js_G: true }).options.generator, undefined)
			})

			it('is overridden by the command line', function () {
				const result = parseCli(['-G', 'Make', '--no-debug'], { cmake_js_G: 'Ninja', cmake_js_debug: true })
				assert.strictEqual(result.options.generator, 'Make')
				assert.strictEqual(result.options.debug, false)
			})

			it('warns about invalid options rather than failing', function () {
				const result = parseCli([], {
					cmake_js_bogus: '1',
					cmake_js_help: true,
					cmake_js_debug: 'maybe',
					cmake_js_parallel: 'lots',
					cmake_js_G: 'Ninja',
				})
				assert.strictEqual(result.help, false)
				assert.deepStrictEqual(result.options, { generator: 'Ninja', cMakeOptions: {}, extraCMakeArgs: [] })
				assert.deepStrictEqual(result.warnings, [
					'Ignoring unknown npm config option: cmake_js_bogus',
					'Ignoring unknown npm config option: cmake_js_help',
					"npm config cmake_js_debug is a flag, it does not take the value 'maybe', ignoring it",
					"npm config cmake_js_parallel must be a positive whole number, not 'lots', ignoring it",
				])
			})
		})
	})

	describe('formatHelp', function () {
		it('lists every command and option', function () {
			const help = formatHelp('1.2.3')
			assert.match(help, /^CMake\.js 1\.2\.3\n/)
			for (const command of commands) {
				assert.match(help, new RegExp(`^  ${command.name} `, 'm'), command.name)
			}
			for (const option of cliOptions) {
				assert.ok(help.includes(`--${option.name}`), option.name)
				if (option.short) assert.ok(help.includes(`-${option.short}, --${option.name}`), option.name)
			}
			for (const line of help.split('\n')) {
				assert.ok(line.length <= 80, line)
			}
		})
	})

	describe('bin', function () {
		// CMakeLists.txt files run eg `cmake-js print-cmakejs-include` and use its stdout, so logging must not go there
		it('should only print the value to stdout, and log to stderr', async function () {
			const { stdout, stderr } = await runCli(['print-cmakejs-include', '--log-level', 'verbose'], {
				cwd: prototypeNapi,
			})
			const lines = stdout.trim().split('\n')
			assert.strictEqual(lines.length, 1, 'stdout should only contain the value:\n' + stdout)
			assert.ok(lines[0].split(';').includes(headers.include_dir), lines[0])
			assert.match(stderr, /VERBOSE/)
		})

		it('prints help', async function () {
			const { stdout } = await runCli(['--help'])
			assert.strictEqual(stdout, formatHelp(version) + '\n')
		})

		it('prints the version', async function () {
			const { stdout } = await runCli(['--version'])
			assert.strictEqual(stdout, version + '\n')
		})

		it('fails on invalid arguments', async function () {
			await assert.rejects(runCli(['--bogus']), (e) => {
				assert.strictEqual(e.code, 1)
				assert.strictEqual(e.stdout, '')
				assert.match(e.stderr, /^cmake-js: Unknown option: --bogus\n/)
				return true
			})
			await assert.rejects(runCli(['bogus']), (e) => {
				assert.strictEqual(e.code, 1)
				assert.match(e.stderr, /^cmake-js: Unknown command: bogus\n/)
				return true
			})
		})

		it('applies the arguments and the .npmrc', async function () {
			const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cmake-js-cli-test-')))
			try {
				fs.writeFileSync(
					path.join(dir, '.npmrc'),
					'cmake_js_G=Unix Makefiles\ncmake_js_debug=true\ncmake_js_bogus=1\ncmake_FROM_NPMRC=1\n',
				)
				const { stdout, stderr } = await runCli(
					['print-configure', '-d', prototypeNapi, '--CDFOO=bar', '--CD', 'BAZ=1', '--', '-Wdev'],
					{ cwd: dir, env: { ...process.env, HOME: dir, USERPROFILE: dir, INIT_CWD: dir } },
				)
				assert.match(stdout, /'-G',\s+'Unix Makefiles'/)
				assert.match(stdout, /'-DCMAKE_BUILD_TYPE=Debug'/)
				assert.match(stdout, /'-DFOO=bar'/)
				assert.match(stdout, /'-DBAZ=1'/)
				assert.match(stdout, /'-DFROM_NPMRC=1'/)
				assert.match(stdout, /'-Wdev'\s*\]/)
				assert.match(stderr, /Ignoring unknown npm config option: cmake_js_bogus/)
			} finally {
				fs.rmSync(dir, { recursive: true, force: true })
			}
		})

		it('passes parallel to the build command', async function () {
			const { stdout } = await runCli(['print-build', '-d', prototypeNapi, '-p', '3'])
			assert.match(stdout, /'--parallel',\s+3/)
		})
	})
})
