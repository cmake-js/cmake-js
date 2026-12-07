'use strict'
const fs = require('fs')
const path = require('path')
const rcUtils = require('rc/lib/utils')

function isFile(p) {
	try {
		return fs.statSync(p).isFile()
	} catch {
		return false
	}
}

function isSameOrAncestor(dir, child) {
	const relative = path.relative(dir, child)
	return relative === '' || (relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative))
}

/**
 * The highest directory to look for a project `.npmrc` in, when searching up from `cwd`
 * Looking any higher would let a `.npmrc` in a shared directory (eg `/tmp`) inject CMake variables or cmake-js arguments
 */
function getSearchBoundary(cwd, env) {
	cwd = path.resolve(cwd)

	// npm, yarn and pnpm set this to where the install (or script) was started from, ie the project being installed
	if (env.INIT_CWD) {
		const initCwd = path.resolve(env.INIT_CWD)
		if (isSameOrAncestor(initCwd, cwd)) return initCwd
	}

	// When building a dependency, use the project containing the outermost node_modules
	const parts = cwd.split(path.sep)
	const index = parts.indexOf('node_modules')
	if (index > 0) {
		return path.resolve(parts.slice(0, index).join(path.sep) + path.sep)
	}

	return cwd
}

function isOwnedByCurrentUser(file) {
	// Windows doesn't report owners, and only administrators can create files in the root of a drive
	if (typeof process.getuid !== 'function') return true
	try {
		return fs.statSync(file).uid === process.getuid()
	} catch {
		return false
	}
}

/**
 * Whether `dir` is the root of an npm, yarn or pnpm workspace.
 * The marker file must be owned by the current user, so that one planted in a shared directory (eg `/tmp/package.json`) is ignored
 */
function isWorkspaceRoot(dir) {
	const pnpmWorkspace = path.join(dir, 'pnpm-workspace.yaml')
	if (isFile(pnpmWorkspace)) return isOwnedByCurrentUser(pnpmWorkspace)

	const packageJson = path.join(dir, 'package.json')
	try {
		const pkg = JSON.parse(fs.readFileSync(packageJson, 'utf8'))
		return !!pkg?.workspaces && isOwnedByCurrentUser(packageJson)
	} catch {
		return false
	}
}

function findWorkspaceRoot(dir) {
	let parent = path.dirname(dir)
	while (parent !== dir) {
		if (isWorkspaceRoot(parent)) return parent
		dir = parent
		parent = path.dirname(dir)
	}
	return null
}

function findNpmrcUpTo(dir, boundary) {
	while (!isFile(path.join(dir, '.npmrc'))) {
		const parent = path.dirname(dir)
		// Stop at the boundary, or the root of the filesystem
		if (dir === boundary || parent === dir) return null
		dir = parent
	}
	return path.join(dir, '.npmrc')
}

/**
 * Find the nearest `.npmrc`, searching up from `cwd` but no higher than the project root,
 * or the workspace root when the project is part of a workspace (as npm and pnpm do)
 */
function findProjectNpmrc(cwd, env) {
	const dir = path.resolve(cwd)
	const boundary = getSearchBoundary(dir, env)
	const found = findNpmrcUpTo(dir, boundary)
	if (found) return found

	const workspaceRoot = findWorkspaceRoot(boundary)
	return workspaceRoot ? findNpmrcUpTo(path.dirname(boundary), workspaceRoot) : null
}

/**
 * Load the npm config, from the same files `rc('npm')` used to, except that the project `.npmrc` search is bounded
 * Only the top level `cmake_*` keys are used, so values are merged shallowly
 */
function loadNpmrc(cwd = process.cwd(), env = process.env) {
	const files = []
	if (process.platform !== 'win32') {
		files.push('/etc/npm/config', '/etc/npmrc')
	}
	const home = process.platform === 'win32' ? env.USERPROFILE : env.HOME
	if (home) {
		files.push(
			path.join(home, '.config', 'npm', 'config'),
			path.join(home, '.config', 'npm'),
			path.join(home, '.npm', 'config'),
			path.join(home, '.npmrc'),
		)
	}
	const projectFile = findProjectNpmrc(cwd, env)
	if (projectFile) files.push(projectFile)

	const config = {}
	for (const file of new Set(files)) {
		const content = rcUtils.file(file)
		if (content) Object.assign(config, rcUtils.parse(content))
	}
	return Object.assign(config, rcUtils.env('npm_', env))
}

module.exports = loadNpmrc
module.exports.findProjectNpmrc = findProjectNpmrc
module.exports.getSearchBoundary = getSearchBoundary
