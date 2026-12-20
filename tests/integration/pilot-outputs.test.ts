import { describe, expect, it, vi } from 'vitest'
import { verifyPilotLive, verifyPilotOutputs } from '../../scripts/pilot-outputs.mjs'

const pilotOrigin = 'https://d123piloto.cloudfront.net'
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

describe('Comprobación del anuncio Android y de la descarga sin sesión', () => {
  const manifest = { version: '0.15.0', url: pilotOrigin + '/', sha256: 'ab'.repeat(32) }
  const path = '/updates/android.json'
  type AndroidReply = (url: string, source: string | null) => Response | undefined

  function transport(announced: boolean, reply?: AndroidReply) {
    const baseline = simulatedPilot()
    return vi.fn<typeof fetch>(async (url, options) => {
      const address = String(url)
      if (!address.endsWith(path) && !address.endsWith('/android-download')) return baseline(url, options)
      const headers = new Headers(options?.headers)
      const source = headers.get('origin')
      expect(headers.has('authorization')).toBe(false)
      expect(options?.redirect).toBe('error')
      expect(options?.credentials).toBe('omit')
      if (address.endsWith(path)) {
        expect([pilotOrigin + path, demoOrigin + path]).toContain(address)
        expect(source).toBe('https://localhost')
        expect(options?.cache).toBe('no-store')
        return reply?.(address, source) ?? (announced && address === pilotOrigin + path
          ? Response.json(manifest, { headers: { 'cache-control': 'no-store', 'access-control-allow-origin': 'https://localhost' } })
          : new Response(null, { status: 404 }))
      }
      expect(address).toBe(environment.VITE_ACCOUNT_API + '/android-download')
      expect([pilotOrigin, demoOrigin]).toContain(source)
      expect(options?.method).toBe('POST')
      expect(options?.body).toBe('{}')
      return reply?.(address, source) ?? Response.json({ error: 'Acceso denegado.' }, {
        status: source === pilotOrigin ? 401 : 403,
        headers: { 'cache-control': 'private, no-store', ...(source === pilotOrigin && { 'access-control-allow-origin': pilotOrigin }) },
      })
    })
  }

  it.each([false, true])('comprueba el canal antes y después de publicar el anuncio (%s)', async announced => {
    const request = transport(announced)
    await expect(verifyPilotLive({ ...fixture, androidManifest: announced ? manifest : null }, request)).resolves.toBeUndefined()
    expect(request).toHaveBeenCalledTimes(9)
  })

  it('rechaza un manifiesto local para otro host antes de consultar la red', async () => {
    const request = transport(true)
    await expect(verifyPilotLive({ ...fixture, androidManifest: { ...manifest, url: 'https://d456otro.cloudfront.net/' } },
      request)).rejects.toThrow('otro origen')
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    ['anuncio visible en la demo', demoOrigin + path, null, () => Response.json(manifest), 'ausente en la demo'],
    ['anuncio sin CORS', pilotOrigin + path, null, () => Response.json(manifest), 'contrato de lectura'],
    ['SHA ajeno', pilotOrigin + path, null, () => Response.json({ ...manifest, sha256: 'cd'.repeat(32) }, {
      headers: { 'cache-control': 'no-store', 'access-control-allow-origin': 'https://localhost' },
    }), 'difiere de la entrega'],
    ['descarga accesible desde la demo', environment.VITE_ACCOUNT_API + '/android-download', demoOrigin,
      () => Response.json({ url: 'https://ficticio.example.test/' }), 'desde la demo'],
    ['enlace filtrado en una denegación', environment.VITE_ACCOUNT_API + '/android-download', pilotOrigin,
      () => Response.json({ error: 'Acceso denegado.', url: 'https://ficticio.example.test/' }, { status: 401,
        headers: { 'cache-control': 'no-store', 'access-control-allow-origin': pilotOrigin } }), 'datos inesperados'],
  ] as const)('detecta %s', async (_name, target, source, reply, message) => {
    const request = transport(true, (url, origin) => url === target && (!source || source === origin) ? reply() : undefined)
    await expect(verifyPilotLive({ ...fixture, androidManifest: manifest }, request)).rejects.toThrow(message)
  })
})
