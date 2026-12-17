import { describe, expect, it, vi } from 'vitest'
import {
  claimCognitoErasure, cognitoSignupBlockKey, pendingCognitoErasures, stageCognitoErasure,
  submitCognitoErasure, type CognitoErasureJob,
} from '../../server/accounts/cognito-erasure'
import type { CognitoErasureTransport } from '../../server/accounts/cognito-erasure-worker'
import { createCognitoErasureLambda } from '../../server/cognito-erasure-lambda'
import type { Store } from '../../server/port'
import { memoryStore } from '../../server/store'

const poolId = 'us-east-1_Ficticio'
const env = {
  COGNITO_ERASURE_WORKER: 'enabled',
  USER_POOL_ID: poolId,
  AWS_REGION: 'us-east-1',
  TABLE_NAME: 'CuentasPruebas',
}
const now = Date.UTC(2026, 11, 17)
const context = (remaining = 45_000) => ({ getRemainingTimeInMillis: () => remaining })
const identity = (i = 0, pool = poolId) => ({
  poolId: pool, username: 'Google_Sujeto-' + i, sub: '550e8400-e29b-41d4-a716-44665544000' + i,
})

function fixture(store: Store = memoryStore()) {
  const lookup = vi.fn<CognitoErasureTransport['lookup']>().mockResolvedValue({ kind: 'absent' })
  const remove = vi.fn<CognitoErasureTransport['delete']>().mockResolvedValue('deleted')
  const createStore = vi.fn(() => store)
  const createTransport = vi.fn(() => ({ lookup, delete: remove }))
  return { store, lookup, remove, createStore, createTransport, dependencies: { createStore, createTransport } }
}

