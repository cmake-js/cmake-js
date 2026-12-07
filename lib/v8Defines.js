'use strict'
const fs = require('fs')

/**
 * Determine the V8 defines an addon using the V8 api must be compiled with, to match the ABI of the runtime.
 * For example, Electron enables pointer compression, which changes the layout of V8 objects.
 *
 * node-gyp gets these from the config.gypi and common.gypi files shipped with the runtime headers.
 * The rules here are those from common.gypi, with the runtime specific settings read from config.gypi.
 */

// Pointer compression and related features are only supported on 64bit architectures, and are forced off otherwise
const ARCHES_64BIT = ['x64', 'arm64', 'ppc64', 's390x', 'loong64', 'riscv64']

/**
 * Read a config.gypi file, the same way node-gyp does
 */
function readConfigGypi(file) {
	let config = fs.readFileSync(file, 'utf8')
	config = config.replace(/#.*/g, '')
	config = config.replace(/'$\s+'/gm, '')
	config = config.replace(/'/g, '"')
	return JSON.parse(config)
}

/**
 * @param {object} options
 * @param {string} options.runtime 'node', 'electron' or 'nw'
 * @param {string} options.arch target architecture
 * @param {string} options.configGypiPath path to the runtime's config.gypi
 * @param {string} [options.commonGypiPath] path to the runtime's common.gypi
 * @returns {string[]} the defines, or an empty list if the runtime's config.gypi is not available
 */
function getV8Defines({ runtime, arch, configGypiPath, commonGypiPath }) {
	if (!fs.existsSync(configGypiPath)) return []

	const config = readConfigGypi(configGypiPath)
	const commonGypi = commonGypiPath && fs.existsSync(commonGypiPath) ? fs.readFileSync(commonGypiPath, 'utf8') : null
	const variables = { ...config.variables }
	const is64bit = ARCHES_64BIT.includes(arch)

	if (runtime === 'nw' && commonGypi) {
		applyNwjsDefaults(commonGypi, variables, is64bit)
	}

	const enabled = (name) => String(variables[name]) === '1' || variables[name] === true
	// The rules vary between versions of common.gypi, so only apply those this runtime's common.gypi has
	const hasRule = (text) => !commonGypi || commonGypi.includes(text)

	const defines = []
	const add = (condition, define) => {
		if (condition && hasRule(define.split('=')[0]) && !defines.includes(define)) defines.push(define)
	}

	const pointerCompression = is64bit && enabled('v8_enable_pointer_compression')
	const sharedCage = is64bit && enabled('v8_enable_pointer_compression_shared_cage')
	add(pointerCompression, 'V8_COMPRESS_POINTERS')
	add(sharedCage, 'V8_COMPRESS_POINTERS_IN_SHARED_CAGE')
	if (pointerCompression && !sharedCage && commonGypi) {
		// The name of this varies between versions
		const cageDefine = /V8_COMPRESS_POINTERS_IN_(ISOLATE_CAGE|MULTIPLE_CAGES)/.exec(commonGypi)
		if (cageDefine) add(true, cageDefine[0])
	}
	add(pointerCompression || (is64bit && enabled('v8_enable_31bit_smis_on_64bit_arch')), 'V8_31BIT_SMIS_ON_64BIT_ARCH')
	add(is64bit && enabled('v8_enable_sandbox'), 'V8_ENABLE_SANDBOX')
	add(is64bit && enabled('v8_enable_external_code_space'), 'V8_EXTERNAL_CODE_SPACE')
	add(enabled('v8_enable_webassembly'), 'V8_ENABLE_WEBASSEMBLY')
	add(enabled('v8_enable_v8_checks'), 'V8_ENABLE_CHECKS')
	add(enabled('v8_enable_zone_compression'), 'V8_COMPRESS_ZONES')
	add(enabled('v8_use_perfetto'), 'V8_USE_PERFETTO')
	add(enabled('v8_enable_map_packing'), 'V8_MAP_PACKING')
	add(enabled('v8_enable_conservative_stack_scanning'), 'V8_ENABLE_CONSERVATIVE_STACK_SCANNING')
	add(enabled('v8_enable_direct_local'), 'V8_ENABLE_DIRECT_LOCAL')
	add(enabled('tsan'), 'V8_IS_TSAN')
	const embedderDataArraySize = Number(variables.v8_embedder_data_array_size)
	add(embedderDataArraySize > 0, 'V8_EMBEDDER_DATA_ARRAY_SIZE=' + embedderDataArraySize)
	if (runtime === 'nw') add(arch === 'x64', 'V8_VIRTUAL_MEMORY_CAGE')

	// Some runtimes (eg NW.js) list additional defines directly
	for (const define of [...(config.target_defaults?.defines || []), ...(variables._nwjs_defines || [])]) {
		if (typeof define === 'string' && define.startsWith('V8_') && !defines.includes(define)) {
			defines.push(define)
		}
	}

	return defines
}

/**
 * NW.js sets its V8 configuration in its common.gypi rather than config.gypi, so read the relevant values from there
 */
function applyNwjsDefaults(commonGypi, variables, is64bit) {
	if (is64bit) {
		variables.v8_enable_pointer_compression = 1
		variables.v8_enable_31bit_smis_on_64bit_arch = 1
	}
	const usePerfetto = /'v8_use_perfetto%?'\s*:\s*(\d+)/.exec(commonGypi)
	if (usePerfetto) variables.v8_use_perfetto = Number(usePerfetto[1])

	const embedderDataArraySize = /'v8_embedder_data_array_size%?'\s*:\s*(\d+)/.exec(commonGypi)
	if (embedderDataArraySize) variables.v8_embedder_data_array_size = Number(embedderDataArraySize[1])

	// The defines listed directly in target_defaults, which NW.js adds "mostly for node-gyp to pickup"
	const targetDefaults = /'target_defaults'\s*:[\s\S]*?\n {4}'defines'\s*:\s*\[([\s\S]*?)\]/.exec(commonGypi)
	variables._nwjs_defines = targetDefaults
		? [...targetDefaults[1].matchAll(/'(V8_[A-Z0-9_]+(?:=[^']*)?)'/g)].map((m) => m[1])
		: []
}

module.exports = {
	getV8Defines,
}
