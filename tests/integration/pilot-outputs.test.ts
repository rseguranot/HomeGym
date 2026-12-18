import { describe, expect, it, vi } from 'vitest'
import { verifyPilotLive, verifyPilotOutputs } from '../../scripts/pilot-outputs.mjs'

const pilotOrigin = 'https://piloto.example.test'
const demoOrigin = 'https://demo.example.test'
const environment = {
  VITE_ACCOUNT_API: 'https://abcdefghij.execute-api.us-east-1.amazonaws.com/account',
  VITE_COGNITO_DOMAIN: 'https://homegym-fixture.auth.us-east-1.amazoncognito.com',
  VITE_COGNITO_ISSUER: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test',
  VITE_COGNITO_CLIENT_ID: 'clienteficticio',
}
const outputs = {
  AppOriginUrl: pilotOrigin,
  AccountEndpoint: environment.VITE_ACCOUNT_API,
  CognitoDomain: environment.VITE_COGNITO_DOMAIN,
  CognitoIssuer: environment.VITE_COGNITO_ISSUER,
  ClientId: environment.VITE_COGNITO_CLIENT_ID,
  UserPoolId: 'us-east-1_Test',
  RedirectUri: pilotOrigin + '/',
  GoogleCallback: environment.VITE_COGNITO_DOMAIN + '/oauth2/idpresponse',
  AndroidReleaseBucketName: 'homegym-sample-artifacts',
}
const list = (values: Record<string, string>) => Object.entries(values)
  .map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue }))
const fixture = { rows: list(outputs), environment, pilotOrigin, demoOrigin }

