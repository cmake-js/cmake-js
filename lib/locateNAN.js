'use strict'
const fs = require('fs/promises')
const path = require('path')

const isNANModule = async function (dir) {
	const h = path.join(dir, 'nan.h')
	try {
		const stat = await fs.stat(h)
		return stat.isFile()
	} catch {
		return false
	}
}

async function isNodeJSProject(dir) {
	try {
		const stat = await fs.stat(path.join(dir, 'package.json'))
		if (stat.isFile()) {
			return true
		}
	} catch {
		// Ignore
	}
	try {
		const stat = await fs.stat(path.join(dir, 'node_modules'))
		if (stat.isDirectory()) {
			return true
		}
	} catch {
		// Ignore
	}
	return false
}

const locateNAN = (module.exports = async function (projectRoot) {
	if (locateNAN.__projectRoot) {
		// Override for unit tests
		projectRoot = locateNAN.__projectRoot
	}

	let result = await isNodeJSProject(projectRoot)
	if (!result) {
		return null
	}

	const nanModulePath = path.join(projectRoot, 'node_modules', 'nan')
	result = await isNANModule(nanModulePath)
	if (result) {
		return nanModulePath
	}

	// Goto upper level, stopping at the root of the filesystem
	const parentDir = goUp(projectRoot)
	if (parentDir === path.normalize(projectRoot)) {
		return null
	}
	return await locateNAN(parentDir)
})

function goUp(dir) {
	const items = dir.split(path.sep)
	const scopeItem = items[items.length - 2]
	if (scopeItem && scopeItem[0] === '@') {
		// skip scope
		dir = path.join(dir, '..')
	}
	dir = path.join(dir, '..', '..')
	return path.normalize(dir)
}
