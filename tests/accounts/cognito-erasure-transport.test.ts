import { describe, expect, it, vi } from 'vitest'
import { pendingCognitoErasures, stageCognitoErasure } from '../../server/accounts/cognito-erasure'
import {
  createCognitoErasureTransport, type CognitoErasureClient,
} from '../../server/accounts/cognito-erasure-transport'
import { runCognitoErasure } from '../../server/accounts/cognito-erasure-worker'
import { memoryStore } from '../../server/store'

const userPoolId = 'us-east-1_Ficticio'
const username = 'Google_Sujeto-01'
const sub = '550e8400-e29b-41d4-a716-446655440000'
const subject = { Name: 'sub', Value: sub }
const user = { Username: username, UserAttributes: [subject] }
const success = { $metadata: { httpStatusCode: 200, attempts: 1 } }
const errorMessage = 'No se pudo confirmar la operación de identidad.'
const privateMessage = 'información interna ficticia'

class UserNotFoundException extends Error {
  override name = 'UserNotFoundException'

  constructor(readonly $metadata: { attempts?: number } = { attempts: 1 }) {
    super(privateMessage)
  }
}

class ResourceNotFoundException extends Error {
  override name = 'ResourceNotFoundException'
  readonly $metadata = { attempts: 1 }
}

function fixture() {
  const client = {
    maxAttempts: 1 as const,
    adminGetUser: vi.fn<CognitoErasureClient['adminGetUser']>().mockResolvedValue(user),
    adminDeleteUser: vi.fn<CognitoErasureClient['adminDeleteUser']>().mockResolvedValue(success),
  }
  const options = { userPoolId, client, userNotFoundException: UserNotFoundException }
  return { client, options, transport: createCognitoErasureTransport(options) }
}

