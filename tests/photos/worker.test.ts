import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  client: vi.fn(() => ({})),
  transport: vi.fn(() => ({})),
  store: vi.fn(() => ({})),
  retry: vi.fn(async () => ({ pendingProfiles: 2 })),
}))
vi.mock('../../server/photos/aws-client', () => ({ createPhotoAwsClient: mocks.client }))
vi.mock('../../server/photos/transport', () => ({ createPhotoTransport: mocks.transport }))
vi.mock('../../server/store', () => ({ dynamoStore: mocks.store }))
vi.mock('../../server/photos', () => ({ progressPhotos: () => ({ retryPending: mocks.retry }) }))

function enabled() {
  vi.stubEnv('PROGRESS_PHOTO_CLEANUP', 'enabled')
  vi.stubEnv('PROGRESS_PHOTOS_BUCKET', 'homegym-photos-example')
  vi.stubEnv('PROGRESS_PHOTO_DELETE_ROLE_ARN', 'arn:aws:iam::000000000001:role/PhotoDeleteTest')
  vi.stubEnv('AWS_REGION', 'us-east-1')
  vi.stubEnv('TABLE_NAME', 'HomeGymTest')
}
const context = (remaining = 60_000) => ({ getRemainingTimeInMillis: () => remaining })

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  vi.useRealTimers()
  vi.resetModules()
})

describe('Limpiador de fotos del servidor', () => {
  it('no abre clientes sin habilitación explícita', async () => {
    vi.stubEnv('PROGRESS_PHOTO_CLEANUP', 'false')
    const { handler } = await import('../../server/photo-worker')
    await expect(handler({}, context())).resolves.toEqual({ status: 'disabled' })
    expect(mocks.client).not.toHaveBeenCalled()
    expect(mocks.store).not.toHaveBeenCalled()
    expect(mocks.retry).not.toHaveBeenCalled()
  })

  it('restringe la acción y reserva tiempo, sin usar los parámetros del evento', async () => {
    enabled()
    vi.useFakeTimers()
    vi.setSystemTime(100_000)
    const { handler } = await import('../../server/photo-worker')
    const event = { profileId: 'ajeno', maxDeletes: 400, deadline: 300_000 }
    await expect(handler(event, context())).resolves.toEqual({ status: 'ran', pendingProfiles: 2 })
    await expect(handler(event, context(12_500))).resolves.toEqual({ status: 'ran', pendingProfiles: 2 })
    await expect(handler(event, context(4_999))).resolves.toEqual({ status: 'deferred' })
    expect(mocks.client).toHaveBeenCalledWith({ region: 'us-east-1', bucket: 'homegym-photos-example',
      roleArn: 'arn:aws:iam::000000000001:role/PhotoDeleteTest', allowedActions: ['DeleteObject'] })
    expect(mocks.store).toHaveBeenCalledWith('HomeGymTest')
    expect(mocks.retry.mock.calls).toEqual([[{ deadline: 145_000 }], [{ deadline: 107_500 }]])
  })

  it('falla cerrado si falta configuración y oculta el error del proveedor', async () => {
    enabled()
    vi.stubEnv('PROGRESS_PHOTO_DELETE_ROLE_ARN', '')
    await expect(import('../../server/photo-worker')).rejects.toThrow('Falta la configuración del limpiador de fotos.')
    expect(mocks.client).not.toHaveBeenCalled()
    vi.resetModules()
    enabled()
    mocks.retry.mockRejectedValueOnce(new Error('ruta privada de ejemplo'))
    const { handler } = await import('../../server/photo-worker')
    await expect(handler({}, context())).rejects.toThrow('No se completó la limpieza de fotos de esta ejecución.')
  })
})
