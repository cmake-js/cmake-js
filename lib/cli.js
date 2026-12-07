'use strict'
const util = require('util')

const logLevels = ['silly', 'verbose', 'info', 'http', 'warn', 'error']

/**
 * The commands, and how to run them on a BuildSystem
 * Commands with `print` output the value they resolve to
 */
const commands = [
	{ name: 'install', describe: 'Install Node.js distribution files if needed', run: (bs) => bs.install() },
	{ name: 'configure', describe: 'Configure CMake project', run: (bs) => bs.configure() },
	{
		name: 'print-configure',
		describe: 'Print the configuration command',
		print: (bs) => bs.getConfigureCommand(),
	},
	{
		name: 'print-cmakejs-src',
		describe: 'Print the value of the CMAKE_JS_SRC variable',
		print: (bs) => bs.getCmakeJsSrcString(),
	},
	{
		name: 'print-cmakejs-include',
		describe: 'Print the value of the CMAKE_JS_INC variable',
		print: (bs) => bs.getCmakeJsIncludeString(),
	},
	{
		name: 'print-cmakejs-lib',
		describe: 'Print the value of the CMAKE_JS_LIB variable',
		print: (bs) => bs.getCmakeJsLibString(),
	},
	{ name: 'build', describe: 'Build the project (will configure first if required)', run: (bs) => bs.build() },
	{ name: 'print-build', describe: 'Print the build command', print: (bs) => bs.getBuildCommand() },
	{ name: 'clean', describe: 'Clean the project directory', run: (bs) => bs.clean() },
	{ name: 'print-clean', describe: 'Print the clean command', print: (bs) => bs.getCleanCommand() },
	{
		name: 'reconfigure',
		describe: 'Clean the project directory then configure the project',
		run: (bs) => bs.reconfigure(),
	},
	{ name: 'rebuild', describe: 'Clean the project directory then build the project', run: (bs) => bs.rebuild() },
	{
		name: 'compile',
		describe: 'Build the project, and if build fails, try a full rebuild',
		run: (bs) => bs.compile(),
	},
]

/**
 * The options. `key` is the name of the BuildSystem option it sets
 */
const options = [
	{ name: 'help', short: 'h', type: 'boolean', describe: 'show this screen' },
	{ name: 'version', type: 'boolean', describe: 'show the version number' },
	{
		name: 'log-level',
		short: 'l',
		type: 'string',
		key: 'logLevel',
		describe: 'set log level (' + logLevels.join(', ') + '), default is info',
	},
	{
		name: 'directory',
		short: 'd',
		type: 'string',
		key: 'directory',
		describe: "specify CMake project's directory (where CMakeLists.txt located)",
	},
	{ name: 'debug', short: 'D', type: 'boolean', key: 'debug', describe: 'build debug configuration' },
	{
		name: 'config',
		short: 'B',
		type: 'string',
		key: 'config',
		describe: "specify build configuration (Debug, RelWithDebInfo, Release), will ignore '--debug' if specified",
	},
	{ name: 'cmake-path', short: 'c', type: 'string', key: 'cmakePath', describe: 'path of CMake executable' },
	{
		name: 'prefer-make',
		short: 'm',
		type: 'boolean',
		key: 'preferMake',
		describe: 'use Unix Makefiles even if Ninja is available (Posix)',
	},
	{
		name: 'prefer-xcode',
		short: 'x',
		type: 'boolean',
		key: 'preferXcode',
		describe: 'use Xcode instead of Unix Makefiles',
	},
	{
		name: 'prefer-gnu',
		short: 'g',
		type: 'boolean',
		key: 'preferGnu',
		describe: 'use GNU compiler instead of default CMake compiler, if available (Posix)',
	},
	{ name: 'generator', short: 'G', type: 'string', key: 'generator', describe: 'use specified generator' },
	{ name: 'toolset', short: 't', type: 'string', key: 'toolset', describe: 'use specified toolset' },
	{ name: 'platform', short: 'A', type: 'string', key: 'platform', describe: 'use specified platform name' },
	{ name: 'target', short: 'T', type: 'string', key: 'target', describe: 'only build the specified target' },
	{
		name: 'prefer-clang',
		short: 'C',
		type: 'boolean',
		key: 'preferClang',
		describe: 'use Clang compiler instead of default CMake compiler, if available (Posix)',
	},
	{ name: 'cc', type: 'string', key: 'cCompilerPath', describe: 'use the specified C compiler' },
	{ name: 'cxx', type: 'string', key: 'cppCompilerPath', describe: 'use the specified C++ compiler' },
	{ name: 'runtime', short: 'r', type: 'string', key: 'runtime', describe: 'the runtime to use' },
	{
		name: 'runtime-version',
		short: 'v',
		type: 'string',
		key: 'runtimeVersion',
		describe: 'the runtime version to use',
	},
	{ name: 'arch', short: 'a', type: 'string', key: 'arch', describe: 'the architecture to build in' },
	{
		name: 'parallel',
		short: 'p',
		type: 'number',
		key: 'parallel',
		describe: 'the number of threads cmake can use',
	},
	{
		name: 'CD',
		type: 'string',
		describe: 'set a CMake variable, as --CD<name>=<value> or --CD <name>=<value>',
	},
	{ name: 'silent', short: 'i', type: 'boolean', key: 'silent', describe: 'Prevents CMake.js to print to the stdio' },
	{
		name: 'out',
		short: 'O',
		type: 'string',
		key: 'out',
		describe: 'Specify the output directory to compile to, default is projectRoot/build',
	},
	{
		name: 'cache-dir',
		type: 'string',
		key: 'cacheDir',
		describe:
			'Specify the directory to cache downloaded headers and libraries in, default is the platform cache directory',
	},
]

