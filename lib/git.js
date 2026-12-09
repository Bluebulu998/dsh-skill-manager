
/**
 * Running git from the plugin.
 *
 * The DSH Windows sandbox denies pipe handles, so a piped spawn fails with
 * EPERM. The child therefore writes into temp files that are opened as file
 * descriptors, the same way the skills CLI runner does it.
 *
 * Git is used instead of the GitHub REST API because the API allows only a
 * few dozen requests an hour without a token, while one check run touches
 * every source. The git protocol is not metered that way, and it is the
 * mechanism the skills CLI itself falls back to when the API is exhausted.
 *
 * Credentials are never asked for interactively: a repository that needs
 * authentication has to fail fast instead of hanging the check.
 */

import { spawn } from 'node:child_process'
import { closeSync, openSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DEFAULT_TIMEOUT_MS = 180_000
const DEFAULT_TEMP_DIR = tmpdir()

/**
 * Build a runner for git commands.
 *
 * The returned function takes the argument list and returns the exit code
 * together with what the child wrote to stdout and stderr. It never rejects:
 * a failed command is a normal answer here.
 *
 * @param options.spawnFn - the spawn implementation, injectable for tests.
 * @param options.tempDir - where the output files are written.
 * @param options.env - the environment the child inherits.
 */
export function createGitRunner({
  spawnFn = spawn,
  tempDir = DEFAULT_TEMP_DIR,
  env = process.env,
} = {}) {
  return async function runGit(args, { cwd, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const stamp = `dsh-skill-manager-git-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const outPath = join(tempDir, `${stamp}.out`)
    const errPath = join(tempDir, `${stamp}.err`)
    let outFd
    let errFd
    try {
      outFd = openSync(outPath, 'w')
      errFd = openSync(errPath, 'w')
    } catch (error) {
      return { ok: false, code: null, stdout: '', stderr: String(error?.message ?? error), spawnError: true }
    }

    const outcome = await new Promise((done) => {
      let settled = false
      const finish = (value) => {
        if (settled) return
        settled = true
        done(value)
      }
      let child
      try {
        child = spawnFn('git', args, {
          cwd,
          env: {
            ...env,
            // A repository that needs a credential must fail, not wait for
            // somebody to type one into a terminal nobody sees.
            GIT_TERMINAL_PROMPT: '0',
            GIT_SSH_COMMAND: env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes',
          },
          // No shell: the arguments are a list, so nothing in them can be
          // interpreted as a command.
          shell: false,
          stdio: ['ignore', outFd, errFd],
          windowsHide: true,
        })
      } catch (error) {
        finish({ code: null, spawnError: String(error?.message ?? error), spawnCode: error?.code })
        return
      }
      const timer = setTimeout(() => {
        try { child.kill() } catch { /* the child may already be gone */ }
        finish({ code: null, spawnError: 'timeout', timedOut: true })
      }, timeoutMs)
      child.once('error', (error) => {
        clearTimeout(timer)
        finish({ code: null, spawnError: String(error?.message ?? error), spawnCode: error?.code })
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        finish({ code: typeof code === 'number' ? code : null })
      })
    })

    try { closeSync(outFd) } catch { /* already closed */ }
    try { closeSync(errFd) } catch { /* already closed */ }
    const stdout = readText(outPath)
    const stderr = readText(errPath)
    try { rmSync(outPath, { force: true }) } catch { /* a leftover file is harmless */ }
    try { rmSync(errPath, { force: true }) } catch { /* a leftover file is harmless */ }

    if (outcome.spawnError !== undefined) {
      return {
        ok: false,
        code: null,
        stdout,
        stderr,
        spawnError: true,
        // `git` itself not being installed is the one spawn failure worth
        // telling apart: the caller has to fall back to another transport.
        missing: outcome.spawnCode === 'ENOENT',
        message: outcome.spawnError,
        timedOut: outcome.timedOut === true,
      }
    }
    return { ok: outcome.code === 0, code: outcome.code, stdout, stderr }
  }
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}
