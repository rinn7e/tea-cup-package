import { defineConfig } from 'tsup'

import { keepModules, sourceModules } from '../../scripts/tsup-modules'

export default defineConfig({
  dts: {
    entry: ['src/index.ts', 'src/component.tsx'],
  },
  outDir: 'lib',
  entry: sourceModules,
  format: ['cjs', 'esm'],
  esbuildPlugins: [keepModules],
})
