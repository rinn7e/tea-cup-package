// Bundles, with Vite, a file that imports only `EqAlways` from the built
// package (`lib/`), and fails when the bundle is larger than a small budget or
// holds code of io-ts or remote-data: one small import must not pull in the
// whole prelude. Run after the build (`pnpm run build` runs it).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const budgetBytes = 2 * 1024

// Strings that only io-ts or remote-data hold, and that minifying keeps.
const forbidden = ['Partial<', 'RemoteInitial', 'RemoteSuccess']

const libIndex = fileURLToPath(new URL('../lib/index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tea-cup-prelude-shake-'))
const entry = path.join(root, 'main.js')
fs.writeFileSync(
  entry,
  `import { EqAlways } from ${JSON.stringify(libIndex)}\n` +
    `console.log(EqAlways.equals(1, 2))\n`,
)

try {
  const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: true,
      rollupOptions: { input: entry },
    },
  })
  const outputs = Array.isArray(result) ? result : [result]
  const code = outputs
    .flatMap((o) => o.output)
    .filter((chunk) => chunk.type === 'chunk')
    .map((chunk) => chunk.code)
    .join('\n')
  const size = Buffer.byteLength(code)
  const found = forbidden.filter((word) => code.includes(word))
  console.log(`import { EqAlways }: ${size} B (budget ${budgetBytes} B)`)
  if (size > budgetBytes || found.length > 0) {
    console.error(
      `Tree-shaking check failed: ${size} B` +
        (found.length > 0 ? `, holds ${found.join(', ')}` : ''),
    )
    process.exitCode = 1
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
