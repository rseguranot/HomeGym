import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const packager = fileURLToPath(new URL('../../scripts/build-api.mjs', import.meta.url))

it('rechaza el adaptador y el cliente de IA antes de escribir una Lambda desplegable', () => {
  const directory = mkdtempSync(join(tmpdir(), 'homegym-api-fixture-'))
  const entry = join(directory, 'server/lambda.ts')
  const bundle = join(directory, 'private/backend/index.js')
  const client = join(directory, 'node_modules/@aws-sdk/client-bedrock-runtime')
  const build = () => spawnSync(process.execPath, [packager], { cwd: directory, encoding: 'utf8', timeout: 10_000 })
  try {
    mkdirSync(join(directory, 'server/providers'), { recursive: true })
    mkdirSync(client, { recursive: true })
    writeFileSync(join(directory, 'server/providers/nova-lite.ts'), 'export const handler = () => "adaptador ficticio"')
    writeFileSync(join(client, 'index.js'), 'exports.handler = () => "cliente ficticio"')
    for (const path of ['./providers/nova-lite', '@aws-sdk/client-bedrock-runtime']) {
      writeFileSync(entry, 'export { handler } from ' + JSON.stringify(path))
      const rejected = build()
      expect(rejected.status).toBe(1)
      expect(rejected.stderr).toContain('incluye un adaptador de IA de pago')
      expect(existsSync(bundle)).toBe(false)
    }
    writeFileSync(entry, 'export const handler = () => "cuentas ficticias"')
    const accepted = build()
    expect(accepted.status, accepted.stderr).toBe(0)
    expect(existsSync(bundle)).toBe(true)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
