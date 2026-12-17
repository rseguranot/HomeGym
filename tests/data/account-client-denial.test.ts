// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://app.example.test/"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const oidc = vi.hoisted(() => ({ getUser: vi.fn(), removeUser: vi.fn() }))
vi.mock('oidc-client-ts', () => ({
  UserManager: class { getUser = oidc.getUser; removeUser = oidc.removeUser },
  WebStorageStateStore: class {},
}))

const tokenKey = 'hg-lab-token'
const fetchAccount = vi.fn<typeof fetch>()
const rejection = (status: number, error = 'Operación denegada.') => new Response(
  JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } },
)

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('MODE', 'lab')
  vi.stubGlobal('fetch', fetchAccount)
  sessionStorage.setItem(tokenKey, 'sesion-ana')
})

afterEach(() => {
  fetchAccount.mockReset()
  oidc.getUser.mockReset()
  oidc.removeUser.mockReset()
  sessionStorage.clear()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function pauseResponse() {
  let complete!: (response: Response) => void
  let requested!: () => void
  const started = new Promise<void>(resolve => { requested = resolve })
  fetchAccount.mockImplementationOnce(() => new Promise(resolve => {
    complete = resolve
    requested()
  }))
  return { started, reply: (status: number) => complete(rejection(status)) }
}

const client = () => import('../../src/data/accountClient')
type Client = Awaited<ReturnType<typeof client>>
const routes = [
  ['cuentas', (api: Client, signal?: AbortSignal) => api.sendCommand({ type: 'readReminders' }, signal)],
  ['coach', (api: Client, signal?: AbortSignal) => api.sendLabCoach({ type: 'status' }, signal ?? new AbortController().signal)],
] as const

describe('fotos privadas de Progreso', () => {
  const owner = { profileId: '00000000-0000-4000-8000-000000000001', familyId: '00000000-0000-4000-8000-000000000002' }
  const photoId = '00000000-0000-4000-8000-000000000003'
  const photo = { ...owner, photoId, kind: 'photo', date: '2026-12-17' }
  const command = { type: 'read', photoId } as const
  const bytes = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSaQAAAAASUVORK5CYII='
  const payload = new URL('https://api.example.test/account/progress-photos')

  function pilot() {
    vi.stubEnv('MODE', 'pilot')
    vi.stubEnv('VITE_ACCOUNT_API', 'https://api.example.test/account')
    vi.stubEnv('VITE_COGNITO_DOMAIN', 'https://demo.auth.us-east-1.amazoncognito.com')
    vi.stubEnv('VITE_COGNITO_ISSUER', 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Fixture')
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'fixture')
    oidc.getUser.mockResolvedValue({ id_token: 'credencial-ficticia', expired: false })
  }

  function photoResponse(entry = photo) {
    return new Response(JSON.stringify({ entry, file: { format: 'png', base64: bytes } }), { status: 200 })
  }

  it('usa la sesión del piloto y entrega solo el Blob de su titular', async () => {
    pilot()
    const api = await client()
    fetchAccount.mockResolvedValueOnce(photoResponse())
    const result = await api.requestProgressPhoto(command, owner)
    expect(result.entry).toEqual(photo)
    expect(result.blob).toMatchObject({ type: 'image/png', size: atob(bytes).length })
    expect(fetchAccount).toHaveBeenCalledOnce()
    expect(fetchAccount).toHaveBeenCalledWith(payload, expect.objectContaining({ method: 'POST',
      cache: 'no-store', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer credencial-ficticia' }, body: JSON.stringify(command) }))
  })

  it('rechaza el laboratorio y una respuesta ajena', async () => {
    const lab = await client()
    await expect(lab.requestProgressPhoto(command, owner)).rejects.toThrow('piloto familiar')
    expect(fetchAccount).not.toHaveBeenCalled()
    vi.resetModules()
    pilot()
    const api = await client()
    fetchAccount.mockResolvedValueOnce(photoResponse({ ...photo, familyId: photoId }))
    await expect(api.requestProgressPhoto(command, owner)).rejects.toThrow('verificar la respuesta')
  })

  it('descarta fotos después de salir o cancelar la operación', async () => {
    pilot()
    const api = await client()
    fetchAccount.mockImplementationOnce(async () => {
      oidc.getUser.mockResolvedValue(null)
      return photoResponse()
    })
    await expect(api.requestProgressPhoto(command, owner)).rejects.toMatchObject({ name: 'AbortError' })
    pilot()
    const controller = new AbortController()
    fetchAccount.mockImplementationOnce(async () => {
      controller.abort()
      return photoResponse()
    })
    await expect(api.requestProgressPhoto(command, owner, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

it('avisa por 403 de una operación y del coach, excluye view y permite cancelar la suscripción', async () => {
  const api = await client()
  const listener = vi.fn()
  const stop = api.watchAccountDenial(listener)
  fetchAccount.mockImplementation(async () => rejection(403))

  await expect(api.sendCommand({ type: 'view' })).rejects.toMatchObject({ status: 403 })
  expect(listener).not.toHaveBeenCalled()
  for (const [, send] of routes) {
    await expect(send(api)).rejects.toMatchObject({ status: 403, message: 'Operación denegada.' })
  }
  expect(listener).toHaveBeenCalledTimes(2)
  expect(sessionStorage.getItem(tokenKey)).toBe('sesion-ana')
  stop()
  await expect(routes[0][1](api)).rejects.toMatchObject({ status: 403 })
  expect(listener).toHaveBeenCalledTimes(2)
})

it('un 401 de view retira la credencial sin reactivar la suscripción', async () => {
  const api = await client()
  const listener = vi.fn()
  api.watchAccountDenial(listener)
  fetchAccount.mockResolvedValueOnce(rejection(401))
  await expect(api.sendCommand({ type: 'view' })).rejects.toBeInstanceOf(api.Expired)
  expect(sessionStorage.getItem(tokenKey)).toBeNull()
  expect(listener).not.toHaveBeenCalled()
})

describe.each(routes)('%s', (_, send) => {
  it.each([401, 403])('ignora un %i tardío después de cambiar de credencial', async status => {
    const api = await client()
    const listener = vi.fn()
    api.watchAccountDenial(listener)
    const { started, reply } = pauseResponse()
    const pending = send(api)
    await started
    sessionStorage.setItem(tokenKey, 'sesion-eva')
    reply(status)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(sessionStorage.getItem(tokenKey)).toBe('sesion-eva')
    expect(listener).not.toHaveBeenCalled()
  })

  it.each([401, 403])('ignora un %i después de cancelar la operación', async status => {
    const api = await client()
    const listener = vi.fn()
    api.watchAccountDenial(listener)
    const controller = new AbortController()
    const { started, reply } = pauseResponse()
    const pending = send(api, controller.signal)
    await started
    controller.abort()
    reply(status)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(sessionStorage.getItem(tokenKey)).toBe('sesion-ana')
    expect(listener).not.toHaveBeenCalled()
  })

  it('borra la credencial ante un 401 vigente, avisa y conserva Expired', async () => {
    const api = await client()
    const listener = vi.fn(() => sessionStorage.getItem(tokenKey))
    api.watchAccountDenial(listener)
    fetchAccount.mockResolvedValueOnce(rejection(401))
    await expect(send(api)).rejects.toBeInstanceOf(api.Expired)
    expect(sessionStorage.getItem(tokenKey)).toBeNull()
    expect(listener).toHaveBeenCalledOnce()
    expect(listener).toHaveReturnedWith(null)
  })
})

function federation() {
  vi.stubEnv('MODE', 'production')
  vi.stubEnv('VITE_ACCOUNT_API', 'https://api.example.test/account')
  vi.stubEnv('VITE_COGNITO_ISSUER', 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test')
  vi.stubEnv('VITE_COGNITO_DOMAIN', 'https://fixture.auth.us-east-1.amazoncognito.com')
  vi.stubEnv('VITE_COGNITO_CLIENT_ID', 'cliente-ficticio')
}

it('protege la cuenta federada nueva de un 401 o 403 anterior y elimina solamente la credencial vigente', async () => {
  federation()
  let user: { id_token: string; expired: boolean } | null = null
  oidc.getUser.mockImplementation(async () => user)
  oidc.removeUser.mockImplementation(async () => { user = null })
  const api = await client()
  const listener = vi.fn()
  api.watchAccountDenial(listener)

  for (const status of [401, 403]) {
    user = { id_token: 'sesion-anterior', expired: false }
    const { started, reply } = pauseResponse()
    const pending = api.sendCommand({ type: 'readReminders' })
    await started
    user = { id_token: 'sesion-nueva', expired: false }
    reply(status)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(oidc.removeUser).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
  }
  fetchAccount.mockResolvedValueOnce(rejection(403)).mockResolvedValueOnce(rejection(401))
  await expect(api.sendCommand({ type: 'readReminders' })).rejects.toMatchObject({ status: 403 })
  expect(listener).toHaveBeenCalledOnce()
  await expect(api.sendCommand({ type: 'readReminders' })).rejects.toBeInstanceOf(api.Expired)
  expect(oidc.removeUser).toHaveBeenCalledOnce()
  expect(listener).toHaveBeenCalledTimes(2)
})

it.each(['sesión nueva', 'enlace nuevo', 'misma sesión y enlace'])(
  'entrega el recibo de borrado y protege la invitación cuando hay %s',
  async change => {
    const api = await client()
    sessionStorage.setItem('hg-invite', 'enlace-anterior')
    const result = { deletedProfileId: 'ana', view: { status: 'invitedOnly' } }
    let reply!: (response: Response) => void
    fetchAccount.mockImplementationOnce(() => new Promise(resolve => { reply = resolve }))
    const pending = api.sendCommand({ type: 'delete', confirm: true })
    await vi.waitFor(() => expect(fetchAccount).toHaveBeenCalledOnce())
    if (change === 'sesión nueva') sessionStorage.setItem(tokenKey, 'sesion-eva')
    if (change === 'enlace nuevo') sessionStorage.setItem('hg-invite', 'enlace-nuevo')
    reply(Response.json(result))
    await expect(pending).resolves.toEqual(result)
    const expected = change === 'sesión nueva' ? 'enlace-anterior' : change === 'enlace nuevo' ? 'enlace-nuevo' : null
    expect(sessionStorage.getItem('hg-invite')).toBe(expected)
  },
)

it('una lectura de una sesión vencida no elimina la credencial por su cuenta', async () => {
  federation()
  const api = await client()
  oidc.getUser.mockResolvedValue({ id_token: 'sesion-vencida', expired: true })
  await expect(api.sendCommand({ type: 'view' })).rejects.toBeInstanceOf(api.Expired)
  expect(oidc.removeUser).not.toHaveBeenCalled()
  expect(fetchAccount).not.toHaveBeenCalled()
})

it('el observador omite Expired si una credencial nueva aparece al completar la limpieza', async () => {
  federation()
  const api = await client()
  const expired = vi.fn()
  let finish!: () => void
  oidc.getUser.mockResolvedValueOnce({ id_token: 'sesion-vencida', expired: true, profile: { exp: 1 } })
  oidc.removeUser.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
  const stop = api.watchExpiry(expired)
  try {
    await vi.waitFor(() => expect(oidc.removeUser).toHaveBeenCalledOnce())
    oidc.getUser.mockResolvedValue({ id_token: 'sesion-nueva', expired: false })
    finish()
    await vi.waitFor(() => expect(oidc.getUser).toHaveBeenCalledTimes(2))
    expect(expired).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})
