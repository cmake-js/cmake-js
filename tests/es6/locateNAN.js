'use strict'

const { describe, it } = require('node:test')
const locateNAN = require('../../lib/locateNAN')
const path = require('path')
const assert = require('assert')

/*

Dependency tree for the test

fixtures/project
    dep1
        dep3
    @scope/dep2

*/

describe('locateNAN', function () {
	const PROJECT_DIR = path.resolve(__dirname, '..', 'fixtures', 'project')
	const NAN_DIR = path.join(PROJECT_DIR, 'node_modules', 'nan')

	it('should locate NAN from dependency', async function () {
		const dir = path.join(PROJECT_DIR, 'node_modules', 'dep-1')

		const nan = await locateNAN(dir)
		assert.equal(nan, NAN_DIR)
	})

	it('should locate NAN from nested dependency', async function () {
		const dir = path.join(PROJECT_DIR, 'node_modules', 'dep-1', 'node_modules', 'dep-3')

		const nan = await locateNAN(dir)
		assert.equal(nan, NAN_DIR)
	})

	it('should locate NAN from scoped dependency', async function () {
		const dir = path.join(PROJECT_DIR, 'node_modules', '@scope', 'dep-2')

		const nan = await locateNAN(dir)
		assert.equal(nan, NAN_DIR)
	})

	it('should stop at the root of the filesystem', async function () {
		// Pretend every directory (including the root) has a package.json, but nan is nowhere to be found
		const fs = require('fs/promises')
		const originalStat = fs.stat
		fs.stat = async (p) => {
			if (path.basename(p) === 'package.json') return { isFile: () => true, isDirectory: () => false }
			throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
		}
		try {
			const nan = await locateNAN(path.join(path.parse(PROJECT_DIR).root, 'app', 'node_modules', 'addon'))
			assert.equal(nan, null)
		} finally {
			fs.stat = originalStat
		}
	})
})
