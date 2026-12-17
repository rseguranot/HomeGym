import { FamilySupport } from './FamilySupport'
import type { Plan } from '../contracts'
import type { MedalCategory } from '../progress'
import { demoFamily } from '../progress/demo-family'
import { label } from './Shared'
import { useTrainingWeek } from './weekSummary'

const categories: Record<MedalCategory, string> = {
  activity: 'Mayor actividad',
  consistency: 'Constancia',
  improvement: 'Superación personal',
  goals: 'Metas cumplidas',
  personOfMonth: 'Persona del mes',
}

export function DemoFamily({ plan }: { plan: Plan }) {
  const { sessions, error } = useTrainingWeek(plan)
  if (error) return <p role="alert">{error}</p>
  if (!sessions) return <p role="status">Consultando tu semana…</p>
  const members = demoFamily(plan, sessions)
  const winners = (category: MedalCategory) =>
    members.filter(member => member.medals.includes(category)).map(member => member.name)
  return <>
    <div className="panel">
      <p className="eyebrow">Semana del {label(plan.monday)}</p>
      <h2>Mi familia</h2>
      <p>Tu actividad viene de este dispositivo. Luis y Carla son perfiles de ejemplo.</p>
      {members.map(member => (
        <section key={member.id} aria-label={member.name}>
          <div className="row">
            <b>{member.name}</b>
            <span>{member.planned
              ? member.completed + ' de ' + member.planned + (member.planned === 1 ? ' sesión' : ' sesiones')
              : 'Sin sesiones previstas'}</span>
          </div>
          {(member.id === 'luis' || member.id === 'carla') &&
            <FamilySupport key={plan.monday} plan={plan} target={member.id} name={member.name} />}
        </section>
      ))}
    </div>
    <div className="panel">
      <h2>Medallas de la semana</h2>
      <p>Así quedaría el cierre si la semana terminara ahora. Los empates comparten medalla.</p>
      {(Object.keys(categories) as MedalCategory[]).map(category => {
        const names = winners(category)
        if (category === 'personOfMonth') return null
        return <p key={category}>
          <strong>{categories[category]}</strong><br />
          {names.length ? names.join(' y ') : 'Pendiente'}
        </p>
      })}
      <small>Cuenta la actividad. El peso y las medidas quedan fuera de esta comparación.</small>
    </div>
  </>
}