class CliError extends Error {}

function camelCase(name) {
	return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
}

// Long options are accepted as kebab-case, camelCase or snake_case, eg --cache-dir, --cacheDir or --cache_dir
const optionsByName = new Map()
const optionsByShort = new Map()
for (const option of options) {
	for (const name of [option.name, camelCase(option.name), option.name.replace(/-/g, '_')]) {
		optionsByName.set(name, option)
	}
	if (option.short) optionsByShort.set(option.short, option)
}

function parseBoolean(value) {
	if (value === true || value === 'true' || value === '') return true
	if (value === false || value === 'false') return false
	return undefined
}

/**
 * Convert and validate the value of an option, returning the value to store
 */
function convertValue(option, value, label) {
	if (option.type === 'boolean') {
		const result = parseBoolean(value)
		if (result === undefined) {
			throw new CliError(`${label} is a flag, it does not take the value '${value}'`)
		}
		return result
	}

	value = String(value)
	if (option.type === 'number') {
		const number = Number(value)
		if (!/^\d+$/.test(value) || number < 1) {
			throw new CliError(`${label} must be a positive whole number, not '${value}'`)
		}
		return number
	}
	if (option.name === 'log-level' && !logLevels.includes(value)) {
		throw new CliError(`${label} must be one of ${logLevels.join(', ')}, not '${value}'`)
	}
	return value
}

/**
 * Parse a CMake variable definition, in the form `<name>=<value>`
 */
function parseDefinition(text, label) {
	const separator = text.indexOf('=')
	if (separator < 1) {
		throw new CliError(`Option ${label} must be in the form --CD<name>=<value>`)
	}
	return [text.substring(0, separator), text.substring(separator + 1)]
}

/**
 * Collect the cmake_js_* options from the npm config, eg `cmake_js_G=Ninja` from an .npmrc
 */
function parseNpmConfig(npmConfig, warnings) {
	const values = {}
	for (const [key, value] of Object.entries(npmConfig || {})) {
		if (!key.startsWith('cmake_js_')) continue
		const name = key.substring('cmake_js_'.length)
		const option = name.length === 1 ? optionsByShort.get(name) : optionsByName.get(name)
		if (!option || !option.key) {
			warnings.push(`Ignoring unknown npm config option: ${key}`)
			continue
		}
		// `cmake_js_G=` means the option is unset
		if (option.type !== 'boolean' && (value === '' || value === true)) continue

		try {
			values[option.key] = convertValue(option, value, `npm config ${key}`)
		} catch (e) {
			if (!(e instanceof CliError)) throw e
			warnings.push(`${e.message}, ignoring it`)
		}
	}
	return values
}

/**
 * Parse the command line arguments (without the node and script paths), and the npm config
 * Arguments take precedence over the npm config
 * @returns {{ help: boolean, version: boolean, command: string, logLevel?: string, options: object, warnings: string[] }}
 * @throws {CliError} if the arguments are invalid
 */
