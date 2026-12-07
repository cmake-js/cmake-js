'use strict'

const { describe, it, before, after } = require('node:test')
const assert = require('assert')
const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const tar = require('tar')
const Downloader = require('../../lib/downloader')

const HEADER = '#define NAPI_VERSION 9\n'

// The same options lib/dist.js passes when it downloads the node headers
function distOptions(cwd, hash, sum) {
	return {
		hash: hash,
		sum: sum,
		cwd: cwd,
		strip: 1,
		filter: function (entryPath, entry) {
			if (entry.type !== 'File' && entry.type !== 'OldFile') return false
			const ext = path.extname(entryPath)
			return ext && ext.toLowerCase() === '.h'
		},
	}
}

function listFiles(dir) {
	return fs.readdirSync(dir, { recursive: true })
}

describe('downloader', function () {
	let workDir
	let server
	let baseUrl
	let archiveSum

	before(async function () {
		workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmake-js-downloader-test-'))
		const srcDir = path.join(workDir, 'src')
		fs.mkdirSync(path.join(srcDir, 'node-v1.0.0', 'include', 'node'), { recursive: true })
		fs.writeFileSync(path.join(srcDir, 'node-v1.0.0', 'include', 'node', 'node_api.h'), HEADER)
		fs.writeFileSync(path.join(srcDir, 'node-v1.0.0', 'README.md'), 'not a header\n')
		// Only regular files are extracted, never links (node-tar itself rejects links escaping the directory)
		fs.symlinkSync('node_api.h', path.join(srcDir, 'node-v1.0.0', 'include', 'node', 'link.h'))
		const archive = path.join(workDir, 'headers.tar.gz')
		await tar.create({ gzip: true, file: archive, cwd: srcDir }, ['node-v1.0.0'])
		const body = fs.readFileSync(archive)
		archiveSum = crypto.createHash('sha256').update(body).digest('hex')

		server = http.createServer(function (req, res) {
			if (req.url === '/headers.tar.gz') {
				res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': body.length })
				res.end(body)
			} else if (req.url === '/stall-body') {
				// Send part of the body, then nothing more
				res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': body.length })
				res.write(body.subarray(0, 10))
			} else if (req.url === '/stall-headers') {
				// Never respond
			} else {
				res.writeHead(404)
				res.end()
			}
		})
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
		baseUrl = 'http://127.0.0.1:' + server.address().port
	})

	after(async function () {
		if (server) {
			// The stalled requests are still open
			server.closeAllConnections()
			await new Promise((resolve) => server.close(resolve))
		}
		fs.rmSync(workDir, { recursive: true, force: true })
	})

	function freshDest(name) {
		const dest = path.join(workDir, name)
		fs.mkdirSync(dest)
		return dest
	}

	it('should extract a tgz after the checksum matches', async function () {
		const dest = freshDest('match')
		const sum = await new Downloader().downloadTgz(baseUrl + '/headers.tar.gz', distOptions(dest, 'sha256', archiveSum))
		assert.strictEqual(sum, archiveSum)
		assert.strictEqual(fs.readFileSync(path.join(dest, 'include', 'node', 'node_api.h'), 'utf8'), HEADER)
		assert.strictEqual(fs.existsSync(path.join(dest, 'README.md')), false)
		assert.throws(() => fs.lstatSync(path.join(dest, 'include', 'node', 'link.h')), { code: 'ENOENT' })
		assert.strictEqual(fs.existsSync(dest + '.tgz.' + process.pid + '.tmp'), false)
	})

	it('should extract a tgz when no hash is requested', async function () {
		const dest = freshDest('nohash')
		const sum = await new Downloader().downloadTgz(baseUrl + '/headers.tar.gz', distOptions(dest, null))
		assert.strictEqual(sum, undefined)
		assert.strictEqual(fs.readFileSync(path.join(dest, 'include', 'node', 'node_api.h'), 'utf8'), HEADER)
	})

	it('should not write anything when the checksum does not match', async function () {
		const dest = freshDest('mismatch')
		await assert.rejects(
			new Downloader().downloadTgz(baseUrl + '/headers.tar.gz', distOptions(dest, 'sha256', '0'.repeat(64))),
			/SHA256 sum of download .* mismatch/,
		)
		// Give any extraction still in flight time to write, so a late write is caught
		await new Promise((resolve) => setTimeout(resolve, 200))
		assert.deepStrictEqual(listFiles(dest), [])
		assert.strictEqual(fs.existsSync(dest + '.tgz.' + process.pid + '.tmp'), false)
	})

	it('should not write anything when the download fails', async function () {
		const dest = freshDest('notfound')
		await assert.rejects(new Downloader().downloadTgz(baseUrl + '/missing.tar.gz', distOptions(dest, 'sha256')))
		assert.deepStrictEqual(listFiles(dest), [])
		assert.strictEqual(fs.existsSync(dest + '.tgz.' + process.pid + '.tmp'), false)
	})

	it('should give up when the server stops sending data', async function () {
		const dest = freshDest('stall-body')
		const downloader = new Downloader({ downloadTimeout: 300 })
		await assert.rejects(
			downloader.downloadTgz(baseUrl + '/stall-body', distOptions(dest, 'sha256', archiveSum)),
			/stalled/,
		)
		assert.deepStrictEqual(listFiles(dest), [])
	})

	it('should give up when the server never responds', async function () {
		const downloader = new Downloader({ downloadTimeout: 300 })
		await assert.rejects(downloader.downloadString(baseUrl + '/stall-headers'), /stalled/)
	})

	it('should not reuse a stale temporary file from an interrupted download', async function () {
		const dest = freshDest('stale')
		fs.writeFileSync(dest + '.tgz.' + process.pid + '.tmp', 'partial download')
		const sum = await new Downloader().downloadTgz(baseUrl + '/headers.tar.gz', distOptions(dest, 'sha256', archiveSum))
		assert.strictEqual(sum, archiveSum)
		assert.strictEqual(fs.readFileSync(path.join(dest, 'include', 'node', 'node_api.h'), 'utf8'), HEADER)
		assert.strictEqual(fs.existsSync(dest + '.tgz.' + process.pid + '.tmp'), false)
	})

	it('should keep a downloaded file when the checksum matches', async function () {
		const dest = path.join(freshDest('file-match'), 'node.lib')
		const sum = await new Downloader().downloadFile(baseUrl + '/headers.tar.gz', {
			path: dest,
			hash: 'sha256',
			sum: archiveSum,
		})
		assert.strictEqual(sum, archiveSum)
		assert.strictEqual(fs.existsSync(dest), true)
		assert.strictEqual(fs.existsSync(dest + '.' + process.pid + '.tmp'), false)
	})

	it('should remove a downloaded file when the checksum does not match', async function () {
		const dest = path.join(freshDest('file-mismatch'), 'node.lib')
		await assert.rejects(
			new Downloader().downloadFile(baseUrl + '/headers.tar.gz', {
				path: dest,
				hash: 'sha256',
				sum: '0'.repeat(64),
			}),
			/SHA256 sum of download .* mismatch/,
		)
		assert.strictEqual(fs.existsSync(dest), false)
		assert.strictEqual(fs.existsSync(dest + '.' + process.pid + '.tmp'), false)
	})

	it('should not replace an existing file when the checksum does not match', async function () {
		const dest = path.join(freshDest('file-keep'), 'node.lib')
		fs.writeFileSync(dest, 'previous good file')
		await assert.rejects(
			new Downloader().downloadFile(baseUrl + '/headers.tar.gz', {
				path: dest,
				hash: 'sha256',
				sum: '0'.repeat(64),
			}),
		)
		assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'previous good file')
		assert.strictEqual(fs.existsSync(dest + '.' + process.pid + '.tmp'), false)
	})

	it('should accept a path in place of the options', async function () {
		const dest = path.join(freshDest('file-string'), 'node.lib')
		await new Downloader().downloadFile(baseUrl + '/headers.tar.gz', dest)
		assert.strictEqual(fs.existsSync(dest), true)

		const destDir = freshDest('tgz-string')
		await new Downloader().downloadTgz(baseUrl + '/headers.tar.gz', destDir)
		assert.strictEqual(fs.existsSync(path.join(destDir, 'node-v1.0.0', 'README.md')), true)
	})

	it('should not write through a symlink at the temporary file path', async function () {
		const dir = freshDest('file-symlink')
		const dest = path.join(dir, 'node.lib')
		const victim = path.join(dir, 'victim')
		fs.writeFileSync(victim, 'untouched')
		fs.symlinkSync(victim, dest + '.' + process.pid + '.tmp')

		// Simulate the symlink being planted after the stale temporary file is removed
		const downloader = new Downloader()
		downloader._removeTempFile = async () => {}
		await assert.rejects(downloader.downloadFile(baseUrl + '/headers.tar.gz', { path: dest }), /EEXIST/)
		assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'untouched')
	})
})
