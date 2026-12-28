import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { server } from '../dist/apps/server/service.js'
mkdirSync('data', { recursive: true })
const directory = mkdtempSync('data/e2e-')
const app = await server({ directory, staticRoot: resolve('dist/web') })
await app.listen({ port: 3101, host: '127.0.0.1' })
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    await app.close()
    rmSync(directory, { recursive: true, force: true })
  })
