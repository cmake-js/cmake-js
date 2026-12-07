'use strict'

const { describe, it } = require('node:test')
const fs = require('fs/promises')
const Dist = require('../../').Dist
const assert = require('assert')

const testDownload = process.env.TEST_DOWNLOAD === '1'

describe('dist', function () {
	it('should download dist files if needed', { timeout: 60 * 1000 }, async function () {
		const dist = new Dist()
		if (testDownload) {
			await fs.rm(dist.internalPath, { recursive: true, force: true })
			assert(dist.downloaded === false)
			await dist.ensureDownloaded()
			assert(dist.downloaded)
		} else {
			await dist.ensureDownloaded()
		}
	})
})
