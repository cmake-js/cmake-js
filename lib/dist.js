'use strict'
const environment = require('./environment')
const path = require('path')
const fs = require('fs')
const fsp = require('fs/promises')
const CMLog = require('./cmLog')
const TargetOptions = require('./targetOptions')
const runtimePaths = require('./runtimePaths')
const Downloader = require('./downloader')
const { getV8Defines } = require('./v8Defines')

// Increment this when the contents of the download cache change, so that older downloads are replaced
const CACHE_FORMAT = 1
const CACHE_FORMAT_FILE = '.cmake-js-cache-format'

const GYPI_FILES = ['config.gypi', 'common.gypi', 'include/node/config.gypi', 'include/node/common.gypi']
const os = require('os')
const crypto = require('crypto')
const semver = require('semver')

function getExpectedSum(sums, fPath) {
	if (!sums) return undefined

	const serverSum = sums.find(function (s) {
		return s.getPath === fPath
	})
	if (!serverSum) {
		throw new Error("SHA sum of file '" + fPath + "' not found in SHASUMS256.txt!")
	}
	return serverSum.sum
}

function getDefaultCacheDir() {
	const home = os.homedir()
	if (environment.isWin) {
		return path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'cmake-js', 'Cache')
	} else if (environment.isOSX) {
		return path.join(home, 'Library', 'Caches', 'cmake-js')
	} else {
		return path.join(process.env.XDG_CACHE_HOME || path.join(home, '.cache'), 'cmake-js')
	}
}

function getCacheDir(options) {
	// Allow overriding the location, eg `CMAKE_JS_CACHE_DIR=~/.cmake-js` to restore the pre-v9 location
	const dir = options.cacheDir || process.env.CMAKE_JS_CACHE_DIR || process.env.npm_config_cmake_js_cache_dir
	if (!dir) return getDefaultCacheDir()
	if (dir === '~' || dir.startsWith('~/') || dir.startsWith('~\\')) return path.join(os.homedir(), dir.slice(1))
	return path.resolve(dir)
}

function statOrNull(p) {
	try {
		return fs.statSync(p)
	} catch {
		return null
	}
}
function isFile(p) {
	const stat = statOrNull(p)
	return !!stat && stat.isFile()
}
function isDirectory(p) {
	const stat = statOrNull(p)
	return !!stat && stat.isDirectory()
}

class Dist {
	get internalPath() {
		const runtimeArchDirectory = this.targetOptions.runtime + '-' + this.targetOptions.arch
		const runtimeVersionDirectory = 'v' + this.targetOptions.runtimeVersion

		return (
			this.options.runtimeDirectory ||
			path.join(getCacheDir(this.options), runtimeArchDirectory, runtimeVersionDirectory)
		)
	}
	get externalPath() {
		// Always end with a slash, so that file paths can be appended directly
		const externalPath = runtimePaths.get(this.targetOptions).externalPath
		return externalPath.endsWith('/') ? externalPath : externalPath + '/'
	}
	get downloaded() {
		return this._isComplete(this.internalPath)
	}
	_isComplete(dir) {
		if (!isDirectory(dir)) return false

		// Downloads made by older versions of cmake-js may be missing files that are now needed.
		// This doesn't apply to a user provided directory (npm's nodedir), as that was not downloaded by us
		if (!this.options.runtimeDirectory) {
			let format = null
			try {
				format = fs.readFileSync(path.join(dir, CACHE_FORMAT_FILE), 'utf8').trim()
			} catch {
				// Missing
			}
			if (format !== String(CACHE_FORMAT)) return false
		}

		const headers = this.headerOnly
			? isFile(path.join(dir, 'include/node/node.h'))
			: isFile(path.join(dir, 'src/node.h')) && isFile(path.join(dir, 'deps/v8/include/v8.h'))
		if (!headers) return false

		if (environment.isWin) {
			for (const lib of runtimePaths.get(this.targetOptions).winLibs) {
				if (!isFile(path.join(dir, lib.dir, lib.name))) return false
			}
		}
		return true
	}
	get winLibs() {
		const libs = runtimePaths.get(this.targetOptions).winLibs
		const result = []
		for (const lib of libs) {
			result.push(path.join(this.internalPath, lib.dir, lib.name))
		}
		return result
	}
	get headerOnly() {
		return runtimePaths.get(this.targetOptions).headerOnly
	}
	/**
	 * The defines needed to match the V8 ABI of the runtime, the same as node-gyp would use
	 */
	getV8Defines() {
		const gypiDir = isFile(path.join(this.internalPath, 'include/node/config.gypi'))
			? path.join(this.internalPath, 'include/node')
			: this.internalPath
		return getV8Defines({
			runtime: this.targetOptions.runtime,
			arch: this.targetOptions.arch,
			configGypiPath: path.join(gypiDir, 'config.gypi'),
			commonGypiPath: path.join(gypiDir, 'common.gypi'),
		})
	}

	constructor(options) {
		this.options = options || {}
		this.log = new CMLog(this.options)
		this.targetOptions = new TargetOptions(this.options)
		this.downloader = new Downloader(this.options)
	}

