import { defineConfig } from 'tsup'

import { keepModules, sourceModules } from '../../scripts/tsup-modules'

export default defineConfig({
  dts: {
    entry: ['src/index.ts'],
  },
  outDir: 'lib',
  entry: sourceModules,
  format: ['cjs', 'esm'],
  esbuildPlugins: [keepModules],
})
