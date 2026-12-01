import { defineConfig } from 'tsup'

import { keepModules, sourceModules } from '../../scripts/tsup-modules'

export default defineConfig({
  dts: {
    entry: [
      'src/index.ts',
      'src/type/http-error.ts',
      'src/type/sorted-unique-array.ts',
      'src/type/cache-data.ts',
      'src/type/size.ts',
      'src/type/app-route-updater.ts',
    ],
  },
  outDir: 'lib',
  entry: sourceModules,
  format: ['cjs', 'esm'],
  esbuildPlugins: [keepModules],
})
