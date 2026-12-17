import { Readable } from 'node:stream'
import type { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider'
import { describe, expect, it, vi } from 'vitest'
import { createCognitoErasureAws } from '../../server/accounts/cognito-erasure-aws'

type Handler = CognitoIdentityProviderClient['config']['requestHandler']
const userPoolId = 'us-east-1_Fixture'
const username = 'Google_fixture'
const sub = '00000000-0000-4000-8000-000000000001'

function result(statusCode: number, body: unknown) {
  return { response: { statusCode, headers: { 'content-type': 'application/x-amz-json-1.1' },
    body: Readable.from([Buffer.from(JSON.stringify(body))]) } }
}

function setup(handle: Handler['handle']) {
  const send = vi.fn<Handler['handle']>(handle)
  const transport = createCognitoErasureAws({
    userPoolId, region: 'us-east-1',
    credentials: { accessKeyId: 'fixture-key', secretAccessKey: 'fixture-secret' },
    requestHandler: { handle: send, destroy() {} },
  })
  return { send, transport }
}

describe('Transporte AWS de baja de Cognito', () => {
  it('firma la lectura y el borrado para el pool y usuario verificados', async () => {
    const { send, transport } = setup(async request => request.headers['x-amz-target']?.endsWith('.AdminGetUser')
      ? result(200, { Username: username.toLowerCase(), UserAttributes: [{ Name: 'sub', Value: sub }] })
      : result(200, {}))
    await expect(transport.lookup(userPoolId, username)).resolves.toEqual({ kind: 'found', sub })
    await expect(transport.delete(userPoolId, username)).resolves.toBe('deleted')
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls.map(([request]) => request.headers['x-amz-target'])).toEqual([
      'AWSCognitoIdentityProviderService.AdminGetUser', 'AWSCognitoIdentityProviderService.AdminDeleteUser',
    ])
    for (const [request, options] of send.mock.calls) {
      expect(request).toMatchObject({ hostname: 'cognito-idp.us-east-1.amazonaws.com', protocol: 'https:', method: 'POST' })
      expect(request.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /)
      const body = typeof request.body === 'string' ? request.body : Buffer.from(request.body).toString('utf8')
      expect(JSON.parse(body)).toEqual({ UserPoolId: userPoolId, Username: username })
      expect(options).toMatchObject({ abortSignal: expect.any(AbortSignal) })
    }
  })

  it.each([429, 500, 503])('hace un solo envío de DELETE ante HTTP %i', async statusCode => {
    const { send, transport } = setup(async () => result(statusCode, { __type: 'TooManyRequestsException' }))
    await expect(transport.delete(userPoolId, username)).rejects.toThrow(/No se pudo confirmar/)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('distingue usuario ausente de pool ausente en la respuesta nativa del SDK', async () => {
    const { send, transport } = setup(async () => result(400, { __type: 'UserNotFoundException' }))
    await expect(transport.lookup(userPoolId, username)).resolves.toEqual({ kind: 'absent' })
    await expect(transport.delete(userPoolId, username)).resolves.toBe('absent')
    send.mockResolvedValueOnce(result(400, { __type: 'ResourceNotFoundException' }))
    await expect(transport.delete(userPoolId, username)).rejects.toThrow(/No se pudo confirmar/)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('rechaza un destino distinto antes de enviar una solicitud', async () => {
    const { send, transport } = setup(async () => result(200, {}))
    await expect(transport.delete('us-east-1_OtroPool', username)).rejects.toThrow()
    await expect(transport.delete(userPoolId, 'otro@example.test')).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
    expect(() => createCognitoErasureAws({ region: 'us-west-2', userPoolId })).toThrow(/no coinciden/)
  })
})
