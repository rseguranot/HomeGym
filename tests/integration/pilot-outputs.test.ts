import { describe, expect, it } from 'vitest'
import { verifyPilotOutputs } from '../../scripts/pilot-outputs.mjs'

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
