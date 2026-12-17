import { useNarration } from '../training/narration'
import { useEffect, useState } from 'react'
import { weekdays, type Plan } from '../contracts'
import { journalMetrics, localIntent } from '../coach/local-intent'
import { coachSummary } from '../progress/coach-summary'
import { readJournal, readUnit, unitEvent } from '../progress/journal'
import { foodLine, trainingLine, useTrainingWeek } from './weekSummary'
import { iso, label } from './Shared'
import { mealRows, type useMeals } from './FoodScreen'

type Props = { plan: Plan; date: string; meals: ReturnType<typeof useMeals>; age?: number }

export function LocalCoach({ plan, date, meals, age = 0 }: Props) {
  const [question, ask] = useState('')
  const [query, submit] = useState({ text: '' })
  const submitted = query.text
  const intent = localIntent(submitted)
  const adult = Number.isInteger(age) && age >= 18 && age <= 110
  const [result, setResult] = useState<{ query: typeof query; profileId: string; reply: string }>()
  const { summary, error } = useTrainingWeek(plan)

  useEffect(() => {
    if (!adult || intent !== 'journal') return
    const profileId = plan.profileId
    let revision = 0
    async function refresh() {
      const current = ++revision
      setResult(undefined)
      try {
        const { records } = await readJournal(profileId)
        if (revision !== current) return
        const metrics = journalMetrics(query.text)
        const unit = readUnit(profileId)
        const today = iso(new Date())
        const reply = metrics.length
          ? metrics.map(metric => coachSummary(records, age, unit, today, metric)).join(' ')
          : coachSummary(records, age, unit, today, 'all')
        setResult({ query, profileId, reply })
      } catch {
        if (revision === current) setResult({ query, profileId, reply: 'No pude leer tu bitácora. Intenta consultar de nuevo.' })
      }
    }
    void refresh()
    const events = ['homegym:journal', unitEvent, 'focus', 'storage']
    events.forEach(name => window.addEventListener(name, refresh))
    return () => {
      revision++
      events.forEach(name => window.removeEventListener(name, refresh))
    }
  }, [query, adult, age, plan.profileId, intent])

  function answer() {
    if (!submitted) return ''
    if (intent === 'journal') {
      if (!adult) return 'Puedes consultar tu actividad y tu constancia en Progreso. No comparo medidas en este perfil.'
      return result?.query === query && result.profileId === plan.profileId ? result.reply : 'Consultando tu bitácora…'
    }
    if (intent === 'pain') return 'Detente si sientes dolor. Durante la rutina, usa «Tengo una molestia» para pausarla. Si te preocupa o persiste, consulta con un profesional de salud.'
    if (intent === 'help') return 'Puedes preguntarme «¿Cómo voy esta semana?», «¿Qué me toca hoy?» o «¿Qué hay de cena?».' +
      (adult ? ' También puedes consultar «¿Cómo van mis medidas?».' : '')
    if (intent === 'progress') {
      if (!summary) return error ?? 'Consultando tu semana…'
      const seconds = Math.floor(summary.activeMs / 1000)
      const time = Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s'
      const pending = summary.remaining === 1 ? '1 sesión pendiente' : summary.remaining + ' sesiones pendientes'
      return [trainingLine(summary), pending,
        time + ' con descansos y ' + summary.reps + ' repeticiones',
        foodLine(plan, meals.food, meals.error), summary.feedback].join('. ')
    }
    const plain = submitted.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    const weekday = weekdays.findIndex(name => plain.includes(
      name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()))
    const today = new Date()
    let target = date
    if (weekday >= 0) target = plan.days[weekday].date
    else if (/\bhoy\b/.test(plain)) target = iso(today)
    else if (/\bmanana\b/.test(plain) && !plain.includes('la manana')) {
      today.setDate(today.getDate() + 1)
      target = iso(today)
    }
    const day = plan.days.find(d => d.date === target)
    const when = label(target)
    if (intent === 'food') {
      if (!meals.food) return meals.error ? 'No pude leer tu menú.' : 'Consultando el menú…'
      const rows = mealRows(meals.food, target)
      if (!rows?.length) return 'No hay menú para el ' + when + '.'
      const slot = submitted.match(/desayun|almuer|cena|merienda/i)?.[0].toLowerCase()
      const selected = slot ? rows.filter(m => m.slot.toLowerCase().includes(slot)) : rows
      return (meals.food.status === 'review' ? 'Porciones por confirmar. ' : '') + 'Menú del ' + when + '. ' + selected.map(m =>
        m.slot + ' · ' + m.title + (m.serving ? ' · ' + m.serving : '') + (m.done ? ' (registrada)' : '')
      ).join('. ')
    }
    if (intent === 'rest') {
      const free = plan.days.filter(d => !d.workout).map(d => label(d.date))
      return (free.length ? 'Días libres de esta semana · ' + free.join(', ') + '.' : 'Tu plan tiene actividad todos los días.') +
        ' Para cambiarlo, elige la fecha en Inicio y toca Programar descanso o Editar descanso.'
    }
    if (!day) return 'El ' + when + ' queda fuera de tu semana activa. Vuelve a tu plan desde Inicio.'
    if (!day.workout) return 'El ' + when + ' es día de descanso. Tu menú se mantiene.'
    const w = day.workout
    return 'El ' + when + ' tienes ' + w.title + ' a las ' + w.time + ' (' + w.minutes + ' min). ' +
      'Empiezas con ' + w.exercises[0].toLowerCase() + '. Puedes ajustar la duración en Entrenamiento.'
  }

  const reply = answer()
  const speech = useNarration(reply)
  return <>
    <p className="eyebrow">Demo local · Sin IA</p>
    <form onSubmit={event => {
      event.preventDefault()
      if (question.trim()) submit({ text: question.trim() })
    }}>
      <label>Pregunta sobre tu plan
        <input value={question} onChange={e => ask(e.target.value)} required maxLength={320}
          placeholder="¿Cómo voy esta semana?" />
      </label>
      <button className="large primary" disabled={!question.trim()}>Consultar</button>
    </form>
    <p role="status">{reply}</p>
    {reply && !reply.startsWith('Consultando') && <button type="button" className="row" onClick={speech.toggle}>
      {speech.reading ? 'Detener lectura' : 'Escuchar respuesta'}
    </button>}
    {speech.error && <p role="alert">No se pudo leer la respuesta. Comprueba la voz local en español.</p>}
  </>
}
