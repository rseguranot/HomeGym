import { describe, expect, it, vi } from 'vitest'
import {
  cognitoSignupBlockKey, isCognitoSignupBlocked, isCognitoSubRevoked, pendingCognitoErasures,
  stageCognitoErasure, type CognitoErasureJob,
} from '../../server/accounts/cognito-erasure'
import { runCognitoErasure, type CognitoErasureTransport } from '../../server/accounts/cognito-erasure-worker'
import { hash, loginKey } from '../../server/accounts/model'
import type { Store } from '../../server/port'
import { memoryStore } from '../../server/store'

const poolId = 'us-east-1_Ficticio'
const username = 'Google_Sujeto-01'
const sub = '550e8400-e29b-41d4-a716-446655440000'
const nextSub = '550e8400-e29b-41d4-a716-446655440001'
const identity = { poolId, username, sub }
const key = cognitoSignupBlockKey(poolId, username)
const now = Date.UTC(2026, 11, 17)

async function fixture() {
  const store = memoryStore()
  await store.run(tx => stageCognitoErasure(tx, identity, now))
  const [ref] = await store.run(pendingCognitoErasures)
  const lookup = vi.fn<CognitoErasureTransport['lookup']>().mockResolvedValue({ kind: 'found', sub })
  const remove = vi.fn<CognitoErasureTransport['delete']>().mockResolvedValue('deleted')
  const transport = { lookup, delete: remove }
  const job = () => store.run(tx => tx.get<CognitoErasureJob>(key))
  const blocked = () => store.run(tx => isCognitoSignupBlocked(tx, poolId, username))
  const revoked = () => store.run(tx => isCognitoSubRevoked(tx, poolId, sub))
  return { store, ref, transport, job, blocked, revoked, lookup, remove }
}

function interrupted(store: Store, onRun: number, afterCommit: boolean): Store {
  let runs = 0
  return {
    async run(fn) {
      if (++runs !== onRun) return store.run(fn)
      if (afterCommit) await store.run(fn)
      throw new Error('detalle privado del Store')
    },
  }
}

