// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkAndroidUpdate, pollAndroidUpdate } from '../../src/updates/android'

const endpoint = 'https://actualizaciones.example.test/android/version.json'
const manifest = {
  version: '0.2.0',
  url: 'https://actualizaciones.example.test/android/descargar',
  sha256: '0123456789abcdef'.repeat(4),
}
const request = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.stubGlobal('fetch', request)
})

afterEach(() => {
  request.mockReset()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Consulta opcional de actualizaciones Android', () => {
  it('solo solicita el manifiesto y devuelve los tres campos esperados', async () => {
    vi.useFakeTimers()
    request.mockResolvedValue(Response.json({ ...manifest, extra: 'ignorado' }))
    await expect(checkAndroidUpdate(endpoint, '0.1.0')).resolves.toEqual(manifest)
    expect(request).toHaveBeenCalledExactlyOnceWith(endpoint, {
      signal: expect.any(AbortSignal), cache: 'no-store', credentials: 'omit',
      redirect: 'manual', referrerPolicy: 'no-referrer',
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['0.0.0', '0.0.1'], ['0.2.9', '0.2.10'], ['1.9.99', '1.10.0'], ['9.99.99', '10.0.0'],
    ['1.0.9007199254740992', '1.0.9007199254740993'],
  ])('compara por componente numérico de %s a %s', async (installed, version) => {
    const update = { ...manifest, version, sha256: 'AF'.repeat(32) }
    request.mockResolvedValue(Response.json(update))
    await expect(checkAndroidUpdate(endpoint, installed)).resolves.toEqual(update)
  })

  it.each(['0.2.0', '0.2.1', '0.10.0', '1.0.0'])('descarta la misma versión o una anterior a %s', async version => {
    request.mockResolvedValue(Response.json(manifest))
    await expect(checkAndroidUpdate(endpoint, version)).resolves.toBeNull()
  })

  it.each(['', '0.2', 'v1.0.0', '01.0.0', '0.02.0', '0.2.00', '1.2.3-beta', '1.2.3+build', '1.2.3.4', ' 1.2.3'])(
    'descarta el formato de versión %j tanto local como remoto', async version => {
      await expect(checkAndroidUpdate(endpoint, version)).resolves.toBeNull()
      expect(request).not.toHaveBeenCalled()
      request.mockResolvedValue(Response.json({ ...manifest, version }))
      await expect(checkAndroidUpdate(endpoint, '0.1.0')).resolves.toBeNull()
    },
  )

  it.each([
    '', '/version.json', 'http://actualizaciones.example.test', 'https://', 'https:example.test',
    'https://usuario@actualizaciones.example.test', 'https://usuario:clave@example.test/version.json',
    endpoint + '?token=ejemplo', endpoint + '#ejemplo', 'https://example.test:99999/version.json',
  ])('no consulta un endpoint no admitido %j', async source => {
    await expect(checkAndroidUpdate(source, '0.1.0')).resolves.toBeNull()
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    '/descargar', 'http://actualizaciones.example.test/descargar', 'https://descargas.example.test',
    'https://actualizaciones.example.test:8443/', 'https://actualizaciones.example.test.otro.test',
    'https://ejemplo@actualizaciones.example.test', 'https://usuario:clave@actualizaciones.example.test',
    'https://actualizaciones.example.test@otro.test', 'https://actualizaciones.example.test/archivo.APK',
    'https://actualizaciones.example.test/archivo%2eapk', 'javascript:void(0)', manifest.url + '?firma=ejemplo',
    manifest.url + '#token=ejemplo', manifest.url + '\n', null, 42,
  ])('descarta una página de descarga no admitida %j', async url => {
    request.mockResolvedValue(Response.json({ ...manifest, url }))
    await expect(checkAndroidUpdate(endpoint, '0.1.0')).resolves.toBeNull()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each(['', 'a'.repeat(63), 'A'.repeat(65), 'g'.repeat(64), 123, null])('rechaza el SHA-256 %j', async sha256 => {
    request.mockResolvedValue(Response.json({ ...manifest, sha256 }))
    await expect(checkAndroidUpdate(endpoint, '0.1.0')).resolves.toBeNull()
  })

  it('ignora errores HTTP, redirecciones, errores de red y JSON incompleto o mal formado', async () => {
    const redirected = Response.json(manifest)
    Object.defineProperty(redirected, 'redirected', { value: true })
    const external = Response.json(manifest)
    Object.defineProperty(external, 'url', { value: 'https://otro.example.test/version.json' })
    request.mockRejectedValueOnce(new TypeError('Sin conexión'))
    await expect(checkAndroidUpdate(endpoint, '0.1.0')).resolves.toBeNull()
    for (const response of [
      Response.json(manifest, { status: 503 }), redirected, external, new Response('sin JSON'),
      Response.json(null), Response.json([]), Response.json({}), Response.json({ ...manifest, version: 2 }),
    ]) {
      request.mockResolvedValueOnce(response)
      await expect(checkAndroidUpdate(endpoint, '0.1.0')).resolves.toBeNull()
    }
  })

  it('distingue una consulta interrumpida de un anuncio retirado o inválido', async () => {
    const interrupted = Response.json(manifest)
    vi.spyOn(interrupted, 'json').mockRejectedValue(new TypeError('Conexión interrumpida'))
    request.mockRejectedValueOnce(new TypeError('Sin conexión'))
      .mockResolvedValueOnce(interrupted).mockResolvedValueOnce(new Response(null, { status: 503 }))
    for (const status of ['unreachable', 'unreachable', 'unreachable']) {
      await expect(pollAndroidUpdate(endpoint, '0.1.0')).resolves.toEqual({ status })
    }
    for (const response of [new Response(null, { status: 404 }), new Response(null, { status: 410 }),
      Response.redirect(manifest.url), new Response('JSON ilegible'), Response.json({ ...manifest, version: '0.1.0' })]) {
      request.mockResolvedValueOnce(response)
      await expect(pollAndroidUpdate(endpoint, '0.1.0')).resolves.toEqual({ status: 'absent' })
    }
  })

  it.each(['conexión', 'lectura del JSON'])('cancela a los ocho segundos durante la %s', async phase => {
    vi.useFakeTimers()
    // La promesa simulada no responde al aborto. La consulta debe terminar igualmente.
    if (phase === 'conexión') {
      request.mockReturnValue(new Promise(() => {}))
    } else {
      const response = Response.json(manifest)
      vi.spyOn(response, 'json').mockReturnValue(new Promise(() => {}))
      request.mockResolvedValue(response)
    }
    const result = pollAndroidUpdate(endpoint, '0.1.0')
    const signal = request.mock.calls[0]![1]!.signal!
    await vi.advanceTimersByTimeAsync(7999)
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signal.aborted).toBe(true)
    await expect(result).resolves.toEqual({ status: 'unreachable' })
    expect(vi.getTimerCount()).toBe(0)
  })
})
