'use strict'
const spawn = require('child_process').spawn
const execFile = require('child_process').execFile
const log = require('./logger')

const processHelpers = {
	run: function (command, options) {
		if (!options) options = {}

		return new Promise(function (resolve, reject) {
			const env = Object.assign({}, process.env)
			if (env.Path && env.PATH) {
				if (env.Path !== env.PATH) {
					env.PATH = env.Path + ';' + env.PATH
				}
				delete env.Path
			}
			const capture = !options.silent && log.capture
			const child = spawn(command[0], command.slice(1), {
				cwd: options.cwd,
				stdio: options.silent ? 'ignore' : capture ? ['inherit', 'pipe', 'pipe'] : 'inherit',
				env,
			})
			if (capture) {
				child.stdout.on('data', (data) => capture(data.toString()))
				child.stderr.on('data', (data) => capture(data.toString()))
			}
			let ended = false
			child.on('error', function (e) {
				if (!ended) {
					reject(e)
					ended = true
				}
			})
			child.on('exit', function (code, signal) {
				if (!ended) {
					if (code === 0) {
						resolve()
					} else {
						reject(new Error('Process terminated: ' + (code !== null ? code : signal)))
					}
					ended = true
				}
			})
		})
	},
	execFile: function (command) {
		return new Promise(function (resolve, reject) {
			execFile(command[0], command.slice(1), function (err, stdout, stderr) {
				if (err) {
					reject(new Error(err.message + '\n' + (stdout || stderr)))
				} else {
					resolve(stdout)
				}
			})
		})
	},
}

module.exports = processHelpers
