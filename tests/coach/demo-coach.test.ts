import { describe, expect, it } from 'vitest'
import { hash, loginKey, type Account } from '../../server/accounts/model'
import { demoCoach } from '../../server/demo-coach'
import { Denied, type Store } from '../../server/port'
import { memoryStore } from '../../server/store'
import { coachBudget, memoryLimits } from '../../src/coach'
import type { Answers } from '../../src/contracts'
import { transition } from '../../src/domain/actions'
import { example } from '../domain/example'
import { owner } from './fixtures'

const now = Date.UTC(2026, 11, 14, 16) // lunes al mediodía en La Paz
const status = { type: 'status' } as const
const ask = (id: string, text = '¿Qué tengo hoy?') => ({ type: 'ask', id, text }) as const

function member(
  id: string,
  familyId: string,
  gender: Answers['gender'] = 'Femenino',
  age = 25,
): Account {
  const profile = { id, name: id, email: id + '@example.test' }
  const draft = transition(
    { profile, answers: {}, revision: 0, step: 0 },
    0,
    { type: 'generate', answers: { ...example, age, gender } },
    new Date(2026, 11, 14, 12),
  )
  const snapshot = transition(draft, draft.revision, { type: 'accept' })
  return { login: loginKey(id), status: 'active', role: 'member', familyId, snapshot }
}

const ana = member('ana', 'norte')
const juan = member('juan', 'norte', 'Masculino')
const rosa = member('rosa', 'sur', 'Femenino', 16)

async function setup(global = 2000, family = 1000) {
  const store = memoryStore()
  const budget = coachBudget(store, () => now)
  await budget.setLimit(owner, 'global', global)
  for (const familyId of ['norte', 'sur']) await budget.setLimit(owner, { familyId }, family)
  const usage = (id = 'norte') => budget.usage(owner, id)
  return { store, budget, usage }
}

