import { expect, it, vi } from 'vitest'
import { createCognitoSignupGuard } from '../../server/accounts/cognito-signup-guard'
import { isCognitoSignupBlocked, stageCognitoErasure } from '../../server/accounts/cognito-erasure'
import { memoryStore } from '../../server/store'

const userPoolId = 'us-east-1_Ficticio'
const userName = 'GOOGLE_Identidad-8_Ficticia'
const denial = 'No se pudo autorizar el alta de Cognito.'
const event = Object.freeze({
  triggerSource: 'PreSignUp_ExternalProvider', userPoolId, userName,
  request: Object.freeze({ userAttributes: Object.freeze({ email: 'alta-ficticia@example.test' }) }),
  response: Object.freeze({ autoConfirmUser: false }),
})

it('consulta el nombre canónico en el pool fijado y devuelve intacto el evento permitido', async () => {
  const isBlocked = vi.fn().mockResolvedValue(false)
  const guard = createCognitoSignupGuard({ userPoolId, isBlocked })

  await expect(guard(event)).resolves.toBe(event)
  expect(isBlocked).toHaveBeenCalledExactlyOnceWith(userPoolId, 'google_identidad-8_ficticia')
  expect(event.response.autoConfirmUser).toBe(false)
  expect(event.userName).toBe(userName)
})

it('comparte la barrera de baja aunque cambie la capitalización del nombre', async () => {
  const store = memoryStore()
  const guard = createCognitoSignupGuard({
    userPoolId, isBlocked: (pool, username) => store.run(tx => isCognitoSignupBlocked(tx, pool, username)),
  })
  await store.run(tx => stageCognitoErasure(tx, {
    poolId: userPoolId, username: 'Google_Identidad-8_Ficticia', sub: '00000000-0000-4000-8000-000000000001',
  }, 1_800_000_000_000))

  await expect(guard(event)).rejects.toThrow(denial)
  const other = { ...event, userName: 'Google_OtraIdentidad' }
  await expect(guard(other)).resolves.toBe(other)
})

it.each([
  null,
  [],
  {},
  { ...event, triggerSource: 'PreSignUp_AdminCreateUser' },
  { ...event, triggerSource: 'PreSignUp_SignUp' },
  { ...event, userPoolId: 'us-east-1_OtroPool' },
  { ...event, userPoolId: undefined },
  { ...event, userName: undefined },
  { ...event, userName: 'Facebook_IdentidadFicticia' },
  { ...event, userName: ' Google_IdentidadFicticia' },
  { ...event, userName: 'Google_' },
  { ...event, userName: 'Google_' + 'a'.repeat(122) },
])('deniega un evento incompatible antes de consultar la barrera %#', async invalid => {
  const isBlocked = vi.fn().mockResolvedValue(false)
  const guard = createCognitoSignupGuard({ userPoolId, isBlocked })

  await expect(guard(invalid)).rejects.toThrow(denial)
  expect(isBlocked).not.toHaveBeenCalled()
})

it('deniega de forma genérica cuando falla la lectura o el checker no confirma la ausencia', async () => {
  const isBlocked = vi.fn().mockRejectedValueOnce(new Error('Fallo interno de lectura'))
    .mockResolvedValueOnce(undefined)
  const guard = createCognitoSignupGuard({ userPoolId, isBlocked })

  await expect(guard(event)).rejects.toEqual(new Error(denial))
  await expect(guard(event)).rejects.toEqual(new Error(denial))
  expect(isBlocked).toHaveBeenCalledTimes(2)
})

it('rechaza configurar una guardia sin un pool válido', () => {
  const isBlocked = vi.fn().mockResolvedValue(false)
  expect(() => createCognitoSignupGuard({ userPoolId: '', isBlocked })).toThrow('El pool de la guardia')
  expect(isBlocked).not.toHaveBeenCalled()
})
