#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const src = resolve(root, '..')
const homeSrc = process.env.HOME ? resolve(process.env.HOME, 'src') : null
const leylinePath = resolve(root, 'leyline')
const forgePath = resolve(leylinePath, 'forge')
export const LEYLINE_BUILD_TASKS = [':gre-proto:classes', ':domain:classes', ':engine:classes']
const LEYLINE_NESTED_SUBMODULES = ['forge', 'proto/upstream']

export function leylineNestedSubmodulePlan(forgeInitialized, forgeReference) {
  return LEYLINE_NESTED_SUBMODULES.map((path) => ({
    path,
    reference: path === 'forge' && !forgeInitialized ? forgeReference : null,
  }))
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    stdio: 'inherit',
    env: process.env,
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

export const FORGE_INSTALL_ATTEMPTS = 3

export const MAVEN_CENTRAL_MIRROR_SETTINGS = resolve(
  import.meta.dirname,
  'maven-central-mirror.xml',
)

/**
 * Environment for each Forge install attempt. Every attempt passes -e so a
 * failed resolution prints its cause through -q. Retries pass -U, because Maven
 * otherwise reuses a failed download it recorded in the local repository, and
 * resolve from Google's Central mirror, because a runner that cannot reach
 * repo.maven.apache.org fails every attempt against that host. The mvn launcher
 * splits MAVEN_ARGS on whitespace, so a settings path containing whitespace
 * cannot be passed and retries then keep the default repository.
 */
export function forgeInstallEnvironments(env, mirrorSettings = MAVEN_CENTRAL_MIRROR_SETTINGS) {
  const args = (...extra) => [env.MAVEN_ARGS, '-e', ...extra].filter(Boolean).join(' ')
  const mirror = /\s/.test(mirrorSettings) ? [] : ['-gs', mirrorSettings]
  return Array.from({ length: FORGE_INSTALL_ATTEMPTS }, (_, attempt) => ({
    ...env,
    MAVEN_ARGS: attempt === 0 ? args() : args('-U', ...mirror),
  }))
}

// Forge's build resolves plugins from Maven Central, which intermittently fails a download.
function installForge() {
  const attempts = forgeInstallEnvironments(process.env)
  for (const [index, env] of attempts.entries()) {
    const result = spawnSync('just', ['install-forge'], { cwd: leylinePath, stdio: 'inherit', env })
    if (result.status === 0) {
      return
    }
    if (index < attempts.length - 1) {
      console.error(`Forge install attempt ${index + 1} of ${attempts.length} failed; retrying`)
    } else {
      process.exit(result.status ?? 1)
    }
  }
}

function capture(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) {
    return null
  }
  return result.stdout.trim()
}

function isUsableGitReference(path) {
  if (!existsSync(path)) {
    return false
  }
  if (capture('git', ['rev-parse', '--is-shallow-repository'], path) === 'true') {
    return false
  }
  return capture('git', ['rev-parse', '--git-dir'], path) !== null
}

function firstReference(paths) {
  return paths.find((path) => path !== root && isUsableGitReference(path))
}

function submoduleUpdate(path, reference, cwd = root) {
  const args = ['submodule', 'update', '--init']
  if (reference) {
    args.push('--reference', reference)
  }
  args.push(path)
  run('git', args, { cwd })
}

function validatePinnedSubmodule(path, cwd) {
  const expected = capture('git', ['rev-parse', `HEAD:${path}`], cwd)
  const actual = capture('git', ['rev-parse', 'HEAD'], resolve(cwd, path))
  if (!expected || actual !== expected) {
    console.error(
      `${path} checkout ${actual ?? 'missing'} does not match pinned commit ${expected ?? 'unknown'}`,
    )
    process.exit(1)
  }
}

async function main() {
  const leylineReference = firstReference(
    [
      process.env.LEYLINE_REFERENCE,
      resolve(src, 'leyline'),
      resolve(src, 'forge-web', 'leyline'),
      homeSrc && resolve(homeSrc, 'leyline'),
      homeSrc && resolve(homeSrc, 'forge-web', 'leyline'),
    ].filter(Boolean),
  )

  if (leylineReference) {
    console.log(`Using Leyline reference: ${leylineReference}`)
  }
  submoduleUpdate('leyline', leylineReference)
  validatePinnedSubmodule('leyline', root)

  const forgeReference = firstReference(
    [
      process.env.FORGE_REFERENCE,
      resolve(src, 'leyline', 'forge'),
      resolve(src, 'forge-web', 'leyline', 'forge'),
      homeSrc && resolve(homeSrc, 'leyline', 'forge'),
      homeSrc && resolve(homeSrc, 'forge-web', 'leyline', 'forge'),
    ].filter(Boolean),
  )

  const forgeInitialized = existsSync(resolve(forgePath, 'pom.xml'))
  if (!forgeInitialized) {
    if (forgeReference) {
      console.log(`Using Forge reference: ${forgeReference}`)
    }
  }

  for (const { path, reference } of leylineNestedSubmodulePlan(forgeInitialized, forgeReference)) {
    submoduleUpdate(path, reference, leylinePath)
    validatePinnedSubmodule(path, leylinePath)
  }
  installForge()
  if (process.argv.includes('--prepare-only')) {
    return
  }
  run(resolve(leylinePath, 'gradlew'), LEYLINE_BUILD_TASKS, { cwd: leylinePath })

  run('bun', ['install', '--frozen-lockfile'])
  run('bun', ['run', 'css:types'])
  const { chromium } = await import('@playwright/test')
  if (!existsSync(chromium.executablePath())) {
    run('bun', ['x', 'playwright', 'install', '--no-shell', 'chromium'])
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
