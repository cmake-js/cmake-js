'use strict'
const crypto = require('crypto')
const { Readable } = require('node:stream')
const path = require('path')
const tar = require('tar')
const fs = require('fs')
const CMLog = require('./cmLog')

// Include the pid, so that concurrent processes don't write to the same temporary file
function tempSuffix() {
	return '.' + process.pid + '.tmp'
}

// Abort a download if no data is received for this long. Slow connections are fine, stalled ones are not
const DEFAULT_INACTIVITY_TIMEOUT = 60_000

class Downloader {
	constructor(options) {
		this.options = options || {}
		this.log = new CMLog(this.options)
	}
	/**
	 * Create an AbortSignal which fires if `reset` isn't called often enough
	 */
	_inactivityTimeout(url) {
		const timeout = this.options.downloadTimeout || DEFAULT_INACTIVITY_TIMEOUT
		const controller = new AbortController()
		let timer = null
		const clear = () => clearTimeout(timer)
		const reset = () => {
			clear()
			timer = setTimeout(() => {
				controller.abort(
					new Error(`Download of '${url}' stalled: no data received for ${Math.round(timeout / 1000)} seconds`),
				)
			}, timeout)
		}
		reset()
		return { signal: controller.signal, reset, clear }
	}
	downloadToStream(url, stream, hash) {
		const self = this
		const shasum = hash ? crypto.createHash(hash) : null
		const timeout = this._inactivityTimeout(url)
		const promise = new Promise(function (resolve, reject) {
			let length = 0
			let done = 0
			let lastPercent = 0
			fetch(url, { signal: timeout.signal })
				.then(function (response) {
					if (!response.ok) {
						throw new Error(response.statusText || 'Request failed')
					}
					length = parseInt(response.headers.get('content-length'))
					if (Number.isNaN(length)) {
						length = 0
					}

					const readable = Readable.fromWeb(response.body)
					readable.on('data', function (chunk) {
						timeout.reset()
						if (shasum) {
							shasum.update(chunk)
						}
						if (length) {
							done += chunk.length
							let percent = (done / length) * 100
							percent = Math.round(percent / 10) * 10 + 10
							if (percent > lastPercent) {
								self.log.verbose('DWNL', '\t' + lastPercent + '%')
								lastPercent = percent
							}
						}
					})

					readable.pipe(stream)
					readable.on('error', function (err) {
						reject(err)
					})
				})
				.catch(function (err) {
					reject(err)
				})

			stream.once('error', function (err) {
				reject(err)
			})

			stream.once('finish', function () {
				resolve(shasum ? shasum.digest('hex') : undefined)
			})
		})
		return promise.finally(() => timeout.clear())
	}
	async downloadString(url) {
		const timeout = this._inactivityTimeout(url)
		try {
			const response = await fetch(url, { signal: timeout.signal })
			if (!response.ok) {
				throw new Error(response.statusText || 'Request failed')
			}
			const decoder = new TextDecoder()
			let text = ''
			for await (const chunk of response.body) {
				timeout.reset()
				text += decoder.decode(chunk, { stream: true })
			}
			return text + decoder.decode()
		} finally {
			timeout.clear()
		}
	}
	/**
	 * Download to a temporary file, removing any stale copy first (it could be incomplete) and removing it again on failure
	 */
	async _downloadToTempFile(url, tmpFile, hash) {
		await this._removeTempFile(tmpFile)
		await fs.promises.mkdir(path.dirname(tmpFile), { recursive: true })

		// Exclusive, so this never writes through a symlink (or anything else) planted at the temp path
		const file = fs.createWriteStream(tmpFile, { flags: 'wx' })
		const closeFile = async () => {
			if (!file.closed) {
				await new Promise((resolve) => {
					file.once('close', resolve)
					file.destroy()
				})
			}
		}
		try {
			const sum = await this.downloadToStream(url, file, hash)
			await closeFile()
			return sum
		} catch (e) {
			// Close before removing, as an open file can't be removed on Windows
			await closeFile()
			await this._removeTempFile(tmpFile)
			throw e
		}
	}
	async _removeTempFile(tmpFile) {
		// A leftover temp file is harmless; don't let a locked file (eg antivirus on Windows) fail a good download
		await fs.promises.rm(tmpFile, { force: true, maxRetries: 3 }).catch((err) => {
			this.log.verbose('DWNL', 'Failed to remove temporary file ' + tmpFile + ': ' + err.message)
		})
	}
	async downloadFile(url, options) {
		if (typeof options === 'string') {
			options = { path: options }
		}
		// Only move the file into place once it is complete and verified, so a bad or partial download is never used
		const tmpFile = options.path + tempSuffix()
		const sum = await this._downloadToTempFile(url, tmpFile, options.hash)
		try {
			this.testSum(url, sum, options)
			await fs.promises.rename(tmpFile, options.path)
		} catch (e) {
			await this._removeTempFile(tmpFile)
			throw e
		}
		return sum
	}
	async downloadTgz(url, options) {
		if (typeof options === 'string') {
			options = { cwd: options }
		}
		// Download next to the destination first, so the checksum is verified before anything is extracted
		const tmpFile = path.resolve(options.cwd || '.') + '.tgz' + tempSuffix()
		const sum = await this._downloadToTempFile(url, tmpFile, options.hash)
		try {
			this.testSum(url, sum, options)

			const extractOptions = Object.assign({}, options, { file: tmpFile })
			delete extractOptions.hash
			delete extractOptions.sum
			await tar.extract(extractOptions)
			return sum
		} finally {
			await this._removeTempFile(tmpFile)
		}
	}
	testSum(url, sum, options) {
		if (options.hash && sum && options.sum && options.sum !== sum) {
			throw new Error(options.hash.toUpperCase() + " sum of download '" + url + "' mismatch!")
		}
	}
}

module.exports = Downloader
