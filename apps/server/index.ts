import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { server } from './service.js'
import { HomeyProvider } from '../../packages/homey/adapter.js'

process.umask(0o077)
if (existsSync('.env')) process.loadEnvFile('.env')
const {
  HOMEY_ADDRESS: address,
  HOMEY_TOKEN: token,
  LAB_PASSWORD: password,
  DATA_DIR,
  PORT,
  HOST,
  SECURE_COOKIE,
} = process.env
if (!!address !== !!token) throw Error('Set both HOMEY_ADDRESS and HOMEY_TOKEN')
const app = await server({
  directory: DATA_DIR ?? 'data',
  ollamaModel: process.env.OLLAMA_MODEL,
  password,
  logging: true,
  secure: SECURE_COOKIE === 'true',
  staticRoot: resolve('dist/web'),
  live: address && token ? new HomeyProvider({ address, token }) : undefined,
})
await app.listen({ port: Number(PORT ?? 3000), host: HOST ?? '127.0.0.1' })
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
