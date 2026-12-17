import { describe, expect, it, vi } from 'vitest'
import {
  canonicalCognitoUsername, cognitoSignupBlockKey, isCognitoSignupBlocked, isCognitoSubRevoked,
  maxPendingCognitoErasures, pendingCognitoErasures, stageCognitoErasure, type CognitoErasureJob,
} from '../../server/accounts/cognito-erasure'
import { memoryStore } from '../../server/store'

const poolId = 'us-east-1_Ficticio'
const otherPool = 'us-east-1_Otro'
const username = 'Google_Sujeto-01'
const sub = '550e8400-e29b-41d4-a716-446655440000'
const nextSub = '550e8400-e29b-41d4-a716-446655440001'
const identity = { poolId, username, sub }
const now = Date.UTC(2026, 11, 17)
const login = 'login:ficticio'
const queueKey = 'cognito-delete:pending'

describe('Registro transaccional de baja de Cognito', () => {
  it('encola el trabajo y bloquea nombre y sub en la misma transacción que la baja local', async () => {
    const store = memoryStore()
    await store.run(async tx => tx.put(login, 'perfil-local'))
    const verified = { ...identity, email: 'ana@example.test', token: 'jwt-ficticio' }
    await expect(store.run(async tx => {
      tx.remove(login)
      await stageCognitoErasure(tx, verified, now)
      expect(await isCognitoSignupBlocked(tx, poolId, username.toUpperCase())).toBe(true)
      expect(await isCognitoSubRevoked(tx, poolId, sub.toUpperCase())).toBe(true)
    })).resolves.toBeUndefined()

    const key = cognitoSignupBlockKey(poolId, username)
    expect(key).toMatch(/^cognito-delete:job:[a-f0-9]{64}$/)
    const [ref] = await store.run(pendingCognitoErasures)
    expect(key).toBe('cognito-delete:job:' + ref.usernameHash)
    expect(await store.run(tx => tx.get<CognitoErasureJob>(key))).toEqual({
      jobId: ref.jobId, poolId, username, expectedSub: sub, createdAt: now, state: 'pending',
    })
    expect(await store.run(tx => tx.get(login))).toBeUndefined()
    expect(await store.run(tx => isCognitoSubRevoked(tx, poolId, nextSub))).toBe(false)
    expect(await store.run(tx => isCognitoSubRevoked(tx, otherPool, sub))).toBe(false)
    expect(await store.run(tx => isCognitoSignupBlocked(tx, otherPool, username))).toBe(false)
    expect(await store.run(tx => isCognitoSignupBlocked(tx, poolId, 'Google_Otro'))).toBe(false)

    const read = vi.fn(async () => undefined)
    expect(await isCognitoSubRevoked({ get: read }, poolId, sub)).toBe(false)
    expect(read.mock.calls).toEqual([[expect.stringMatching(/^cognito-delete:revoked:[a-f0-9]{64}$/)]])
  })

  it('no retiene nada si la baja local falla después de encolar', async () => {
    const store = memoryStore()
    await store.run(async tx => tx.put(login, 'perfil-local'))
    await expect(store.run(async tx => {
      tx.remove(login)
      await stageCognitoErasure(tx, identity, now)
      throw new Error('baja interrumpida')
    })).rejects.toThrow('baja interrumpida')
    expect(await store.run(pendingCognitoErasures)).toEqual([])
    expect(await store.run(tx => isCognitoSignupBlocked(tx, poolId, username))).toBe(false)
    expect(await store.run(tx => isCognitoSubRevoked(tx, poolId, sub))).toBe(false)
    expect(await store.run(tx => tx.get(login))).toBe('perfil-local')
  })

  it('deduplica reintentos simultáneos y rechaza otro sub mientras el nombre está bloqueado', async () => {
    const store = memoryStore()
    await Promise.all([
      store.run(tx => stageCognitoErasure(tx, identity, now)),
      store.run(tx => stageCognitoErasure(tx, { ...identity, username: username.toUpperCase() }, now)),
    ])
    const queued = await store.run(pendingCognitoErasures)
    expect(queued).toHaveLength(1)
    await expect(store.run(tx => stageCognitoErasure(tx, { ...identity, sub: nextSub }, now)))
      .rejects.toMatchObject({ status: 409 })
    await expect(store.run(tx => stageCognitoErasure(tx, { ...identity, username: 'Google_Otro' }, now)))
      .rejects.toMatchObject({ status: 409 })
    expect(await store.run(pendingCognitoErasures)).toEqual(queued)
    expect(await store.run(tx => isCognitoSubRevoked(tx, poolId, nextSub))).toBe(false)
  })

  it('solo encola una generación si dos subs compiten por el mismo username', async () => {
    const store = memoryStore()
    const results = await Promise.allSettled([sub, nextSub].map(candidate =>
      store.run(tx => stageCognitoErasure(tx, { ...identity, sub: candidate }, now))))
    const winner = results.findIndex(result => result.status === 'fulfilled')
    expect(winner).toBeGreaterThanOrEqual(0)
    expect(results[1 - winner]).toMatchObject({ status: 'rejected', reason: { status: 409 } })
    expect(await store.run(pendingCognitoErasures)).toHaveLength(1)
    const revocations = await store.run(tx => Promise.all([sub, nextSub].map(candidate =>
      isCognitoSubRevoked(tx, poolId, candidate))))
    expect(revocations).toEqual([winner === 0, winner === 1])
  })

  it('un JWT anterior sigue revocado y retransmitir la baja no toca un username reutilizado', async () => {
    const store = memoryStore()
    await store.run(tx => stageCognitoErasure(tx, identity, now))
    const [previous] = await store.run(pendingCognitoErasures)
    const key = cognitoSignupBlockKey(poolId, username)
    // Simula estado resuelto por un ejecutor futuro, conservando el marcador de sub.
    await store.run(async tx => {
      tx.remove(key)
      tx.put(queueKey, [])
    })
    expect(await store.run(tx => isCognitoSignupBlocked(tx, poolId, username))).toBe(false)
    expect(await store.run(tx => isCognitoSubRevoked(tx, poolId, sub))).toBe(true)
    expect(await store.run(tx => isCognitoSubRevoked(tx, poolId, nextSub))).toBe(false)
    await store.run(tx => stageCognitoErasure(tx, identity, now + 1))
    expect(await store.run(pendingCognitoErasures)).toEqual([])
    await store.run(tx => stageCognitoErasure(tx, { ...identity, sub: nextSub }, now + 2))
    const [current] = await store.run(pendingCognitoErasures)
    expect(current.usernameHash).toBe(previous.usernameHash)
    expect(current.jobId).not.toBe(previous.jobId)
    await store.run(tx => stageCognitoErasure(tx, identity, now + 3))
    expect(await store.run(pendingCognitoErasures)).toEqual([current])
    expect(await store.run(tx => tx.get<CognitoErasureJob>(key)))
      .toMatchObject({ jobId: current.jobId, expectedSub: nextSub })
  })

  it('rechaza la saturación sin enrolar otra baja y permite repetir una ya registrada', async () => {
    const store = memoryStore()
    for (let index = 0; index < maxPendingCognitoErasures; index++) {
      await store.run(tx => stageCognitoErasure(tx, {
        poolId, username: 'Google_Ficticio' + index, sub: sub.slice(0, -3) + String(index).padStart(3, '0'),
      }, now))
    }
    await store.run(tx => stageCognitoErasure(tx, { ...identity, username: 'Google_Ficticio0' }, now + 1))
    await store.run(async tx => tx.put(login, 'perfil-local'))
    await expect(store.run(async tx => {
      tx.remove(login)
      await stageCognitoErasure(tx, { ...identity, sub: '550e8400-e29b-41d4-a716-446655440999' }, now)
    })).rejects.toMatchObject({ status: 503 })
    expect(await store.run(pendingCognitoErasures)).toHaveLength(maxPendingCognitoErasures)
    expect(await store.run(tx => isCognitoSignupBlocked(tx, poolId, username))).toBe(false)
    expect(await store.run(tx => tx.get(login))).toBe('perfil-local')
  })

  it('rechaza nombres o identidades inválidas y propaga fallos de lectura sin abrir la barrera', async () => {
    expect(canonicalCognitoUsername(username)).toBe('google_sujeto-01')
    expect(canonicalCognitoUsername('Google_' + 'A'.repeat(121))).toHaveLength(128)
    for (const invalid of [
      'google_', ' Google_X', 'Google_X ', 'Google_X\n', 'Google_a@example.test', 'SAML_X', 'Google_' + 'A'.repeat(122),
    ]) {
      expect(() => canonicalCognitoUsername(invalid)).toThrow()
    }
    const store = memoryStore()
    await expect(store.run(tx => stageCognitoErasure(tx, { ...identity, poolId: 'pool' }, now))).rejects.toThrow()
    expect(cognitoSignupBlockKey('us-east-1_' + 'A'.repeat(45), username)).toMatch(/^cognito-delete:job:/)
    expect(() => cognitoSignupBlockKey('us-east-1_' + 'A'.repeat(46), username)).toThrow()
    await expect(store.run(tx => stageCognitoErasure(tx, { ...identity, sub: 'sub' }, now))).rejects.toThrow()
    expect(await store.run(pendingCognitoErasures)).toEqual([])
    const read = { get: vi.fn().mockRejectedValue(new Error('lectura fallida')) }
    await expect(isCognitoSignupBlocked(read, poolId, username)).rejects.toThrow('lectura fallida')
    await expect(isCognitoSubRevoked(read, poolId, sub)).rejects.toThrow('lectura fallida')
  })
})
