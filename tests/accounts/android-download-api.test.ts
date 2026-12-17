import { describe, expect, it, vi } from 'vitest'
import { createAndroidDownloadApi } from '../../server/api'
import { memoryStore } from '../../server/store'
import { Denied } from '../../server/port'

const origin = 'https://app.example.test'
const identity = { sub: 'titular-ficticio', name: 'Ana', email: 'ana@example.test' }
const store = memoryStore()
const config = {
  origin, store, ownerSub: 'propietario-ficticio', allowTeens: false,
  authenticate: async (token: string) => {
    if (token !== 'credencial-ficticia') throw new Error('Identidad inválida')
    return identity
  },
}
const request = {
  method: 'POST', headers: {
    origin, 'content-type': 'application/json', authorization: 'Bearer credencial-ficticia',
  }, body: '{}',
}
const release = {
  version: '0.15.0', versionCode: 15, sha256: '0'.repeat(64),
  expiresAt: 2_000_000_000_000, url: 'https://versiones.example.test/archivo',
}

describe('endpoint privado de Android', () => {
  it('solo contacta al emisor tras comprobar el origen, credenciales y solicitud vacía', async () => {
    const issue = vi.fn(async () => release)
    const api = createAndroidDownloadApi(config, issue)
    for (const [input, expected] of [
      [{ method: 'GET' }, 405],
      [{ headers: { ...request.headers, origin: 'https://otro.example.test' } }, 403],
      [{ headers: { ...request.headers, authorization: '' } }, 401],
      [{ headers: { ...request.headers, authorization: 'Bearer distinta' } }, 401],
      [{ body: '{ "version": "0.15.0" }' }, 400],
      [{ body: ' '.repeat(63) + '{}' }, 400],
    ] as const) {
      expect((await api({ ...request, ...input })).statusCode).toBe(expected)
    }
    expect(issue).not.toHaveBeenCalled()

    const response = await api(request)
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toContain('no-store')
    expect(JSON.parse(response.body)).toEqual(release)
    expect(issue).toHaveBeenCalledExactlyOnceWith(store, expect.objectContaining({
      identity, allowTeens: false, now: expect.any(Number),
    }))
  })

  it('conserva el cierre por defecto y no entrega datos al rechazar la autorización', async () => {
    expect((await createAndroidDownloadApi(config)(request)).statusCode).toBe(403)
    const restricted = createAndroidDownloadApi(config, async () => {
      throw new Denied('Descarga restringida.')
    })
    const response = await restricted(request)
    expect(response.statusCode).toBe(403)
    expect(JSON.parse(response.body)).toEqual({ error: 'Descarga restringida.' })
  })
})
