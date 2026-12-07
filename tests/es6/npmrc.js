'use strict'

const { describe, it, before, after } = require('node:test')
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const loadNpmrc = require('../../lib/npmrc')
const { findProjectNpmrc } = loadNpmrc

describe('npmrc', function () {
	let root
	let app
	let dep

	before(function () {
		// root/.npmrc stands in for a .npmrc in a shared directory above the project, eg /tmp/.npmrc
		root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cmake-js-npmrc-test-')))
		app = path.join(root, 'app')
		dep = path.join(app, 'node_modules', '@scope', 'dep')
		fs.mkdirSync(dep, { recursive: true })
		fs.writeFileSync(path.join(root, '.npmrc'), 'cmake_FROM_SHARED=1\n')
	})
	after(function () {
		fs.rmSync(root, { recursive: true, force: true })
	})

	it('does not search above the project directory', function () {
		assert.strictEqual(findProjectNpmrc(app, {}), null)
	})

	it('does not search above the project being installed', function () {
		assert.strictEqual(findProjectNpmrc(dep, {}), null)
		assert.strictEqual(findProjectNpmrc(dep, { INIT_CWD: app }), null)
	})

	it('uses the .npmrc of the project being installed', function () {
		const appNpmrc = path.join(app, '.npmrc')
		fs.writeFileSync(appNpmrc, 'cmake_FROM_APP=1\n')
		try {
			assert.strictEqual(findProjectNpmrc(app, {}), appNpmrc)
			assert.strictEqual(findProjectNpmrc(dep, {}), appNpmrc)
			assert.strictEqual(findProjectNpmrc(dep, { INIT_CWD: app }), appNpmrc)

			const config = loadNpmrc(dep, { INIT_CWD: app })
			assert.strictEqual(config.cmake_FROM_APP, '1')
			assert.strictEqual(config.cmake_FROM_SHARED, undefined)
		} finally {
			fs.rmSync(appNpmrc)
		}
	})

	it('allows INIT_CWD to extend the search, eg to a monorepo root', function () {
		assert.strictEqual(findProjectNpmrc(app, { INIT_CWD: root }), path.join(root, '.npmrc'))
	})

	it('ignores INIT_CWD when it is not above the current directory', function () {
		const other = path.join(root, 'other')
		assert.strictEqual(findProjectNpmrc(app, { INIT_CWD: other }), null)
		assert.strictEqual(findProjectNpmrc(app, { INIT_CWD: dep }), null)
	})

	it('still reads the .npmrc in the home directory', function () {
		const home = path.join(root, 'home')
		fs.mkdirSync(home, { recursive: true })
		fs.writeFileSync(path.join(home, '.npmrc'), 'cmake_FROM_HOME=1\ncmake_js_G=Ninja\n')

		const config = loadNpmrc(dep, { INIT_CWD: app, HOME: home, USERPROFILE: home })
		assert.strictEqual(config.cmake_FROM_HOME, '1')
		assert.strictEqual(config.cmake_js_G, 'Ninja')
		assert.strictEqual(config.cmake_FROM_SHARED, undefined)
	})

	it('searches up to the workspace root', function () {
		const mono = path.join(root, 'mono')
		const pkg = path.join(mono, 'packages', 'foo')
		const pkgDep = path.join(pkg, 'node_modules', 'dep')
		fs.mkdirSync(pkgDep, { recursive: true })
		fs.writeFileSync(path.join(mono, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }))
		fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'foo' }))
		fs.writeFileSync(path.join(mono, '.npmrc'), 'cmake_FROM_MONO=1\n')

		const monoNpmrc = path.join(mono, '.npmrc')
		// eg `cd packages/foo && npm run build`
		assert.strictEqual(findProjectNpmrc(pkg, { INIT_CWD: pkg }), monoNpmrc)
		assert.strictEqual(findProjectNpmrc(pkg, {}), monoNpmrc)
		// A dependency which isn't hoisted to the workspace root
		assert.strictEqual(findProjectNpmrc(pkgDep, {}), monoNpmrc)
	})

	it('only treats a package.json with workspaces as a workspace root', function () {
		fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'not-a-workspace' }))
		try {
			assert.strictEqual(findProjectNpmrc(app, {}), null)
		} finally {
			fs.rmSync(path.join(root, 'package.json'))
		}
	})

	it('prefers the nearest .npmrc', function () {
		const depNpmrc = path.join(dep, '.npmrc')
		fs.writeFileSync(depNpmrc, 'cmake_FROM_DEP=1\n')
		try {
			assert.strictEqual(findProjectNpmrc(dep, { INIT_CWD: app }), depNpmrc)
		} finally {
			fs.rmSync(depNpmrc)
		}
	})
})
