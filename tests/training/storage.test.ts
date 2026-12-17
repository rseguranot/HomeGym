// @vitest-environment node
import { openDB } from 'idb'
import { describe, expect, it, vi } from 'vitest'
import { trainingStore as store, sessionSummary, type Command, type PendingSession } from '../../src/training'
import { plan } from './device'

const start = () => store.start('p1', plan, 0)
const tick = (atMs: number) => store.step('p1', plan.workoutId, { type: 'tick', atMs })
const touch = (atMs: number, command: Command, id = String(atMs)) =>
  store.step('p1', plan.workoutId, { type: 'command', source: 'touch', id, atMs, command })

async function finish(profileId = 'p1', workoutId = plan.workoutId) {
  await store.start(profileId, { ...plan, workoutId }, 0)
  await store.step(profileId, workoutId, { type: 'tick', atMs: plan.durationMs })
  return store.step(profileId, workoutId, {
    type: 'command', source: 'touch', id: 'cierre', atMs: plan.durationMs + 1,
    command: { type: 'feedback', feedback: { feeling: 'Bien', difficulty: 'Adecuada' } },
  })
}

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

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

describe('Historial local de entrenamiento', () => {
  it('lee un solo perfil en una transacción de lectura e incluye cierres sincronizados y pendientes', async () => {
    const synced = await finish('p1', 'semana-1')
    await store.syncFinished('p1', async () => {})
    const pending = await finish('p1', '\uffff-semana-2')
    await finish('p10', 'semana-1')
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction')
    const open = vi.spyOn(IDBObjectStore.prototype, 'openCursor')
    const history = await store.finished('p1')
    expect(history).toHaveLength(2)
    expect(history).toEqual(expect.arrayContaining([synced.session, pending.session]))
    expect(transaction).toHaveBeenCalledOnce()
    expect(transaction.mock.calls[0][1]).toBe('readonly')
    expect(open).toHaveBeenCalledOnce()
    const range = open.mock.calls[0][0] as IDBKeyRange
    expect(range.includes(['p1', '\uffff-semana-2'])).toBe(true)
    expect(range.includes(['p10', 'semana-1'])).toBe(false)
    expect(range.includes(['p0', 'semana-1'])).toBe(false)
    const send = vi.fn(async (_item: PendingSession) => {})
    expect(await store.syncFinished('p1', send)).toEqual({ sent: 1, failed: 0 })
    expect(send.mock.calls[0][0].session).toEqual(pending.session)
  })

  it('incluye un cierre anticipado solo al guardar la valoración y deja intactas las sesiones abiertas', async () => {
    const running = await store.start('p1', { ...plan, workoutId: 'activa' }, 0)
    await store.start('p1', { ...plan, workoutId: 'pausa' }, 0)
    const paused = await store.step('p1', 'pausa', { type: 'close', atMs: 3_000 })
    await start()
    await touch(9_000, { type: 'finish' })
    await touch(10_000, { type: 'confirm' })
    expect(await store.finished('p1')).toEqual([])
    const partial = await touch(11_000, {
      type: 'feedback', feedback: { feeling: 'Faltó tiempo', difficulty: 'Adecuada', shortOnTime: true },
    })
    expect(await store.finished('p1')).toEqual([partial.session])
    expect(await store.read('p1', 'activa')).toEqual(running)
    expect(await store.read('p1', 'pausa')).toEqual(paused.session)
    expect(await store.finished('sin-historial')).toEqual([])
    await expect(store.finished('  ')).rejects.toThrow(/perfil/)
  })

  it('omite filas dañadas o con perfil o rutina distintos de la clave sin ocultar cierres válidos', async () => {
    const { session } = await finish('p1', 'válida')
    const db = await openDB('homegym-training', 1)
    try {
      const foreign = { ...session, profileId: 'p10', plan: { ...plan, workoutId: 'ajena' } }
      await db.put('sessions', { session: foreign }, ['p1', 'ajena'])
      await db.put('sessions', { session }, ['p1', 'otra-rutina'])
      await db.put('sessions', { session }, ['p1', 'válida', 'extra'])
      await db.put('sessions', { session: { ...session, plan: null } }, ['p1', 'sin-plan'])
      await db.put('sessions', {}, ['p1', 'sin-sesión'])
    } finally {
      db.close()
    }
    expect(await store.finished('p1')).toEqual([session])
    expect(await store.finished('p10')).toEqual([])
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

describe('Envío de sesiones finalizadas y cierre de perfil', () => {
  it('omite sesiones activas, pausadas y en cierre sin cambiarlas ni contarlas', async () => {
    await start()
    await store.start('p1', { ...plan, workoutId: 'pausa' }, 0)
    await store.step('p1', 'pausa', { type: 'close', atMs: 3_000 })
    await store.start('p1', { ...plan, workoutId: 'cierre' }, 0)
    await store.step('p1', 'cierre', { type: 'tick', atMs: plan.durationMs })
    const { session } = await finish('p1', 'lista')
    await finish('p2', 'lista')
    const before: PendingSession[] = []
    await store.sync('p1', async item => {
      before.push(item)
      throw new Error('Sin conexión')
    })
    const send = vi.fn(async (_item: PendingSession) => {})
    expect(await store.syncFinished('p1', send)).toEqual({ sent: 1, failed: 0 })
    expect(await store.syncFinished('p1', send)).toEqual({ sent: 0, failed: 0 })
    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0][0].session).toEqual(session)
    const remaining: PendingSession[] = []
    expect(await store.sync('p1', async item => { remaining.push(item) })).toEqual({ sent: 3, failed: 0 })
    expect(remaining).toEqual(before.filter(item => item.session.mode.type !== 'finished'))
    expect(await store.syncFinished('p2', send)).toEqual({ sent: 1, failed: 0 })
    expect(send.mock.calls[1][0].session.profileId).toBe('p2')
  })

  it('agrupa reintentos del mismo filtro y mantiene la clave de un cierre rechazado', async () => {
    await finish()
    const send = vi.fn(async (_item: PendingSession) => {}).mockRejectedValueOnce(new Error('Sin red'))
    const first = store.syncFinished('p1', send)
    expect(store.syncFinished('p1', send)).toBe(first)
    expect(await first).toEqual({ sent: 0, failed: 1 })
    expect(await store.syncFinished('p1', send)).toEqual({ sent: 1, failed: 0 })
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0])
  })

  it('el envío general espera al filtrado y solo recibe los pendientes restantes', async () => {
    await start()
    await store.start('p1', { ...plan, workoutId: 'otra' }, 0)
    await finish('p1', 'lista')
    const sequence: string[] = []
    const filtered = store.syncFinished('p1', async ({ session }) => {
      sequence.push('cerrada ' + session.mode.type)
    })
    const general = store.sync('p1', async ({ session }) => {
      sequence.push('general ' + session.mode.type)
    })
    expect(await Promise.all([filtered, general])).toEqual([{ sent: 1, failed: 0 }, { sent: 2, failed: 0 }])
    expect(sequence).toEqual(['cerrada finished', 'general running', 'general running'])
  })

  it('la respuesta de una revisión activa no confirma el cierre creado mientras se enviaba', async () => {
    await start()
    const entered = gate()
    const reply = gate()
    const first = vi.fn(async (_item: PendingSession) => {
      entered.release()
      await reply.wait
    })
    const general = store.sync('p1', first)
    await entered.wait
    const { session } = await finish()
    const send = vi.fn(async (_item: PendingSession) => {})
    const filtered = store.syncFinished('p1', send)
    reply.release()
    expect(await general).toEqual({ sent: 1, failed: 0 })
    expect(await filtered).toEqual({ sent: 1, failed: 0 })
    expect(first.mock.calls[0][0].session.mode.type).toBe('running')
    expect(send.mock.calls[0][0].session).toEqual(session)
    expect(send.mock.calls[0][0].idempotencyKey).not.toBe(first.mock.calls[0][0].idempotencyKey)
    expect(await store.sync('p1', send)).toEqual({ sent: 0, failed: 0 })
  })

  it.each(['sync', 'syncFinished'] as const)('cancelar %s al llegar la respuesta conserva la cola de ambos filtros',
    async method => {
      await finish()
      await finish('p1', 'sesion-2')
      await finish('p2')
      const entered = gate()
      const reply = gate()
      const send = vi.fn(async (_item: PendingSession, _signal: AbortSignal) => {
        entered.release()
        await reply.wait
      })
      const current = store[method]('p1', send)
      await entered.wait
      const next = vi.fn(async () => {})
      const queued = method === 'sync' ? store.syncFinished('p1', next) : store.sync('p1', next)
      const other = store.syncFinished('p2', async () => {})
      reply.release()
      store.cancelSync('p1')
      expect(send.mock.calls[0][1].aborted).toBe(true)
      expect(await current).toEqual({ sent: 0, failed: 0 })
      expect(await queued).toEqual({ sent: 0, failed: 0 })
      expect(next).not.toHaveBeenCalled()
      expect(send).toHaveBeenCalledOnce()
      expect(await other).toEqual({ sent: 1, failed: 0 })
      const retry = vi.fn(async (_item: PendingSession) => {})
      expect(await store.syncFinished('p1', retry)).toEqual({ sent: 2, failed: 0 })
      expect(retry.mock.calls[0][0]).toEqual(send.mock.calls[0][0])
    })

  it('cancela incluso si IndexedDB ya recibió la escritura de confirmación', async () => {
    await finish()
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key)
      store.cancelSync('p1')
      return request
    })
    const send = vi.fn(async (_item: PendingSession) => {})
    expect(await store.syncFinished('p1', send)).toEqual({ sent: 0, failed: 0 })
    expect(await store.syncFinished('p1', send)).toEqual({ sent: 1, failed: 0 })
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0])
  })

  it('una respuesta posterior al cierre no elimina el envío de la nueva conexión', async () => {
    await finish()
    const entered = gate()
    const reply = gate()
    const old = store.syncFinished('p1', async () => {
      entered.release()
      await reply.wait
      throw new Error('Envío cancelado')
    })
    await entered.wait
    store.cancelSync('p1')
    const retry = gate()
    const current = store.syncFinished('p1', async () => retry.wait)
    reply.release()
    expect(await old).toEqual({ sent: 0, failed: 0 })
    const duplicate = store.syncFinished('p1', async () => {})
    retry.release()
    expect(duplicate).toBe(current)
    expect(await current).toEqual({ sent: 1, failed: 0 })
  })
})