function parseCli(args, npmConfig) {
	const parseOptions = {}
	for (const [name, option] of optionsByName) {
		parseOptions[name] = { type: option.type === 'boolean' ? 'boolean' : 'string' }
		if (option.short && name === option.name) parseOptions[name].short = option.short
	}

	// strict mode is not used, as it can't handle --CD<name>=<value>
	const { tokens } = util.parseArgs({
		args,
		options: parseOptions,
		strict: false,
		allowPositionals: true,
		tokens: true,
	})

	const warnings = []
	const values = parseNpmConfig(npmConfig, warnings)
	const cMakeOptions = {}
	const positionals = []
	let help = false
	let version = false

	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]
		if (token.kind === 'option-terminator') continue
		if (token.kind === 'positional') {
			positionals.push(token.value)
			continue
		}

		const label = token.rawName
		const isShort = !label.startsWith('--')
		let option = isShort ? optionsByShort.get(label.substring(1)) : optionsByName.get(token.name)
		let value = token.value

		if (!isShort && token.name.startsWith('CD') && token.name.length > 2) {
			// --CD<name>=<value>
			if (value === undefined) {
				throw new CliError(`Option ${label} must be in the form --CD<name>=<value>`)
			}
			const [name, definition] = parseDefinition(token.name.substring(2) + '=' + value, label)
			cMakeOptions[name] = definition
			continue
		}

		if (!option && !isShort && token.name.startsWith('no-')) {
			// --no-<flag>
			const negated = optionsByName.get(token.name.substring(3))
			if (negated && negated.type === 'boolean' && value === undefined) {
				option = negated
				value = false
			}
		}
		if (!option) {
			throw new CliError(`Unknown option: ${label}`)
		}

		if (option.type === 'boolean') {
			if (value === undefined) {
				value = true
				// Allow `--flag true` and `--flag false`
				const next = tokens[i + 1]
				if (next && next.kind === 'positional' && parseBoolean(next.value) !== undefined) {
					value = next.value
					i++
				}
			}
		} else {
			if (isShort && token.inlineValue && value.startsWith('=')) {
				// -G=Ninja
				value = value.substring(1)
			}
			if (value === undefined || (!token.inlineValue && value.startsWith('-'))) {
				throw new CliError(
					`Option ${label} requires a value. To use a value starting with '-', write it as --${option.name}=<value>`,
				)
			}
		}

		if (option.name === 'help') {
			help = convertValue(option, value, `Option ${label}`)
		} else if (option.name === 'version') {
			version = convertValue(option, value, `Option ${label}`)
		} else if (option.name === 'CD') {
			const [name, definition] = parseDefinition(value, label)
			cMakeOptions[name] = definition
		} else {
			values[option.key] = convertValue(option, value, `Option ${label}`)
		}
	}

	const command = positionals.length ? positionals[0] : 'build'
	if (!help && !version && !commands.some((c) => c.name === command)) {
		throw new CliError(`Unknown command: ${command}`)
	}

	const { logLevel, ...buildOptions } = values
	return {
		help,
		version,
		command,
		logLevel,
		options: {
			...buildOptions,
			cMakeOptions,
			extraCMakeArgs: positionals.slice(1),
		},
		warnings,
	}
}

function wrap(text, width) {
	const lines = []
	let line = ''
	for (const word of text.split(' ')) {
		if (line && line.length + 1 + word.length > width) {
			lines.push(line)
			line = word
		} else {
			line = line ? line + ' ' + word : word
		}
	}
	lines.push(line)
	return lines
}

function formatTable(rows) {
	const nameWidth = Math.max(...rows.map((row) => row[0].length)) + 2
	const descriptionWidth = Math.max(40, 80 - 2 - nameWidth)
	const lines = []
	for (const [name, description] of rows) {
		wrap(description, descriptionWidth).forEach((text, i) => {
			lines.push('  ' + (i === 0 ? name : '').padEnd(nameWidth) + text)
		})
	}
	return lines.join('\n')
}

function formatHelp(version) {
	const commandRows = commands.map((c) => [c.name, c.describe])
	const optionRows = options.map((o) => {
		const value = o.type === 'boolean' ? '' : o.type === 'number' ? ' <number>' : ' <value>'
		return [(o.short ? `-${o.short}, ` : '    ') + `--${o.name}${value}`, o.describe]
	})
	return [
		`CMake.js ${version}`,
		'',
		'Usage: cmake-js [<command>] [options] [-- <extra cmake arguments>]',
		'',
		'Commands (default is build):',
		formatTable(commandRows),
		'',
		'Options:',
		formatTable(optionRows),
		'',
	].join('\n')
}

module.exports = {
	commands,
	options,
	logLevels,
	CliError,
	parseCli,
	formatHelp,
}
