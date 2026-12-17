// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { trainingStore as store, sessionSummary, type Command, type PendingSession } from '../../src/training'
import { plan } from './device'

const start = () => store.start('p1', plan, 0)
const tick = (atMs: number) => store.step('p1', plan.workoutId, { type: 'tick', atMs })
const touch = (atMs: number, command: Command, id = String(atMs)) =>
  store.step('p1', plan.workoutId, { type: 'command', source: 'touch', id, atMs, command })

describe('Sesión persistente en IndexedDB', () => {
  it('recupera una interrupción sin aviso y guarda la pausa antes de devolverla', async () => {
    await start()
    await touch(31_000, { type: 'correct', reps: 8 })
    await tick(69_000)
    vi.resetModules()
    const { trainingStore: reopened } = await import('../../src/training')
    const loaded = await reopened.restore('p1', plan.workoutId, 500_000)
    expect(loaded).toMatchObject({
      mode: { type: 'paused', reason: 'closed' }, activeMs: 69_000,
      sets: [{ coached: 10, corrected: 8 }, { coached: 3 }],
    })
    expect((await tick(550_000)).session).toEqual(loaded)
    await touch(550_000, { type: 'resume' })
    expect((await tick(553_000)).counts).toMatchObject([{ rep: 4 }])
    await store.step('p1', plan.workoutId, { type: 'close', atMs: 554_000 })
    const restarted = await touch(560_000, { type: 'restart' })
    expect(restarted.session.sets).toMatchObject([{ coached: 10, corrected: 8 }, { coached: 0 }])
  })

  it('serializa dos inicios y dos órdenes simultáneas sin repetir los efectos', async () => {
    const [first, second] = await Promise.all([start(), start()])
    expect(second).toEqual(first)
    const results = await Promise.all([touch(30_000, { type: 'extend-rest' }), touch(30_000, { type: 'extend-rest' })])
    expect(results.flatMap(item => item.counts)).toHaveLength(10)
    expect(results[1].session).toEqual(results[0].session)
    expect(results[0].session.extraRestMs).toBe(15_000)
    const [left, right] = await Promise.all([tick(31_000), touch(31_000, { type: 'correct', reps: 7 })])
    expect([left, right].every(item => item.session.extraRestMs === 15_000)).toBe(true)
    expect((await tick(32_000)).session.sets[0].corrected).toBe(7)
  })

  it('volver a iniciar una rutina existente en otro momento no consume el tiempo sin la app', async () => {
    await start()
    await tick(9_000)
    const reopened = await store.start('p1', plan, 800_000)
    expect(reopened.mode).toEqual({ type: 'paused', reason: 'closed' })
    expect((await tick(805_000)).session.activeMs).toBe(9_000)
    expect((await tick(805_000)).counts).toEqual([])
  })

  it('un fallo de escritura no confirma una repetición ni deja otra revisión en la cola', async () => {
    await start()
    await store.sync('p1', async () => {})
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key)
      this.transaction.abort()
      return request
    })
    await expect(tick(3_000)).rejects.toThrow(/almacenamiento/)
    expect(await store.sync('p1', async () => {})).toEqual({ sent: 0, failed: 0 })
    expect((await tick(3_000)).counts).toMatchObject([{ rep: 1 }])
  })

  it('no abre IndexedDB al importar y avisa si el dispositivo no permite guardar', async () => {
    vi.stubGlobal('indexedDB', undefined)
    vi.resetModules()
    const { trainingStore } = await import('../../src/training')
    await expect(trainingStore.start('p1', plan, 0)).rejects.toThrow(/almacenamiento/)
  })

  it('separa por perfil y rutina y borra solo las sesiones, la cola y los volúmenes del perfil indicado', async () => {
    await start()
    await store.start('p1', { ...plan, workoutId: 'sesion-2' }, 0)
    await store.start('p10', plan, 0)
    await tick(9_000)
    const other = await store.restore('p1', 'sesion-2', 10_000)
    expect(other?.activeMs).toBe(0)
    const volumes = { voice: 0.9, music: 0.2 }
    for (const profileId of ['p1', 'p10']) {
      await store.saveVolumes(profileId, 'equipo-a', volumes)
      await store.saveVolumes(profileId, 'equipo-b', volumes)
    }
    await store.deleteProfile('p1')
    expect(await store.restore('p1', plan.workoutId, 10_000)).toBeNull()
    expect(await store.restore('p1', 'sesion-2', 10_000)).toBeNull()
    await expect(tick(12_000)).rejects.toThrow(/sesión guardada/)
    for (const device of ['equipo-a', 'equipo-b']) {
      expect(await store.loadVolumes('p1', device)).toEqual({ voice: 1, music: 0.5 })
      expect(await store.loadVolumes('p10', device)).toEqual(volumes)
    }
    const send = vi.fn(async (_item: PendingSession) => {})
    expect(await store.sync('p1', send)).toEqual({ sent: 0, failed: 0 })
    expect(await store.sync('p10', send)).toEqual({ sent: 1, failed: 0 })
    expect(send.mock.calls[0][0].session).toMatchObject({ profileId: 'p10', activeMs: 0 })
  })

  it('el cierre con retroalimentación persiste y volver a abrir no crea otra sesión', async () => {
    await start()
    await tick(120_000)
    const feedback = { feeling: 'Bien', difficulty: 'Adecuada' } as const
    const end = await touch(130_000, { type: 'feedback', feedback })
    expect(await store.restore('p1', plan.workoutId, 140_000)).toEqual(end.session)
    expect(await start()).toEqual(end.session)
    expect(sessionSummary(end.session)).toMatchObject({ feedback, complete: true, recordedReps: 20 })
  })
})

