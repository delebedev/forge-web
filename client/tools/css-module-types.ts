import { randomUUID } from 'node:crypto'
import { existsSync, globSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Plugin } from 'vite'

const sourceDir = fileURLToPath(new URL('../src', import.meta.url))
const stylesheetSuffix = '.module.css'
const declarationSuffix = '.d.ts'

function generateDeclaration(cssPath: string) {
  const declarationPath = `${cssPath}${declarationSuffix}`
  if (!existsSync(cssPath)) {
    rmSync(declarationPath, { force: true })
    return
  }
  const classes = new Set(
    [...readFileSync(cssPath, 'utf8').matchAll(/\.([_a-zA-Z][\w-]*)/g)].map((match) => match[1]!),
  )
  const declaration = [
    'declare const styles: {',
    ...[...classes].sort().map((name) => `  readonly ${JSON.stringify(name)}: string`),
    '}',
    '',
    'export default styles',
    '',
  ].join('\n')
  if (existsSync(declarationPath) && readFileSync(declarationPath, 'utf8') === declaration) {
    return
  }

  // Replace atomically so an editor or a parallel type check sees a complete declaration.
  const temporaryPath = `${declarationPath}.${randomUUID()}.local`
  try {
    writeFileSync(temporaryPath, declaration)
    renameSync(temporaryPath, declarationPath)
  } finally {
    rmSync(temporaryPath, { force: true })
  }
}

function generateDeclarations() {
  for (const path of globSync(`**/*${stylesheetSuffix}`, { cwd: sourceDir })) {
    generateDeclaration(join(sourceDir, path))
  }
  for (const path of globSync(`**/*${stylesheetSuffix}${declarationSuffix}`, { cwd: sourceDir })) {
    const declarationPath = join(sourceDir, path)
    if (!existsSync(declarationPath.slice(0, -declarationSuffix.length))) {
      rmSync(declarationPath, { force: true })
    }
  }
}

export function cssModuleTypes(): Plugin {
  const update = (path: string) => {
    if (path.startsWith(sourceDir + sep) && path.endsWith(stylesheetSuffix)) {
      generateDeclaration(path)
    }
  }
  return {
    name: 'forge-web-css-module-types',
    configResolved: generateDeclarations,
    configureServer(server) {
      server.watcher.on('add', update).on('change', update).on('unlink', update)
    },
  }
}

if (import.meta.main) {
  generateDeclarations()
}