describe('Simulador de texto del laboratorio', () => {
  it('lee la semana aceptada, distingue los coaches y no modifica el plan ni registra comidas', async () => {
    const { store, usage } = await setup()
    const before = structuredClone(ana)
    expect(await demoCoach(store, ana, status, now)).toEqual({
      available: true,
      memory: { revision: 0, entries: [] },
    })
    expect((await usage()).global.spent).toBe(0)
    const { reply } = await demoCoach(store, ana, ask('primera-1'), now)
    const workout = ana.snapshot.active!.days[0].workout!
    expect(reply).toContain('Sofía')
    expect(reply).toContain(workout.title)
    expect(reply).toContain(workout.time)
    expect(reply).toContain(workout.minutes + ' min')
    expect((await demoCoach(store, juan, ask('segunda-2'), now + 86_400_000)).reply).toMatch(
      /Leo[\s\S]+descanso/,
    )
    expect((await demoCoach(store, ana, ask('tercera-3', 'Mi menú'), now)).reply).toContain(
      '5 comidas',
    )
    expect((await demoCoach(store, ana, ask('semana-4'), now + 7 * 86_400_000)).reply).toContain(
      '3 sesiones',
    )
    expect(ana).toEqual(before)
    expect(await usage()).toMatchObject({
      global: { spent: 400, held: 0, available: 1600 },
      family: { spent: 400, held: 0, available: 600 },
    })
  })

  it('no reenvía texto libre ni persiste preguntas, respuestas o identificadores sin procesar', async () => {
    const { store, usage } = await setup()
    const writes: string[] = []
    const audit: Store = {
      run: (fn) =>
        store.run((tx) =>
          fn({
            ...tx,
            put(key, value) {
              writes.push(JSON.stringify({ key, value }))
              tx.put(key, value)
            },
          }),
        ),
    }
    const cmd = ask(
      'mensaje-privado-1',
      '¿Qué dieta me recomiendas para perder 8 kilos? Texto ficticio.',
    )
    const result = await demoCoach(audit, rosa, cmd, now)
    expect(result.reply).toMatch(/Sofía[\s\S]+simulación/)
    expect(result.reply).not.toMatch(/8 kilos|ficticio|kcal/)
    expect(result.memory.entries).toEqual([])
    expect(writes.join('')).toContain(hash(JSON.stringify(['rosa', 'sur', cmd.id])))
    expect(writes.join('')).not.toMatch(/mensaje-privado|dieta|ficticio|Sofía/)
    expect((await usage('sur')).family.spent).toBe(100)
  })

  it('solo una consulta concurrente produce respuesta y cargo, incluso al perder la respuesta original', async () => {
    const { store, usage } = await setup(2000, 100)
    const send = () => demoCoach(store, ana, ask('intento-doble'), now)
    const results = await Promise.all([send(), send(), send()])
    expect(results.filter((result) => result.reply?.includes('Sofía'))).toHaveLength(1)
    expect(results.filter((result) => result.repeated)).toHaveLength(2)
    expect(results.every((result) => !result.available)).toBe(true)
    const again = await demoCoach(store, ana, ask('intento-doble', 'Otro texto'), now)
    expect(again).toMatchObject({
      repeated: true,
      available: false,
      reply: expect.stringMatching(/otro cobro/),
    })
    expect(await usage()).toMatchObject({
      global: { spent: 100, held: 0 },
      family: { spent: 100, held: 0 },
    })
  })

  it('separa el mismo ID por perfil y por familia', async () => {
    const { store, usage } = await setup()
    const cmd = ask('mismo-intento')
    for (const actor of [ana, juan, { ...ana, familyId: 'sur' }]) {
      expect((await demoCoach(store, actor, cmd, now)).repeated).toBeFalsy()
      expect((await demoCoach(store, actor, cmd, now)).repeated).toBe(true)
    }
    expect((await usage()).family.spent).toBe(200)
    expect(await usage('sur')).toMatchObject({ family: { spent: 100 }, global: { spent: 300 } })
  })

  it.each([
    { scope: 'familiar', global: 2000, family: 100, other: juan },
    { scope: 'general', global: 100, family: 1000, other: rosa },
  ])('respeta el último cupo $scope en una carrera', async ({ global, family, other }) => {
    const { store, usage } = await setup(global, family)
    const pair = await Promise.allSettled([
      demoCoach(store, ana, ask('pregunta-1'), now),
      demoCoach(store, other, ask('pregunta-2'), now),
    ])
    expect(pair.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(pair.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { status: 429, message: expect.stringMatching(/pausa/) },
    })
    expect((await usage()).global).toMatchObject({ spent: 100, held: 0 })
    expect((await demoCoach(store, ana, status, now)).available).toBe(false)
    expect((await demoCoach(store, rosa, status, now)).available).toBe(global > 100)
  })

  it('avisa al 80 %, pausa al agotar el cupo y reinicia el gasto mensual sin reabrir solicitudes', async () => {
    const { store, budget, usage } = await setup()
    for (let i = 0; i < 10; i++) {
      const result = await demoCoach(store, ana, ask('solicitud-' + i), now)
      expect(result.available).toBe(i < 9)
    }
    expect(await budget.takeAlerts(owner, 'norte')).toMatchObject([
      { scope: { familyId: 'norte' }, spent: 800 },
    ])
    const denied = ask('sin-saldo')
    await expect(demoCoach(store, juan, denied, now)).rejects.toBeInstanceOf(Denied)
    expect((await usage()).family).toMatchObject({ spent: 1000, held: 0 })
    const january = Date.UTC(2027, 0, 1, 0, 0)
    expect((await demoCoach(store, ana, status, january)).available).toBe(true)
    await expect(demoCoach(store, juan, denied, january)).rejects.toMatchObject({ status: 429 })
    expect((await demoCoach(store, ana, ask('solicitud-0'), january)).repeated).toBe(true)
    await demoCoach(store, juan, ask('nueva-consulta'), january)
    expect((await coachBudget(store, () => january).usage(owner, 'norte')).family.spent).toBe(100)
  })

  it('revierte todo si la transacción protegida pierde la autorización antes de confirmar', async () => {
    const { store, usage } = await setup()
    const guarded: Store = {
      run: (fn) =>
        store.run(async (tx) => {
          await fn(tx)
          throw new Denied('La membresía cambió.')
        }),
    }
    const cmd = ask('reintento-seguro')
    await expect(demoCoach(guarded, ana, cmd, now)).rejects.toMatchObject({ status: 403 })
    expect(await usage()).toMatchObject({
      global: { spent: 0, held: 0 },
      family: { spent: 0, held: 0 },
    })
    expect((await demoCoach(store, ana, cmd, now)).reply).toContain('Sofía')
    expect((await usage()).global.spent).toBe(100)
  })

  it('rechaza una baja, un plan sin aceptar o ajeno y una pregunta vacía antes de cobrar', async () => {
    const { store, usage } = await setup()
    const cmd = ask('sin-permiso')
    const pending = { ...ana.snapshot, draft: ana.snapshot.active, active: undefined }
    const foreign = { ...ana.snapshot, active: juan.snapshot.active }
    await expect(
      demoCoach(store, { ...ana, status: 'inactive' }, status, now),
    ).rejects.toBeInstanceOf(Denied)
    await expect(demoCoach(store, { ...ana, snapshot: pending }, cmd, now)).rejects.toMatchObject({
      status: 409,
    })
    await expect(demoCoach(store, { ...ana, snapshot: foreign }, cmd, now)).rejects.toMatchObject({
      status: 403,
    })
    await expect(demoCoach(store, ana, ask('sin-texto', '  '), now)).rejects.toMatchObject({
      status: 400,
    })
    expect((await usage()).global).toMatchObject({ spent: 0, held: 0 })
  })
})