describe('Transporte administrativo de baja de Cognito', () => {
  it('fija el pool y consulta el username original sin devolver otros atributos', async () => {
    const { client, transport } = fixture()
    client.adminGetUser.mockResolvedValueOnce({
      Username: username.toUpperCase(),
      UserAttributes: [
        { Name: 'email', Value: 'ana@example.test' },
        { Name: 'sub', Value: sub.toUpperCase() },
      ],
    })
    await expect(transport.lookup(userPoolId, username)).resolves.toEqual({ kind: 'found', sub })
    expect(client.adminGetUser).toHaveBeenCalledExactlyOnceWith({ UserPoolId: userPoolId, Username: username })
    expect(client.adminDeleteUser).not.toHaveBeenCalled()
  })

  it('rechaza el otro pool, los usernames ajenos y un cliente que admite varios intentos antes de llamar', async () => {
    const { client, options, transport } = fixture()
    for (const operation of [transport.lookup, transport.delete]) {
      await expect(operation('us-east-1_Otro', username)).rejects.toThrow()
      await expect(operation(userPoolId, 'SAML_Sujeto')).rejects.toThrow()
      await expect(operation(userPoolId, 'Google_ana@example.test')).rejects.toThrow()
    }
    expect(() => createCognitoErasureTransport({ ...options, userPoolId: 'pool-invalido' })).toThrow(errorMessage)
    expect(() => createCognitoErasureTransport({ ...options, userNotFoundException: Error })).toThrow(errorMessage)
    Object.assign(client, { maxAttempts: 2 })
    expect(() => createCognitoErasureTransport(options)).toThrow(errorMessage)
    await expect(transport.delete(userPoolId, username)).rejects.toThrow(errorMessage)
    expect(client.adminGetUser).not.toHaveBeenCalled()
    expect(client.adminDeleteUser).not.toHaveBeenCalled()
  })

  it.each([
    undefined,
    {},
    { ...user, Username: 'Google_OtroSujeto' },
    { ...user, Username: 'ana@example.test' },
    { ...user, Username: undefined },
    { ...user, UserAttributes: {} },
    { ...user, UserAttributes: [] },
    { ...user, UserAttributes: [{ Name: 'Sub', Value: sub }] },
    { ...user, UserAttributes: [{ Name: 'sub' }] },
    { ...user, UserAttributes: [{ Name: 'sub', Value: 'valor-interno' }] },
    { ...user, UserAttributes: [subject, subject] },
    { ...user, UserAttributes: [subject, { Name: 'sub', Value: 'invalido' }] },
  ])('rechaza una respuesta de lookup sin prueba inequívoca, caso %#', async response => {
    const { client, transport } = fixture()
    client.adminGetUser.mockResolvedValueOnce(response)
    await expect(transport.lookup(userPoolId, username)).rejects.toThrow(errorMessage)
    expect(client.adminGetUser).toHaveBeenCalledTimes(1)
    expect(client.adminDeleteUser).not.toHaveBeenCalled()
  })

  it('distingue ausencia con la excepción nativa en ambas operaciones', async () => {
    const { client, transport } = fixture()
    client.adminGetUser.mockRejectedValueOnce(new UserNotFoundException())
    client.adminDeleteUser.mockRejectedValueOnce(new UserNotFoundException())
    await expect(transport.lookup(userPoolId, username)).resolves.toEqual({ kind: 'absent' })
    await expect(transport.delete(userPoolId, username)).resolves.toBe('absent')
    expect(client.adminGetUser).toHaveBeenCalledTimes(1)
    expect(client.adminDeleteUser).toHaveBeenCalledExactlyOnceWith({ UserPoolId: userPoolId, Username: username })
  })

  it.each([
    new ResourceNotFoundException(privateMessage),
    Object.assign(new Error(privateMessage), { name: 'UserNotFoundException', $metadata: { attempts: 1 } }),
    { name: 'UserNotFoundException', $metadata: { attempts: 1 }, message: privateMessage },
    new Error('timed out'),
    new Error('AccessDeniedException'),
  ])('mantiene ambiguos los demás errores sin reintentar ni exponerlos, caso %#', async error => {
    const { client, transport } = fixture()
    client.adminGetUser.mockRejectedValueOnce(error)
    client.adminDeleteUser.mockRejectedValueOnce(error)
    for (const operation of [transport.lookup, transport.delete]) {
      await expect(operation(userPoolId, username)).rejects.toMatchObject({ message: errorMessage })
    }
    expect(client.adminGetUser).toHaveBeenCalledTimes(1)
    expect(client.adminDeleteUser).toHaveBeenCalledTimes(1)
  })

  it('confirma DELETE con éxito inequívoco de un solo intento', async () => {
    const { client, transport } = fixture()
    await expect(transport.delete(userPoolId, username)).resolves.toBe('deleted')
    expect(client.adminDeleteUser).toHaveBeenCalledExactlyOnceWith({ UserPoolId: userPoolId, Username: username })
    expect(client.adminGetUser).not.toHaveBeenCalled()
  })

  it.each([
    undefined, {}, { $metadata: { httpStatusCode: 200 } },
    { $metadata: { httpStatusCode: 204, attempts: 1 } },
    { $metadata: { httpStatusCode: 200, attempts: 2 } },
    { $metadata: { httpStatusCode: 200, attempts: '1' } },
  ])('rechaza la confirmación insuficiente de DELETE, caso %#', async response => {
    const { client, transport } = fixture()
    client.adminDeleteUser.mockResolvedValueOnce(response)
    await expect(transport.delete(userPoolId, username)).rejects.toThrow(errorMessage)
    expect(client.adminDeleteUser).toHaveBeenCalledTimes(1)
  })

  it.each([{}, { attempts: 2 }])('no confirma ausencia de DELETE si no acredita un solo intento, caso %#', async meta => {
    const { client, transport } = fixture()
    client.adminDeleteUser.mockRejectedValueOnce(new UserNotFoundException(meta))
    await expect(transport.delete(userPoolId, username)).rejects.toThrow(errorMessage)
    expect(client.adminDeleteUser).toHaveBeenCalledTimes(1)
  })

  it('un pool ausente tras el envío conserva la generación y no provoca otro DELETE', async () => {
    const { client, transport } = fixture()
    const store = memoryStore()
    await store.run(tx => stageCognitoErasure(tx, { poolId: userPoolId, username, sub }, Date.UTC(2026, 11, 17)))
    const [ref] = await store.run(pendingCognitoErasures)
    client.adminDeleteUser.mockRejectedValueOnce(new ResourceNotFoundException(privateMessage))
    await expect(runCognitoErasure(store, transport, ref)).resolves.toEqual({ status: 'needsReview' })
    await expect(runCognitoErasure(store, transport, ref)).resolves.toEqual({ status: 'needsReview' })
    expect(await store.run(pendingCognitoErasures)).toEqual([ref])
    expect(client.adminDeleteUser).toHaveBeenCalledTimes(1)
  })
})
