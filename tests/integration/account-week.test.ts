import { expect, it } from 'vitest'
import { execute } from '../../server/accounts'
import { parseCommand } from '../../server/commands'
import { memoryStore } from '../../server/store'
import type { AccountCommand } from '../../src/contracts/accounts'
import { acceptedFoodAgenda } from '../../src/food'
import { planReminders } from '../../src/reminders'
import { plannedSessions } from '../../src/progress'
import { example } from '../domain/example'

async function preview(timeZone: string) {
  const store = memoryStore()
  const access = {
    identity:{ name:'Ada', sub:'owner', email:'ada@example.test' },
    ownerSub:'owner', allowTeens:false, now: Date.parse('2026-12-21T01:00:00Z'),
  }
  const call = (cmd: AccountCommand) => store.run(tx =>
    execute(tx, access, parseCommand(JSON.stringify(cmd))))
  await call({ type:'createFamily',name:'Grupo',household:'Casa' })
  const result = await call({type:'planner',timeZone,revision:0,action:{type:'generate',answers:example}})
  return {call,snapshot:result.view.snapshot!}
}

it('el domingo de noche en La Paz sigue siendo la semana local aunque en UTC sea lunes',async () => {
  expect((await preview('UTC')).snapshot.draft!.monday).toBe('2026-12-21')
  await expect(preview('Zona/Inventada')).rejects.toThrow(/zona horaria/)
  const {call,snapshot} = await preview('America/La_Paz')
  expect(snapshot.draft!.monday).toBe('2026-12-14')
  const day = snapshot.draft!.days[0]
  const moved = await call({type:'planner',revision:snapshot.revision,action:{
    type:'reschedule',workoutId:day.workout!.id,time:'09:30',
  }})
  const edited = await call({type:'planner',revision:moved.view.snapshot!.revision,action:{
    type:'replace',mealId:day.meals[0].id,title:'Casabe con aguacate',
  }})
  const accept = {type:'planner',revision:edited.view.snapshot!.revision,action:{type:'accept'}} as const
  const {view} = await call(accept)
  expect((await call(accept)).view).toEqual(view)
  expect(plannedSessions(view)).toHaveLength(3)
  const food = acceptedFoodAgenda(view)
  expect(food.days[0].meals[0].title).toBe('Casabe con aguacate')
  expect(food.status).toBe('review')
  const alerts = planReminders({snapshot:view.snapshot!,enabled:true,
    now:{date:'2026-12-14',time:'00:00'},mealTimes:{[day.meals[0].slot]:'07:00'}})
  expect(alerts[0]).toMatchObject({kind:'meal',body:'Casabe con aguacate'})
  expect(alerts[1]).toMatchObject({kind:'workout',time:'09:15'})
})