	async ensureDownloaded() {
		if (!this.downloaded) {
			await this.download()
		}
	}
	async download() {
		const log = this.log
		this._validateTarget()
		const targetPath = this.internalPath
		log.info('DIST', 'Downloading distribution files to: ' + targetPath)

		if (this.options.runtimeDirectory) {
			// A user provided directory (npm's nodedir), so download into it directly rather than replacing it
			await this._downloadInto(targetPath)
			return
		}

		// Download into a staging directory, and only move it into place once it is complete.
		// This ensures an interrupted download is never mistaken for a complete one,
		// and that multiple processes downloading the same version at once don't interfere with each other
		// The name is unique to this download, so concurrent downloads (even within this process) can't collide
		const stagingPath = targetPath + '.' + process.pid + '-' + crypto.randomBytes(4).toString('hex') + '.tmp'
		try {
			await this._downloadInto(stagingPath)
			await this._moveIntoPlace(stagingPath, targetPath)
		} finally {
			await fsp.rm(stagingPath, { recursive: true, force: true, maxRetries: 3 }).catch((err) => {
				log.verbose('DIST', 'Failed to remove staging directory ' + stagingPath + ': ' + err.message)
			})
		}
	}
	async _downloadInto(dir) {
		await fsp.mkdir(dir, { recursive: true })
		const sums = await this._downloadShaSums()
		await Promise.all([this._downloadLibs(sums, dir), this._downloadTar(sums, dir)])
		await fsp.writeFile(path.join(dir, CACHE_FORMAT_FILE), String(CACHE_FORMAT))
	}
	_validateTarget() {
		// These are used to build the cache path, so make sure they can't be used to escape it
		const { runtime, runtimeVersion, arch } = this.targetOptions
		if (!Object.prototype.hasOwnProperty.call(runtimePaths, runtime) || runtime === 'get') {
			throw new Error('Unknown runtime: ' + runtime)
		}
		if (!semver.valid(runtimeVersion)) {
			throw new Error('Invalid runtime version: ' + runtimeVersion)
		}
		if (!/^[a-z0-9_]+$/i.test(arch)) {
			throw new Error('Invalid arch: ' + arch)
		}
	}
	async _moveIntoPlace(stagingPath, targetPath) {
		const log = this.log

		// As this may remove an existing directory, be certain it is inside the cache directory
		const relativePath = path.relative(getCacheDir(this.options), targetPath)
		if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
			throw new Error('Refusing to replace directory outside of the cache directory: ' + targetPath)
		}
		for (let attempt = 1; ; attempt++) {
			try {
				await fsp.rename(stagingPath, targetPath)
				return
			} catch (e) {
				if (this._isComplete(targetPath)) {
					// Another process finished downloading first, so use that and discard ours
					log.verbose('DIST', 'Distribution files were downloaded by another process')
					return
				}
				if (attempt >= 10) throw e

				if (e.code === 'EEXIST' || e.code === 'ENOTEMPTY') {
					// An incomplete copy (eg from an older version of cmake-js, or a nodedir) is in the way, so replace it
					const oldPath = stagingPath + '.old'
					await fsp.rename(targetPath, oldPath).catch(() => {})
					await fsp.rm(oldPath, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
				} else if (e.code === 'EPERM' || e.code === 'EBUSY' || e.code === 'EACCES') {
					// Windows can briefly lock newly written files (eg antivirus scanning them), so retry with backoff (~9s total)
					await new Promise((resolve) => setTimeout(resolve, attempt * 200))
				} else {
					throw e
				}
			}
		}
	}
	async _downloadShaSums() {
		if (runtimePaths.get(this.targetOptions).shaSums) {
			const sumUrl = this.externalPath + 'SHASUMS256.txt'
			const log = this.log
			log.http('DIST', '\t- ' + sumUrl)
			return (await this.downloader.downloadString(sumUrl))
				.split('\n')
				.map(function (line) {
					const parts = line.split(/\s+/)
					return {
						getPath: parts[1],
						sum: parts[0],
					}
				})
				.filter(function (i) {
					return i.getPath && i.sum
				})
		} else {
			return null
		}
	}
	async _downloadTar(sums, dir) {
		const log = this.log
		const self = this
		const tarLocalPath = runtimePaths.get(self.targetOptions).tarPath
		const tarUrl = self.externalPath + tarLocalPath
		log.http('DIST', '\t- ' + tarUrl)

		// The downloader verifies the sum before extracting anything
		await this.downloader.downloadTgz(tarUrl, {
			hash: sums ? 'sha256' : null,
			sum: getExpectedSum(sums, tarLocalPath),
			cwd: dir,
			strip: 1,
			filter: function (entryPath, entry) {
				// Only regular files, never symlinks or hardlinks which could point outside of the extraction directory.
				// Skipping directories is fine, tar still creates the parent directories of each file it extracts
				if (entry.type !== 'File' && entry.type !== 'OldFile') return false

				const ext = path.extname(entryPath)
				if (ext && ext.toLowerCase() === '.h') return true

				// The gypi files describe how the runtime was built, which is needed to match its ABI
				const relativePath = entryPath.split('/').slice(1).join('/')
				return GYPI_FILES.includes(relativePath)
			},
		})
	}
	async _downloadLibs(sums, dir) {
		const log = this.log
		const self = this
		if (!environment.isWin) {
			return
		}

		const paths = runtimePaths.get(self.targetOptions)
		for (const dirs of paths.winLibs) {
			const subDir = dirs.dir
			const fn = dirs.name
			const fPath = subDir ? subDir + '/' + fn : fn
			const libUrl = self.externalPath + fPath
			log.http('DIST', '\t- ' + libUrl)

			await fsp.mkdir(path.join(dir, subDir), { recursive: true })

			// The downloader verifies the sum, and removes the file if it doesn't match
			await this.downloader.downloadFile(libUrl, {
				path: path.join(dir, fPath),
				hash: sums ? 'sha256' : null,
				sum: getExpectedSum(sums, fPath),
			})
		}
	}
}

module.exports = Dist