describe('Verificación de las salidas del piloto', () => {
  it('acepta las salidas del stack que corresponden al ambiente del piloto', () => {
    expect(() => verifyPilotOutputs(fixture)).not.toThrow()
  })

  it('exige orígenes HTTPS distintos y exactos', () => {
    expect(() => verifyPilotOutputs({ ...fixture, demoOrigin: pilotOrigin })).toThrow('distinto')
    expect(() => verifyPilotOutputs({ ...fixture, pilotOrigin: pilotOrigin + '/beta' })).toThrow('origen HTTPS')
    expect(() => verifyPilotOutputs({ ...fixture, demoOrigin: 'http://demo.example.test' })).toThrow('origen HTTPS')
  })

  it('rechaza salidas ausentes, repetidas y un documento de otra forma', () => {
    const missing = fixture.rows.filter(row => row.OutputKey !== 'ClientId')
    expect(() => verifyPilotOutputs({ ...fixture, rows: missing })).toThrow('Falta la salida ClientId')
    const duplicate = [...fixture.rows, { OutputKey: 'ClientId', OutputValue: 'segundoclienteficticio' }]
    expect(() => verifyPilotOutputs({ ...fixture, rows: duplicate })).toThrow('Salida inválida o repetida')
    expect(() => verifyPilotOutputs({ ...fixture, rows: outputs })).toThrow('lista de salidas')
  })

  it.each([
    ['VITE_ACCOUNT_API', 'https://secretomarcador.execute-api.us-east-1.amazonaws.com/account'],
    ['VITE_COGNITO_DOMAIN', 'https://secretomarcador.auth.us-east-1.amazoncognito.com'],
    ['VITE_COGNITO_ISSUER', 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_secretomarcador'],
    ['VITE_COGNITO_CLIENT_ID', 'secretomarcador'],
  ])('rechaza %s procedente de una pila distinta', (key, value) => {
    const mismatched = () => verifyPilotOutputs({ ...fixture, environment: { ...environment, [key]: value } })
    expect(mismatched).toThrow(key + ' difiere')
    expect(mismatched).not.toThrow('secretomarcador')
  })

  it.each([
    ['AppOriginUrl', 'https://otro.example.test'],
    ['RedirectUri', pilotOrigin + '/retorno'],
    ['GoogleCallback', environment.VITE_COGNITO_DOMAIN + '/oauth2/authorize'],
    ['UserPoolId', 'us-east-1_Otro'],
  ])('rechaza una salida %s que no corresponde al origen o al pool acordados', (key, value) => {
    expect(() => verifyPilotOutputs({ ...fixture, rows: list({ ...outputs, [key]: value }) })).toThrow(key)
  })

  it.each([
    'https://abcdefghij.execute-api.us-west-2.amazonaws.com/account',
    demoOrigin + '/account',
  ])('distingue el API Gateway de la región del piloto de un endpoint ajeno', AccountEndpoint => {
    expect(() => verifyPilotOutputs({ ...fixture, rows: list({ ...outputs, AccountEndpoint }),
      environment: { ...environment, VITE_ACCOUNT_API: AccountEndpoint } })).toThrow('AccountEndpoint debe usar API Gateway')
  })
})

const meta = {
  issuer: environment.VITE_COGNITO_ISSUER,
  jwks_uri: environment.VITE_COGNITO_ISSUER + '/.well-known/jwks.json',
  authorization_endpoint: environment.VITE_COGNITO_DOMAIN + '/oauth2/authorize',
  token_endpoint: environment.VITE_COGNITO_DOMAIN + '/oauth2/token',
}

function simulatedPilot(
  intercept?: (method: string, source: string | null) => Response | undefined,
) {
  return vi.fn<typeof fetch>(async (url, init) => {
    const { method = 'GET', headers, body } = init ?? {}
    const received = new Headers(headers)
    const source = received.get('origin')
    expect(init?.credentials).toBe('omit')
    expect(init?.redirect).toBe('error')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(received.has('authorization')).toBe(false)
    expect(received.has('cookie')).toBe(false)
    if (method === 'GET') {
      expect(url).toBe(meta.issuer + '/.well-known/openid-configuration')
      return intercept?.(method, source) ?? Response.json({ ...meta, other_optional_property: true })
    }
    expect(url).toBe(environment.VITE_ACCOUNT_API)
    expect([pilotOrigin, demoOrigin]).toContain(source)
    const own = source === pilotOrigin
    if (method === 'OPTIONS') {
      expect(received.get('access-control-request-method')).toBe('POST')
      expect(received.get('access-control-request-headers')).toBe('authorization, content-type')
      expect(body).toBeUndefined()
      return intercept?.(method, source) ?? new Response(null, {
        status: 204,
        headers: own ? {
          'access-control-allow-origin': pilotOrigin,
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'Content-Type, Authorization',
          'access-control-allow-credentials': 'false',
        } : {},
      })
    }
    expect(method).toBe('POST')
    expect(received.get('content-type')).toBe('application/json')
    expect(body).toBe('{"type":"view"}')
    return intercept?.(method, source) ?? Response.json({ error: 'Acceso denegado.' }, {
      status: own ? 401 : 403,
      headers: { 'cache-control': 'private, no-store', ...(own && { 'access-control-allow-origin': pilotOrigin }) },
    })
  })
}

describe('Comprobación en vivo del piloto sin sesión', () => {
  it('limita las consultas a los dos destinos cotejados, sin credenciales ni comandos de escritura', async () => {
    const transport = simulatedPilot()
    await expect(verifyPilotLive(fixture, transport)).resolves.toBeUndefined()
    expect(transport).toHaveBeenCalledTimes(5)
  })

  it('valida primero la configuración y no llama a un destino distinto', async () => {
    const transport = simulatedPilot()
    await expect(verifyPilotLive({ ...fixture, pilotOrigin: demoOrigin }, transport)).rejects.toThrow('distinto')
    expect(transport).not.toHaveBeenCalled()
  })

  it.each([
    ['GET', null, Response.json({ ...meta, token_endpoint: 'https://otro.example.test' }), 'metadatos públicos'],
    ['GET', null, new Response('secreto-ficticio'), 'metadatos públicos'],
    ['GET', null, Response.redirect(demoOrigin), 'redirección'],
    ['OPTIONS', pilotOrigin, new Response(null, { status: 204 }), 'contrato de acceso'],
    ['OPTIONS', pilotOrigin, new Response(null, { status: 204, headers: {
      'access-control-allow-origin': pilotOrigin, 'access-control-allow-methods': 'POST',
      'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-credentials': 'true',
    } }), 'contrato de acceso'],
    ['OPTIONS', demoOrigin, new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*' } }), 'CORS desde la demo'],
    ['POST', pilotOrigin, Response.json({ view: { status: 'active' } }), 'sin sesión'],
    ['POST', demoOrigin, Response.json({ error: 'secreto-ficticio' }, { status: 401 }), 'desde la demo'],
  ] as const)('rechaza una respuesta inesperada de %s para %s', async (method, origin, mismatch, message) => {
    const transport = simulatedPilot((verb, source) => verb === method && source === origin ? mismatch : undefined)
    await expect(verifyPilotLive(fixture, transport)).rejects.toThrow(message)
  })

  it('oculta los detalles crudos de un fallo de transporte', async () => {
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error('secreto-ficticio'))
    await expect(verifyPilotLive(fixture, transport)).rejects.toThrow('no respondió directamente')
  })
})