describe('Memoria privada del simulador', () => {
  it('aplica el resumen vigente sin repetir las notas y descarta las versiones corregidas o borradas', async () => {
    const { store, usage } = await setup()
    const original = await demoCoach(store, ana, ask('consulta-1'), now)
    const added = await demoCoach(
      store,
      ana,
      {
        type: 'remember',
        revision: 0,
        scope: 'profile',
        text: '  Prefiero   respuestas  breves.  ',
      },
      now,
    )
    expect(added.memory).toEqual({
      revision: 1,
      entries: [{ id: 1, text: 'Prefiero respuestas breves.', scope: 'profile' }],
    })
    const brief = await demoCoach(store, ana, ask('consulta-2'), now)
    expect(brief.reply).toContain(ana.snapshot.active!.days[0].workout!.time)
    expect(brief.reply!.length).toBeLessThan(original.reply!.length)
    expect(brief.reply).not.toContain('Prefiero')
    const modified = await demoCoach(
      store,
      ana,
      {
        type: 'edit',
        revision: 1,
        id: 1,
        text: 'Prefiero explicaciones.',
      },
      now,
    )
    expect(modified.memory.entries).toEqual([
      { id: 1, scope: 'profile', text: 'Prefiero explicaciones.' },
    ])
    expect((await demoCoach(store, ana, ask('consulta-3'), now)).reply).toEqual(original.reply)
    const erased = await demoCoach(store, ana, { type: 'forget', revision: 2, id: 1 }, now)
    expect(erased.memory).toEqual({ revision: 3, entries: [] })
    expect((await demoCoach(store, ana, ask('consulta-4', '¿Qué recuerdas?'), now)).reply).toMatch(
      /no tienes recuerdos/,
    )
    expect((await usage()).family.spent).toBe(400)
  })

  it('omite fecha y zona internas y vence solo el recuerdo de hoy a medianoche de La Paz', async () => {
    const { store, usage } = await setup()
    const midnight = Date.UTC(2026, 11, 15, 4)
    const permanent = {
      type: 'remember',
      revision: 0,
      scope: 'profile',
      text: 'Prefiero la mañana.',
    } as const
    await demoCoach(store, ana, permanent, midnight - 3000)
    await demoCoach(
      store,
      ana,
      { ...permanent, scope: 'today', revision: 1, text: 'Hoy por la tarde.' },
      midnight - 2000,
    )
    const edited = await demoCoach(
      store,
      ana,
      {
        type: 'edit',
        revision: 2,
        id: 2,
        text: 'Hoy por la noche.',
      },
      midnight - 1000,
    )
    expect(edited.memory.entries[1]).toEqual({ id: 2, scope: 'today', text: 'Hoy por la noche.' })
    expect((await demoCoach(store, ana, status, midnight)).memory).toEqual({
      revision: 4,
      entries: [{ id: 1, scope: 'profile', text: permanent.text }],
    })
    await expect(
      demoCoach(store, ana, { type: 'forget', revision: 4, id: 2 }, midnight),
    ).rejects.toMatchObject({ status: 409 })
    expect((await usage()).global.spent).toBe(0)
  })

  it('aplica una preferencia temporal reciente sin sustituir la habitual', async () => {
    const { store } = await setup()
    const midnight = Date.UTC(2026, 11, 15, 4)
    await demoCoach(
      store,
      ana,
      {
        type: 'remember',
        revision: 0,
        scope: 'profile',
        text: 'Prefiero respuestas breves.',
      },
      now,
    )
    await demoCoach(
      store,
      ana,
      {
        type: 'remember',
        revision: 1,
        scope: 'today',
        text: 'Hoy prefiero una explicación detallada.',
      },
      now,
    )
    const last = await demoCoach(store, ana, ask('antes-del-cambio'), midnight - 1)
    const next = await demoCoach(store, ana, ask('despues-del-cambio'), midnight)
    expect(last.reply).toContain('En Inicio')
    expect(next.reply).toContain('descanso')
    expect(next.reply).not.toContain('En Inicio')
    expect(next.memory).toEqual({
      revision: 3,
      entries: [{ id: 1, scope: 'profile', text: 'Prefiero respuestas breves.' }],
    })
  })

  it('conserva el control de la memoria durante la pausa y aísla perfiles del mismo grupo y de otro', async () => {
    const { store, usage } = await setup(2000, 0)
    const own = await demoCoach(
      store,
      ana,
      {
        type: 'remember',
        revision: 0,
        text: 'Nota privada ficticia.',
        scope: 'profile',
      },
      now,
    )
    expect(own.available).toBe(false)
    for (const actor of [juan, rosa]) {
      expect((await demoCoach(store, actor, status, now)).memory).toEqual({
        revision: 0,
        entries: [],
      })
      await expect(
        demoCoach(store, actor, { type: 'edit', revision: 0, id: 1, text: 'Cambio.' }, now),
      ).rejects.toBeInstanceOf(Denied)
      await expect(
        demoCoach(store, actor, { type: 'forget', revision: 0, id: 1 }, now),
      ).rejects.toBeInstanceOf(Denied)
    }
    expect(await demoCoach(store, ana, status, now)).toEqual(own)
    const removed = await demoCoach(store, ana, { type: 'forget', revision: 1, id: 1 }, now)
    expect(removed).toEqual({ available: false, memory: { revision: 2, entries: [] } })
    expect((await usage()).global).toMatchObject({ spent: 0, held: 0 })
  })

  it('solo aplica un cambio por revisión y traduce errores de memoria sin filtrar las notas', async () => {
    const { store, usage } = await setup()
    const note = {
      type: 'remember',
      revision: 0,
      text: 'Recordatorio de prueba.',
      scope: 'profile',
    } as const
    await expect(
      demoCoach(store, ana, { ...note, text: 'a'.repeat(memoryLimits.text + 1) }, now),
    ).rejects.toMatchObject({ status: 400 })
    await demoCoach(store, ana, note, now)
    const pair = await Promise.allSettled([
      demoCoach(
        store,
        ana,
        { type: 'edit', revision: 1, id: 1, text: 'Corrección de prueba.' },
        now,
      ),
      demoCoach(store, ana, { type: 'forget', revision: 1, id: 1 }, now),
    ])
    expect(pair.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const conflict = pair.find((result) => result.status === 'rejected')!
    expect(conflict.reason).toBeInstanceOf(Denied)
    expect(conflict.reason).toMatchObject({
      status: 409,
      message: expect.stringMatching(/memoria cambió/),
    })
    expect(conflict.reason.message).not.toContain('de prueba')
    const result = await demoCoach(store, ana, status, now)
    expect(result.memory.revision).toBe(2)
    expect(JSON.stringify(result)).not.toContain(note.text)
    expect((await usage()).global.spent).toBe(0)
  })
})