describe('Entrada aislada del ejecutor de Cognito', () => {
  it.each([undefined, 'disabled', 'true', 'Enabled'])('queda apagada con la bandera %s', async flag => {
    const { createStore, createTransport, dependencies } = fixture()
    const readClock = vi.fn()
    const handler = createCognitoErasureLambda({ COGNITO_ERASURE_WORKER: flag }, dependencies)
    expect(await handler({ poolId, username: identity().username }, { getRemainingTimeInMillis: readClock }))
      .toEqual({ status: 'disabled' })
    expect(readClock).not.toHaveBeenCalled()
    expect(createStore).not.toHaveBeenCalled()
    expect(createTransport).not.toHaveBeenCalled()
  })

  it.each([
    { USER_POOL_ID: undefined }, { AWS_REGION: undefined }, { TABLE_NAME: undefined },
    { USER_POOL_ID: 'us-west-2_Otro' }, { USER_POOL_ID: poolId + ' ' }, { AWS_REGION: 'us-east-1 ' },
    { TABLE_NAME: 'Tabla con espacios' },
  ])('rechaza configuración activa inválida antes de instanciar servicios, caso %#', change => {
    const { createStore, createTransport, dependencies } = fixture()
    expect(() => createCognitoErasureLambda({ ...env, ...change }, dependencies))
      .toThrow('Falta la configuración válida del ejecutor de bajas de Cognito.')
    expect(createStore).not.toHaveBeenCalled()
    expect(createTransport).not.toHaveBeenCalled()
  })

  it.each([34_999, -1, 35_000.5, NaN, Infinity])('deja intacta la cola con tiempo inválido o insuficiente (%s)', async ms => {
    const { store, lookup, remove, dependencies } = fixture()
    const run = vi.spyOn(store, 'run')
    const handler = createCognitoErasureLambda(env, dependencies)
    expect(await handler({}, context(ms))).toEqual({ status: 'deferred' })
    expect(run).not.toHaveBeenCalled()
    expect(lookup).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it('salta trabajos inciertos y otros pools e ignora el evento al elegir un solo pendiente', async () => {
    const { store, lookup, remove, createStore, createTransport, dependencies } = fixture()
    const [checking, submitted, foreign, first, second] = [
      identity(0), identity(1), identity(2, 'us-east-1_Otro'), identity(3), identity(4),
    ]
    for (const account of [checking, submitted, foreign, first, second]) {
      await store.run(tx => stageCognitoErasure(tx, account, now))
    }
    const [checkRef, submitRef, foreignRef, , secondRef] = await store.run(pendingCognitoErasures)
    await store.run(tx => claimCognitoErasure(tx, checkRef))
    const claim = await store.run(tx => claimCognitoErasure(tx, submitRef))
    if (claim.status !== 'claimed') throw new Error('No se preparó la prueba.')
    await store.run(tx => submitCognitoErasure(tx, submitRef, claim.job, submitted.sub))

    const handler = createCognitoErasureLambda(env, dependencies)
    expect(createStore).toHaveBeenCalledExactlyOnceWith(env.TABLE_NAME)
    expect(createTransport).toHaveBeenCalledExactlyOnceWith({ userPoolId: poolId, region: env.AWS_REGION })
    const event = Object.defineProperty({}, 'jobId', { get() { throw new Error('evento ajeno') } })
    expect(await handler(event, context(35_000))).toEqual({ status: 'closed' })
    expect(lookup).toHaveBeenCalledExactlyOnceWith(poolId, first.username)
    expect(remove).not.toHaveBeenCalled()
    expect(await store.run(pendingCognitoErasures)).toEqual([checkRef, submitRef, foreignRef, secondRef])
    expect(await handler({ username: foreign.username }, context())).toEqual({ status: 'closed' })
    expect(lookup).toHaveBeenLastCalledWith(poolId, second.username)
    expect(await handler({}, context())).toEqual({ status: 'empty' })
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('vuelve a comprobar el tiempo antes de reclamar si la selección usó el margen', async () => {
    const { store, lookup, dependencies } = fixture()
    await store.run(tx => stageCognitoErasure(tx, identity(), now))
    const handler = createCognitoErasureLambda(env, dependencies)
    const getRemainingTimeInMillis = vi.fn().mockReturnValueOnce(35_001).mockReturnValue(34_999)
    expect(await handler({}, { getRemainingTimeInMillis })).toEqual({ status: 'deferred' })
    const key = cognitoSignupBlockKey(poolId, identity().username)
    expect(await store.run(tx => tx.get<CognitoErasureJob>(key))).toMatchObject({ state: 'pending' })
    expect(lookup).not.toHaveBeenCalled()
  })

  it.each([
    [[36_000, 35_500, 34_999], 'checking', 0],
    [[36_000, 35_500, 35_000, 19_999], 'submitted', 1],
  ] as const)('si el margen se agota en la operación, preserva el estado para revisión, caso %#', async (
    remaining, state, lookups,
  ) => {
    const { store, lookup, remove, dependencies } = fixture()
    const target = identity()
    lookup.mockResolvedValue({ kind: 'found', sub: target.sub })
    await store.run(tx => stageCognitoErasure(tx, target, now))
    const handler = createCognitoErasureLambda(env, dependencies)
    const getRemainingTimeInMillis = vi.fn().mockReturnValue(0)
    for (const ms of remaining) getRemainingTimeInMillis.mockReturnValueOnce(ms)
    expect(await handler({}, { getRemainingTimeInMillis })).toEqual({ status: 'needsReview' })
    const key = cognitoSignupBlockKey(poolId, target.username)
    expect(await store.run(tx => tx.get<CognitoErasureJob>(key))).toMatchObject({ state })
    expect(await handler({}, context())).toEqual({ status: 'empty' })
    expect(lookup).toHaveBeenCalledTimes(lookups)
    expect(remove).not.toHaveBeenCalled()
  })

  it('permite el borrado con el margen exacto y evita repetir un envío incierto', async () => {
    const { store, lookup, remove, dependencies } = fixture()
    const target = identity()
    await store.run(tx => stageCognitoErasure(tx, target, now))
    lookup.mockResolvedValue({ kind: 'found', sub: target.sub })
    remove.mockRejectedValue(new Error('error privado de transporte'))
    const handler = createCognitoErasureLambda(env, dependencies)
    const getRemainingTimeInMillis = vi.fn().mockReturnValue(20_000)
      .mockReturnValueOnce(35_000).mockReturnValueOnce(35_000).mockReturnValueOnce(35_000)
    expect(await handler({}, { getRemainingTimeInMillis })).toEqual({ status: 'needsReview' })
    expect(await handler({}, context())).toEqual({ status: 'empty' })
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledExactlyOnceWith(poolId, target.username)
  })

  it('el fallo al leer el almacén no expone datos ni llega al transporte', async () => {
    const { lookup, remove, dependencies } = fixture({
      async run() { throw new Error('error privado de tabla') },
    })
    const handler = createCognitoErasureLambda(env, dependencies)
    expect(await handler({}, context())).toEqual({ status: 'needsReview' })
    expect(lookup).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })
})