describe('Ejecutor privado de una generación de baja de Cognito', () => {
  it.each(['deleted', 'absent'] as const)('cierra con confirmación de DELETE %s y conserva la revocación', async result => {
    const { store, ref, transport, job, blocked, revoked, lookup, remove } = await fixture()
    lookup.mockImplementationOnce(async () => {
      expect((await job())?.state).toBe('checking')
      return { kind: 'found', sub: sub.toUpperCase() }
    })
    remove.mockImplementationOnce(async () => {
      expect((await job())?.state).toBe('submitted')
      expect(await blocked()).toBe(true)
      return result
    })
    await expect(runCognitoErasure(store, transport, ref)).resolves.toEqual({ status: 'closed' })
    expect(lookup).toHaveBeenCalledExactlyOnceWith(poolId, username)
    expect(remove).toHaveBeenCalledExactlyOnceWith(poolId, username)
    expect(await store.run(pendingCognitoErasures)).toEqual([])
    expect(await blocked()).toBe(false)
    expect(await revoked()).toBe(true)
    await expect(runCognitoErasure(store, transport, ref)).resolves.toEqual({ status: 'skipped' })
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('cierra sin DELETE si el lookup confirma que el usuario está ausente', async () => {
    const { store, ref, transport, blocked, revoked, lookup, remove } = await fixture()
    lookup.mockResolvedValueOnce({ kind: 'absent' })
    expect(await runCognitoErasure(store, transport, ref)).toEqual({ status: 'closed' })
    expect(remove).not.toHaveBeenCalled()
    expect(await blocked()).toBe(false)
    expect(await revoked()).toBe(true)
  })

  it('con dos instancias solo una consulta y envía el DELETE', async () => {
    const { store, ref, transport, lookup, remove } = await fixture()
    const attempts = await Promise.all([
      runCognitoErasure(store, transport, ref), runCognitoErasure(store, transport, ref),
    ])
    expect(attempts.filter(attempt => attempt.status === 'closed')).toHaveLength(1)
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('retiene la barrera si el lookup ya encuentra otro sub en el mismo username', async () => {
    const { store, ref, transport, job, blocked, lookup, remove } = await fixture()
    lookup.mockResolvedValueOnce({ kind: 'found', sub: nextSub })
    await expect(runCognitoErasure(store, transport, ref)).resolves.toEqual({ status: 'needsReview' })
    await expect(runCognitoErasure(store, transport, ref)).resolves.toEqual({ status: 'needsReview' })
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()
    expect((await job())?.state).toBe('checking')
    expect(await blocked()).toBe(true)
  })

  it.each(['vinculación local', 'revocación'])('revalida %s antes de permitir el envío', async change => {
    const { store, ref, transport, blocked, lookup, remove } = await fixture()
    lookup.mockImplementationOnce(async () => {
      await store.run(async tx => {
        if (change === 'vinculación local') tx.put(loginKey(sub), 'vinculo-inesperado')
        else tx.remove('cognito-delete:revoked:' + hash(JSON.stringify([poolId, sub])))
      })
      return { kind: 'found', sub }
    })
    expect(await runCognitoErasure(store, transport, ref)).toEqual({ status: 'needsReview' })
    expect(remove).not.toHaveBeenCalled()
    expect(await blocked()).toBe(true)
  })

  it.each([
    [1, true, 'checking', 0],
    [2, false, 'checking', 1],
    [2, true, 'submitted', 1],
  ] as const)('tras interrumpir la transacción %s (commit %s) no reenvía al reiniciar', async (
    run, afterCommit, state, expectedLookups,
  ) => {
    const { store, ref, transport, job, blocked, lookup, remove } = await fixture()
    expect(await runCognitoErasure(interrupted(store, run, afterCommit), transport, ref))
      .toEqual({ status: 'needsReview' })
    expect(await runCognitoErasure(store, transport, ref)).toEqual({ status: 'needsReview' })
    expect((await job())?.state).toBe(state)
    expect(await blocked()).toBe(true)
    expect(lookup).toHaveBeenCalledTimes(expectedLookups)
    expect(remove).not.toHaveBeenCalled()
  })

  it('tras un timeout de lookup, el reinicio tampoco vuelve a consultar por esa generación', async () => {
    const { store, ref, transport, job, blocked, lookup, remove } = await fixture()
    lookup.mockRejectedValueOnce(new Error('timeout: ' + username))
    expect(await runCognitoErasure(store, transport, ref)).toEqual({ status: 'needsReview' })
    expect(await runCognitoErasure(store, transport, ref)).toEqual({ status: 'needsReview' })
    expect((await job())?.state).toBe('checking')
    expect(await blocked()).toBe(true)
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()
  })

  it.each(['respuesta perdida', 'cierre no confirmado'])('después de %s no reenvía ni retira la barrera', async failure => {
    const { store, ref, transport, job, blocked, revoked, lookup, remove } = await fixture()
    if (failure === 'respuesta perdida') remove.mockRejectedValueOnce(new Error('timeout: ' + sub))
    const initialStore = failure === 'cierre no confirmado' ? interrupted(store, 3, false) : store
    expect(await runCognitoErasure(initialStore, transport, ref)).toEqual({ status: 'needsReview' })
    expect(await runCognitoErasure(store, transport, ref)).toEqual({ status: 'needsReview' })
    expect((await job())?.state).toBe('submitted')
    expect(await blocked()).toBe(true)
    expect(await revoked()).toBe(true)
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(await store.run(pendingCognitoErasures)).toEqual([ref])
  })

  it('si solo se pierde el acuse de un cierre ya confirmado, el reinicio no vuelve a enviar', async () => {
    const { store, ref, transport, blocked, revoked, remove } = await fixture()
    expect(await runCognitoErasure(interrupted(store, 3, true), transport, ref))
      .toEqual({ status: 'needsReview' })
    expect(await runCognitoErasure(store, transport, ref)).toEqual({ status: 'skipped' })
    expect(await blocked()).toBe(false)
    expect(await revoked()).toBe(true)
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('un acuse tardío no retira una generación nueva del mismo username', async () => {
    const { store, ref, transport, job, blocked, revoked, remove } = await fixture()
    remove.mockImplementationOnce(async () => {
      // Simula una conciliación externa que ya confirmó el borrado anterior.
      await store.run(async tx => {
        tx.remove(key)
        tx.put('cognito-delete:pending', [])
        await stageCognitoErasure(tx, { ...identity, sub: nextSub }, now + 1)
      })
      return 'deleted'
    })
    expect(await runCognitoErasure(store, transport, ref)).toEqual({ status: 'needsReview' })
    expect(await job()).toMatchObject({
      state: 'pending', expectedSub: nextSub, jobId: expect.not.stringMatching(ref.jobId),
    })
    expect(await blocked()).toBe(true)
    expect(await revoked()).toBe(true)
    expect(await store.run(pendingCognitoErasures)).toHaveLength(1)
  })
})
