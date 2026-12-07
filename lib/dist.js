'use strict'
const environment = require('./environment')
const path = require('path')
const fs = require('fs-extra')
const CMLog = require('./cmLog')
const TargetOptions = require('./targetOptions')
const runtimePaths = require('./runtimePaths')
const Downloader = require('./downloader')
const os = require('os')

function testSum(sums, sum, fPath) {
	const serverSum = sums.find(function (s) {
		return s.getPath === fPath
	})
	if (serverSum && serverSum.sum === sum) {
		return
	}
	throw new Error("SHA sum of file '" + fPath + "' mismatch!")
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
		let headers = false
		let libs = true
		let stat = getStat(this.internalPath)
		if (stat.isDirectory()) {
			if (this.headerOnly) {
				stat = getStat(path.join(this.internalPath, 'include/node/node.h'))
				headers = stat.isFile()
			} else {
				stat = getStat(path.join(this.internalPath, 'src/node.h'))
				if (stat.isFile()) {
					stat = getStat(path.join(this.internalPath, 'deps/v8/include/v8.h'))
					headers = stat.isFile()
				}
			}
			if (environment.isWin) {
				for (const libPath of this.winLibs) {
					stat = getStat(libPath)
					libs = libs && stat.isFile()
				}
			}
		}
		return headers && libs

		function getStat(path) {
			try {
				return fs.statSync(path)
			} catch {
				return {
					isFile: () => false,
					isDirectory: () => false,
				}
			}
		}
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
		log.info('DIST', 'Downloading distribution files to: ' + this.internalPath)
		await fs.ensureDir(this.internalPath)
		const sums = await this._downloadShaSums()
		await Promise.all([this._downloadLibs(sums), this._downloadTar(sums)])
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
	async _downloadTar(sums) {
		const log = this.log
		const self = this
		const tarLocalPath = runtimePaths.get(self.targetOptions).tarPath
		const tarUrl = self.externalPath + tarLocalPath
		log.http('DIST', '\t- ' + tarUrl)

		const sum = await this.downloader.downloadTgz(tarUrl, {
			hash: sums ? 'sha256' : null,
			cwd: self.internalPath,
			strip: 1,
			filter: function (entryPath) {
				if (entryPath === self.internalPath) {
					return true
				}
				const ext = path.extname(entryPath)
				return ext && ext.toLowerCase() === '.h'
			},
		})

		if (sums) {
			testSum(sums, sum, tarLocalPath)
		}
	}
	async _downloadLibs(sums) {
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

			await fs.ensureDir(path.join(self.internalPath, subDir))

			const sum = await this.downloader.downloadFile(libUrl, {
				path: path.join(self.internalPath, fPath),
				hash: sums ? 'sha256' : null,
			})

			if (sums) {
				testSum(sums, sum, fPath)
			}
		}
	}
}

module.exports = Dist
