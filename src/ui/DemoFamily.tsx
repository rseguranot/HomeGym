import { MemberCard } from './FamilyMetrics'
import { FamilySupport } from './FamilySupport'
import type { Plan } from '../contracts'
import type { MedalCategory } from '../progress'
import { demoFamily } from '../progress/demo-family'
import { iso, label, local, Modal } from './Shared'
import { useEffect, useState } from 'react'
import type { DemoSnapshot } from '../data/planner'
import { trainingStore, type Session } from '../training'
import { demoAwards } from '../progress/demo-awards'
import { shift } from '../progress/core'

const categories: Record<MedalCategory, string> = {
  activity: 'Mayor actividad',
  consistency: 'Constancia',
  improvement: 'Superación personal',
  goals: 'Metas cumplidas',
  personOfMonth: 'Persona del mes',
}

const monthLabel = new Intl.DateTimeFormat('es-DO', { month: 'long', year: 'numeric' })
const closingLabel = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium' })

function useFinished(snapshot: DemoSnapshot) {
  const [sessions, set] = useState<Session[] | null>()
  useEffect(() => {
    let current = true
    const { active, profile } = snapshot
    if (!active || active.profileId !== profile.id) {
      set(null)
      return
    }
    void trainingStore.finished(profile.id).then(result => {
      if (current) set(result)
    }).catch(() => { if (current) set(null) })
    return () => { current = false }
  }, [snapshot])
  return sessions
}

function Awards({ snapshot, personal }: { snapshot: DemoSnapshot; personal: boolean }) {
  const sessions = useFinished(snapshot)
  if (sessions === null || !snapshot.active) return <p role="alert">No pudimos consultar las medallas. Vuelve a abrir la vitrina.</p>
  if (!sessions) return <p role="status">Consultando medallas…</p>
  const rows = demoAwards(snapshot.active, snapshot.history ?? [], sessions, iso(new Date()))
  const visible = personal ? rows.filter(row => row.names.includes('Tú')) : rows
  return <>
    <p>Los resultados se calculan al terminar cada domingo. Para elegir a la persona del mes se compara el porcentaje del plan cumplido en meses completos.</p>
    {!visible.length ? <p>{personal ? 'Aún no tienes medallas de semanas o meses cerrados.' : 'Aún no hay resultados de semanas o meses cerrados.'}</p>
      : <ol aria-label="Medallas obtenidas">{visible.map(row => (
        <li key={row.date + row.category} className="row">
          <span><strong>{categories[row.category]}</strong><br />
            {(row.category === 'personOfMonth' ? monthLabel : closingLabel).format(local(row.date))}</span>
          <span>{row.names.join(' y ')}</span>
        </li>
      ))}</ol>}
    <small>Simulación con tu actividad guardada y dos familiares de ejemplo. Los empates comparten la medalla.</small>
  </>
}

export function MedalCase({ snapshot, personal = false }: { snapshot: DemoSnapshot; personal?: boolean }) {
  const [open, show] = useState(false)
  const title = personal ? 'Mis medallas' : 'Medallas del grupo'
  return <>
    <button className="row" onClick={() => show(true)}>{title}</button>
    {open && <Modal title={title} close={() => show(false)}>
      <Awards key={snapshot.profile.id} snapshot={snapshot} personal={personal} />
    </Modal>}
  </>
}

export function DemoFamily({ plan, snapshot }: { plan: Plan; snapshot: DemoSnapshot }) {
  const sessions = useFinished(snapshot)
  if (sessions === null) return <p role="alert">No pudimos consultar tus sesiones en este dispositivo.</p>
  if (!sessions) return <p role="status">Consultando tu semana…</p>
  const members = demoFamily(plan, sessions)
  const sunday = shift(plan.monday, 6)
  const closed = sunday < iso(new Date())
  const week = demoAwards(plan, snapshot.history ?? [], sessions, shift(sunday, 1))
  const winners = (category: MedalCategory) =>
    week.find(row => row.date === sunday && row.category === category)?.names ?? []
  return <>
    <div className="panel">
      <p className="eyebrow">Semana del {label(plan.monday)}</p>
      <h2>Mi familia</h2>
      <p>Tu actividad viene de este dispositivo. Luis y Carla son perfiles de ejemplo.</p>
      {members.map(member => (
        <MemberCard key={member.id} name={member.name} household="Casa"
          medal={closed && member.medals[0] ? categories[member.medals[0]] : undefined}
          weight={member.id === 'luis' ? {
            unit: 'lb', initial: { value: 164 }, current: { value: 161 },
            thisWeek: { delta: -1, direction: 'Bajó' }, sinceStart: { delta: -3, direction: 'Bajó' },
          } : undefined}
          activity={member.planned
            ? member.completed + ' de ' + member.planned + (member.planned === 1 ? ' sesión' : ' sesiones')
            : 'Sin sesiones previstas'}>
          {(member.id === 'luis' || member.id === 'carla') &&
            <FamilySupport key={plan.monday} plan={plan} target={member.id} name={member.name} />}
        </MemberCard>
      ))}
    </div>
    <div className="panel">
      <h2>Medallas de la semana</h2>
      <p>{closed ? 'Resultados al cierre del domingo.' : 'Así quedaría el cierre si la semana terminara ahora.'} Los empates comparten medalla.</p>
      {(Object.keys(categories) as MedalCategory[]).map(category => {
        const names = winners(category)
        if (category === 'personOfMonth') return null
        return <p key={category}>
          <strong>{categories[category]}</strong><br />
          {names.length ? names.join(' y ') : 'Pendiente'}
        </p>
      })}
      <small>Cuenta la actividad. El peso y las medidas quedan fuera de esta comparación.</small>
      <MedalCase snapshot={snapshot} />
    </div>
  </>
}
