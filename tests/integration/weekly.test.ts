import { expect, it } from 'vitest'
import { weeklyTraining } from '../../src/integration/weekly'
import { planSession, startSession, stepSession, type Command, type Session } from '../../src/training'
import { account, a, b, other } from '../progress/fixtures'

const workout = { id: 'wk', title: 'Piernas y estabilidad', time: '21:00', minutes: 2,
  exercises: ['Media sentadilla', 'Elevación de talones'] }
const view = account()
view.snapshot!.active = {
  profileId: a.profileId, revision: 1, monday: '2026-12-14', reason: 'Prueba',
  days: Array.from({length:7}, (_, i) => ({date:'2026-12-' + (14+i), meals:[], workout:i===6?workout:undefined})),
}
const plan = planSession(workout, {
  gender: 'Femenino', location: 'Casa', goal: 'Ganar fuerza',
  equipment: ['Sin equipo'], limitations: ['Sin saltos'],
})
const start = Date.parse('2026-12-21T01:00:00Z')
const now = start + 300_000
const initial = startSession(a.profileId, plan, start)
const tick = (session: Session, atMs: number) => stepSession(session, {type:'tick', atMs}).session
const touch = (session: Session, command: Command) => stepSession(session, {
  type:'command', atMs:session.atMs, command, source:'touch', id:'op'+session.revision,
}).session
const end = (s: Session) => touch(s, {type:'feedback', feedback:{ feeling:'Texto privado',difficulty:'Adecuada' }})
const session = end(tick(touch(tick(initial,start+30_000),{type:'correct',reps:8}),now))
const row = {...a, session}
const zone = 'America/La_Paz'

it('actualiza el cierre del domingo sin duplicar sesiones ni exponer comentarios', () => {
  const value = weeklyTraining(view, [row, row, {...a, session:initial}],zone,now)
  expect(value.personal).toMatchObject({planned:1,completed:1,remaining:0,partial:0})
  expect(value.personal.reps).toBe(value.personal.coached - 2)
  expect(value.activity[0].date).toBe('2026-12-20')
  expect(JSON.stringify(value)).not.toContain('Texto privado')
  expect(weeklyTraining(view,[row],zone,start).activity).toEqual([])
  expect(weeklyTraining(view,[row],'UTC',now).activity).toEqual([])
})
it('descarta registros de otra familia o perfil y exige una membresía vigente', () => {
  expect(weeklyTraining(view,[{...other,session},{...b,session}],zone,now).activity).toEqual([])
  expect(() => weeklyTraining({...view,status:'inactive'},[row],zone,now)).toThrow()
})
it('el cierre anticipado se registra sin dar por cumplida la rutina', () => {
  const partial = end(touch(touch(tick(initial,start+9000),{type:'finish'}),{type:'confirm'}))
  expect(weeklyTraining(view,[{...a,session:partial}],zone,now).personal)
    .toMatchObject({planned:1,completed:0,partial:1,remaining:1,reps:3})
})
