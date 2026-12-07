'use strict'

const { describe, it } = require('node:test')
const fs = require('fs-extra')
const Dist = require('../../').Dist
const assert = require('assert')

const testDownload = process.env.TEST_DOWNLOAD === '1'

describe('dist', function () {
	it('should download dist files if needed', { timeout: 60 * 1000 }, async function () {
		const dist = new Dist()
		if (testDownload) {
			await fs.remove(dist.internalPath)
			assert(dist.downloaded === false)
			await dist.ensureDownloaded()
			assert(dist.downloaded)
		} else {
			await dist.ensureDownloaded()
		}
	})
})
