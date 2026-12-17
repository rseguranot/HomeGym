// Laboratorio aislado solo en loopback. Este módulo no forma parte de la Lambda.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, relative, join } from 'node:path'
import { createApi, headers } from './api'
import { kitchenBytes } from './commands'
import { memoryStore } from './store'
import { labOwner, labExecute, labCoach } from './lab-coach'
import { Denied } from './port'
import type { Identity } from '../src/contracts/accounts'
import { labProfiles } from '../src/contracts/lab'

const port = Number(process.env.HG_LAB_PORT || 4185)
const host = '127.0.0.1:' + port,
  origin = 'http://' + host
const files = new Map<string, Buffer>()
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
}
for (const dir of readdirSync('private/lab', { recursive: true, withFileTypes: true })) {
  if (!dir.isFile() || !mime[extname(dir.name)]) continue
  const file = join(dir.parentPath, dir.name)
  files.set('/' + relative('private/lab', file).replaceAll('\\', '/'), readFileSync(file))
}
const keys = new Map<string, Identity>()
const store = memoryStore()
const api = createApi({
  origin,
  store,
  ownerSub: labOwner.sub,
  allowTeens: true,
  allowCrossAccountRecovery: true,
  execute: labExecute,
  authenticate: async (key) => {
    const user = keys.get(key)
    if (!user) throw new Error()
    return user
  },
})
const server = createServer(async (req, res) => {
  const fail = (code: number) =>
    res.writeHead(code, headers).end('{"error":"Solicitud de prueba no válida"}')
  if (req.headers.host !== host) return fail(403)
  const path = req.url?.split('?')[0] ?? ''
  if (req.method === 'GET') {
    const name =
      path === '/' ? '/index.html' : path === '/simulador/' ? '/simulador/index.html' : path
    const file = files.get(name)
    if (!file) return fail(404)
    return res
      .writeHead(200, {
        'Content-Type': mime[extname(name)],
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': name === '/index.html' ? 'SAMEORIGIN' : 'DENY',
        'Content-Security-Policy':
          name === '/index.html' ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
      })
      .end(file)
  }
  if (
    req.method !== 'POST' ||
    req.headers.origin !== origin ||
    req.headers['content-type'] !== 'application/json'
  )
    return fail(403)
  try {
    const chunks: Buffer[] = []
    let length = 0
    for await (const chunk of req) {
      length += chunk.length
      if (length > (path === '/account' ? kitchenBytes : 16384)) return fail(413)
      chunks.push(chunk)
    }
    const body = Buffer.concat(chunks).toString()
    if (path === '/session') {
      const user = labProfiles.find((p) => p.sub === JSON.parse(body)?.sub)
      if (!user) return fail(403)
      const key = randomBytes(32).toString('hex')
      keys.set(key, user)
      return res.writeHead(200, headers).end(JSON.stringify({ key }))
    }
    if (path === '/logout') {
      keys.delete(req.headers.authorization?.slice(7) ?? '')
      return res.writeHead(200, headers).end('{}')
    }
    if (path === '/coach') {
      const key = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1]
      const identity = key && keys.get(key)
      if (!key || !identity) return fail(401)
      try {
        const result = await labCoach(
          store,
          { identity, ownerSub: labOwner.sub, now: Date.now(), allowTeens: true },
          body,
          () => keys.get(key) === identity,
        )
        return res.writeHead(200, headers).end(JSON.stringify(result))
      } catch (error) {
        if (error instanceof Denied)
          return res.writeHead(error.status, headers).end(JSON.stringify({ error: error.message }))
        return fail(503)
      }
    }
    if (path !== '/account') return fail(404)
    const response = await api({
      body,
      method: 'POST',
      headers: {
        origin,
        authorization: req.headers.authorization,
        'content-type': 'application/json',
      },
    })
    res.writeHead(response.statusCode, response.headers).end(response.body)
  } catch {
    return fail(400)
  }
})
server.listen(port, '127.0.0.1', () => console.log('HomeGym · Laboratorio de cuentas · ' + origin))
