import type { Plugin } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'

// Every source file of a package is built to a module of its own, so that a
// bundler can drop the modules an app does not import (with
// `"sideEffects": false` in the package.json). A single bundled chunk that
// every entry re-exports would be kept whole as soon as one export of it is
// used.

/** The entries of a package built module by module: every source file. */
export const sourceModules = [
  'src/**/*.ts',
  'src/**/*.tsx',
  '!src/**/*.d.ts',
  '!src/**/*.test.ts',
  '!src/**/*.test.tsx',
]

const sourceExtensions = ['.ts', '.tsx']

const isSourceFile = (file: string): boolean =>
  sourceExtensions.some((ext) => fs.existsSync(file + ext))

/**
 * Keeps each relative import as an import of the built module, with the file
 * extension Node needs (`.js` for ESM, `.cjs` for CommonJS), instead of
 * bundling the imported file in. A directory import points to its `index`.
 * CSS stays bundled into the CSS file of the entry that imports it.
 */
export const keepModules: Plugin = {
  name: 'keep-modules',
  setup(build) {
    const ext = build.initialOptions.format === 'cjs' ? '.cjs' : '.js'
    build.onResolve({ filter: /^\.\.?(\/|$)/ }, (args) => {
      if (args.kind === 'entry-point' || args.path.endsWith('.css')) {
        return undefined
      } else {
        const target = path.resolve(args.resolveDir, args.path)
        if (isSourceFile(target)) {
          return { path: args.path + ext, external: true }
        } else if (isSourceFile(path.join(target, 'index'))) {
          return {
            path: args.path.replace(/\/$/, '') + '/index' + ext,
            external: true,
          }
        } else {
          return undefined
        }
      }
    })
  },
}
