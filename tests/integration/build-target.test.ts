import { describe, expect, it } from 'vitest'
import { buildEnvironment } from '../../scripts/build-target.mjs'

const fixtures = {
  VITE_ACCOUNT_API: 'https://api.example.test/account',
  VITE_COGNITO_DOMAIN: 'https://homegym-fixture.auth.us-east-1.amazoncognito.com',
  VITE_COGNITO_ISSUER: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test',
  VITE_COGNITO_CLIENT_ID: 'testpublicclient',
}

describe('Variables públicas por destino de compilación', () => {
  it('entrega al piloto solo las cuatro variables de cuenta con los valores originales', () => {
    const source = Object.freeze({
      ...fixtures,
      VITE_ANDROID_UPDATE_URL: 'https://updates.example.test/android.json',
      VITE_UNRELATED: 'ignorar',
    })
    expect(buildEnvironment('pilot', source)).toStrictEqual(fixtures)
  })

  it('excluye la configuración del piloto de la demo y del laboratorio', () => {
    const update = 'https://updates.example.test/android.json'
    expect(buildEnvironment('demo', fixtures)).toStrictEqual({})
    expect(buildEnvironment('demo', { ...fixtures, VITE_ANDROID_UPDATE_URL: '' }))
      .toStrictEqual({ VITE_ANDROID_UPDATE_URL: '' })
    expect(buildEnvironment('demo', { ...fixtures, VITE_ANDROID_UPDATE_URL: update }))
      .toStrictEqual({ VITE_ANDROID_UPDATE_URL: update })
    expect(buildEnvironment('lab', { ...fixtures, VITE_ANDROID_UPDATE_URL: update })).toStrictEqual({})
  })

  it('solo habilita la interfaz de fotos con el valor explícito en el piloto', () => {
    const enabled = { ...fixtures, VITE_PROGRESS_PHOTOS: 'enabled' }
    expect(buildEnvironment('demo', enabled)).toStrictEqual({})
    expect(buildEnvironment('lab', enabled)).toStrictEqual({})
    expect(buildEnvironment('pilot', enabled)).toStrictEqual(enabled)
    expect(buildEnvironment('pilot', { ...fixtures, VITE_PROGRESS_PHOTOS: 'disabled' })).toStrictEqual(fixtures)
    expect(() => buildEnvironment('pilot', { ...fixtures, VITE_PROGRESS_PHOTOS: 'true' })).toThrow('VITE_PROGRESS_PHOTOS')
  })

  it.each(['', 'production', 'simulator', 'Pilot', ' pilot '])('rechaza el destino no explícito «%s»', target => {
    expect(() => buildEnvironment(target, fixtures)).toThrow('Destino de compilación inválido')
  })

  it.each(Object.keys(fixtures))('exige %s en el piloto', name => {
    expect(() => buildEnvironment('pilot', { ...fixtures, [name]: undefined })).toThrow(name)
    expect(() => buildEnvironment('pilot', { ...fixtures, [name]: '   ' })).toThrow(name)
  })

  it.each([
    ['VITE_ACCOUNT_API', 'http://api.example.test/account'],
    ['VITE_ACCOUNT_API', '/account'],
    ['VITE_ACCOUNT_API', 'https://'],
    ['VITE_COGNITO_DOMAIN', 'https://homegym-fixture.auth.us-east-1.amazoncognito.com/'],
    ['VITE_COGNITO_DOMAIN', 'https://auth.example.test'],
    ['VITE_COGNITO_ISSUER', 'http://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test'],
    ['VITE_COGNITO_ISSUER', 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test?extra=1'],
  ])('rechaza un valor inválido para %s', (name, value) => {
    expect(() => buildEnvironment('pilot', { ...fixtures, [name]: value })).toThrow('Valor inválido para ' + name)
  })

  it('identifica la variable inválida sin revelar el dato recibido', () => {
    const marker = 'contenido-credencial-ficticia'
    const attempt = () => buildEnvironment('pilot', { ...fixtures, VITE_ACCOUNT_API: marker })
    expect(attempt).toThrow('VITE_ACCOUNT_API')
    expect(attempt).not.toThrow(marker)
  })
})