describe('Cola local con transporte simulado', () => {
  it('reintenta con la misma clave tras perder la respuesta y agrupa reconexiones simultáneas', async () => {
    await start()
    await tick(3_000)
    const { session } = await tick(6_000)
    const accepted = new Map<string, PendingSession>()
    const send = vi.fn(async (item: PendingSession) => {
      if (!accepted.has(item.idempotencyKey)) {
        accepted.set(item.idempotencyKey, item)
        throw new Error('Se perdió la respuesta.')
      }
    })
    expect(await store.sync('p1', send)).toEqual({ sent: 0, failed: 1 })
    vi.resetModules()
    const { trainingStore: reopened } = await import('../../src/training')
    await Promise.all([reopened.sync('p1', send), reopened.sync('p1', send)])
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0])
    expect(accepted.size).toBe(1)
    expect(send.mock.calls[0][0].session).toEqual(session)
    expect(await store.sync('p1', send)).toEqual({ sent: 0, failed: 0 })
  })

  it('una confirmación tardía mantiene pendiente el progreso más reciente', async () => {
    await start()
    const first = vi.fn(async (_item: PendingSession) => { await tick(9_000) })
    await store.sync('p1', first)
    const next = vi.fn(async (_item: PendingSession) => {})
    expect(await store.sync('p1', next)).toEqual({ sent: 1, failed: 0 })
    expect(next.mock.calls[0][0].idempotencyKey).not.toBe(first.mock.calls[0][0].idempotencyKey)
    expect(next.mock.calls[0][0].session.sets[0].coached).toBe(3)
  })

  it('si se borra el perfil durante un envío no revive los datos ni envía las sesiones pendientes', async () => {
    await start()
    await store.start('p1', { ...plan, workoutId: 'sesion-2' }, 0)
    const send = vi.fn(async (_item: PendingSession, _signal: AbortSignal) => store.deleteProfile('p1'))
    await store.sync('p1', send)
    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0][1].aborted).toBe(true)
    expect(await store.restore('p1', plan.workoutId, 120_000)).toBeNull()
    expect(await store.sync('p1', send)).toEqual({ sent: 0, failed: 0 })
  })

  it('un fallo parcial conserva solo la sesión pendiente para la siguiente reconexión', async () => {
    await start()
    await store.start('p1', { ...plan, workoutId: 'sesion-2' }, 0)
    const response = await store.sync('p1', async ({ session }) => {
      if (session.plan.workoutId === plan.workoutId) throw new Error('Sin confirmación.')
    })
    expect(response).toEqual({ sent: 1, failed: 1 })
    const send = vi.fn(async (_item: PendingSession) => {})
    expect(await store.sync('p1', send)).toEqual({ sent: 1, failed: 0 })
    expect(send.mock.calls[0][0].session.plan.workoutId).toBe(plan.workoutId)
  })
})
