import { useLayoutEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Square, Volume2 } from 'lucide-react'
import type { Action, Answers, Snapshot } from '../../contracts'
import { PlannerError, recommendMinutes } from '../../domain/questionnaire'
import { useNarration } from '../../training/narration'
import { readUnit, unitEvent } from '../../progress/journal'
import type { WeightUnit } from '../../progress'
import { Personalization, type WeightUnitControl } from './Personalization'
import {
  compatibleAnswers, draftAnswers, isComplete, isMultiple, optional, route,
  optionLabel, optionsFor, prompts, selectOption, steps, validationError,
} from './questions'

interface Props {
  accountUnit?: WeightUnit
  realAccount?: boolean
  lockAge?: boolean
  snapshot: Snapshot
  onAction: (action: Action) => Promise<void>
  busy: boolean
  onExit: () => void
}

export default function Questionnaire({ snapshot, accountUnit, ...props }: Props) {
  const { profile, answers, step, revision } = snapshot
  const [unit, setUnit] = useState<string>(() => accountUnit ?? readUnit(profile.id))
  useLayoutEffect(() => {
    if (accountUnit) {
      setUnit(accountUnit)
      return
    }
    const refresh = () => setUnit(readUnit(profile.id))
    refresh()
    window.addEventListener(unitEvent, refresh)
    return () => window.removeEventListener(unitEvent, refresh)
  }, [accountUnit, profile.id])
  const initial = compatibleAnswers(answers)
  const path = route(initial.age)
  const missing = path.findIndex(field => validationError(field, initial))
  const last = missing < 0 ? path.length - 1 : missing
  const current = Math.min(Math.max(0, path.indexOf(steps[step]!)), last)
  return (
    <QuestionForm key={`${profile.id}:${revision}:${current}`} {...props} initial={initial} current={current}
      unit={unit} setUnit={setUnit} />
  )
}

function QuestionForm({ initial, current, busy, onAction, onExit, realAccount, lockAge, unit, setUnit }:
  Omit<Props, 'snapshot'> & WeightUnitControl & {
  initial: Partial<Answers>
  current: number
}) {
  const [answers, setAnswers] = useState(initial)
  const [error, setError] = useState<{ field: keyof Answers; message: string }>()
  const [failed, setFailed] = useState<string>()
  const [pending, setPending] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const group = useRef<HTMLFieldSetElement>(null)
  const id = useId()
  const path = route(initial.age)
  const field = path[current]!
  const canSkip = optional(field)
  const question = realAccount && field === 'age' ? '¿Cuántos años tienes?' : prompts[field]
  const suggestion = field === 'minutes' ? recommendMinutes(answers) : field === 'diet' ? 'Variada' : undefined
  const value = answers[field] ?? suggestion
  const coach = answers.gender === 'Femenino' ? 'Sofía' : 'Leo'
  const welcome = `¡Hola! Soy ${coach}, tu coach.`
  const cards = field === 'equipment'
  const multiple = isMultiple(field)
  const options = optionsFor(field, answers)
  const labels = options.map(option => field === 'minutes' ? `${option} minutos` : optionLabel(field, option))
  const narration = useNarration([
    current === 2 && welcome,
    question,
    labels.length > 0 && (multiple || (canSkip && field !== 'nextGoal')
      ? 'Puedes marcar varias opciones.' : 'Elige una opción.'),
    labels.length > 0 && labels.join(', ') + '.',
    field === 'dislikedFoods' && 'Elige una categoría en pantalla y marca lo que no comes. Las alergias se registran por separado.',
    canSkip && 'Puedes responder después.',
  ].filter(Boolean).join(' '))
  const last = current === path.length - 1
  const disabled = busy || pending

  // Llevar el foco al enunciado antes de que el usuario pueda editar el primer campo.
  useLayoutEffect(() => { heading.current?.focus() }, [])

  function update(next: Partial<Answers>) {
    setAnswers(next)
    setError(undefined)
    setFailed(undefined)
  }

  function updateAge(age: number) {
    const next = { ...answers }
    if (Number.isNaN(age)) delete next.age
    else next.age = age
    update(next)
  }

  async function send(action: Action, exit = false) {
    if (disabled) return
    setPending(true)
    setFailed(undefined)
    try {
      await onAction(action)
      if (exit) onExit()
    } catch (cause) {
      setFailed(cause instanceof PlannerError ? cause.message : 'No se pudo guardar el cambio. Inténtalo de nuevo.')
    } finally {
      setPending(false)
    }
  }

  function showError(name: keyof Answers, message: string) {
    setError({ field: name, message })
    const input = group.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`)
    input?.focus()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    narration.stop()
    // La sugerencia se confirma al continuar. Volver atrás no fija una respuesta automática.
    const next = compatibleAnswers({ ...answers, [field]: value })
    const problem = validationError(field, next)
    if (problem) return showError(field, problem)
    advance(next)
  }

  function advance(next: Partial<Answers>) {
    narration.stop()
    if (!last) {
      saveDraft(next, current + 1, false)
    } else if (isComplete(next)) {
      void send({ type: 'generate', answers: next })
    }
  }

  function saveDraft(next: Partial<Answers>, position: number, exit: boolean) {
    const action: Extract<Action, { type: 'save' }> = {
      type: 'save', step: steps.indexOf(path[position]!), answers: next,
    }
    if ((field === 'weightKg' || field === 'heightCm') && initial[field] !== undefined && next[field] === undefined) {
      action.clearMeasurement = field
    }
    void send(action, exit)
  }

  function leave(exit: boolean) {
    if (disabled) return
    narration.stop()
    // Retroceder o salir también es posible sin completar la pregunta actual.
    const next = draftAnswers(initial, answers, field)
    const changed = (Object.keys(next) as (keyof Answers)[]).some(name => next[name] !== initial[name])
    if (exit && !changed) return onExit()
    saveDraft(changed ? next : initial, exit ? current : current - 1, exit)
  }

  const inputProps = {
    name: field,
    disabled,
    'aria-invalid': error?.field === field ? true : undefined,
    'aria-describedby': error?.field === field ? `${id}-error` : undefined,
  }

  return (
    <form className="questionnaire" aria-label="Cuestionario inicial" aria-busy={disabled}
      onSubmit={submit} noValidate autoComplete="off">
      <header className="questionnaire-header">
        <button type="button" disabled={disabled} onClick={() => leave(true)}>Salir</button>
        <span id={`${id}-step`}>Pregunta {current + 1} de {path.length}</span>
        <progress value={current + 1} max={path.length} aria-label="Progreso del cuestionario" />
      </header>
      {current >= 2 && (
        <p id={`${id}-coach`} className="questionnaire-coach">
          {current === 2 ? welcome : `Tu coach, ${coach}`}{canSkip && " · Opcional"}
        </p>
      )}
      <fieldset ref={group} className="questionnaire-field" disabled={disabled}>
        <legend>
          {(field === 'focusAreas' || field === 'homeObjects' || field === 'dislikedFoods') &&
            <img className="hg-coach" alt="" src={'/media/' + (coach === 'Leo' ? 'leo' : 'sofia') + '-hg.webp'} />}
          <h1 ref={heading} tabIndex={-1}
            aria-describedby={current >= 2 ? `${id}-step ${id}-coach` : `${id}-step`}>
            {question}
          </h1>
        </legend>
        <button type="button" className="row" onClick={narration.toggle}>
          {narration.reading ? <Square size={17} aria-hidden /> : <Volume2 size={17} aria-hidden />}
          {narration.reading ? 'Detener lectura' : 'Escuchar pregunta'}
        </button>
        {narration.error && (
          <p role="status">No se pudo leer la pregunta. Puedes seguir en pantalla o probar con una voz local en español.</p>
        )}
        {canSkip ? <Personalization field={field} answers={answers} update={update} unit={unit} setUnit={setUnit}
          invalid={error?.field} errorId={`${id}-error`} /> : field === 'age' ? (
          <label className="questionnaire-input">
            {lockAge ? 'Edad registrada en la cuenta' : realAccount ? 'Edad en años' : 'Edad ficticia en años'}
            <input {...inputProps} type="number" inputMode="numeric" min={15} max={110} step={1}
              readOnly={lockAge} required value={answers.age ?? ''} onChange={event => updateAge(event.currentTarget.valueAsNumber)} />
          </label>
        ) : field === 'time' ? (
          <label className="questionnaire-input">
            Hora de entrenamiento
            <input {...inputProps} type="time" step={60} required value={answers.time ?? ''}
              onChange={event => update({ ...answers, time: event.currentTarget.value })} />
          </label>
        ) : (
          <div className={cards ? "hg-cards" : "questionnaire-options"}>
            {multiple && <p>Selecciona una o más opciones.</p>}
            {field === 'minutes' && <p>Te sugiero {suggestion} minutos. Puedes elegir otra duración.</p>}
            {field === 'motivation' && <p>Elige la que más te ayuda. Puedes agregar otras después.</p>}
            {options.map(option => (
              <label key={option} className={cards ? "hg-card" : "questionnaire-option"}>
                <input {...inputProps} type={multiple ? 'checkbox' : 'radio'} value={option}
                  required={!multiple}
                  checked={Array.isArray(value) ? value.some(item => item === option) : value === option}
                  onChange={() => update(selectOption(answers, field, option))} />
                {cards && <img alt="" src={'/media/q-objetos-' + ({ 'Sin equipo': 9, Mancuernas: 6, Bandas: 7, Máquinas: 8 }[option] ?? 9) + '.webp'} />}
                <span>{optionLabel(field, option)}</span>
              </label>
            ))}
          </div>
        )}
        {error && <p id={`${id}-error`} role="alert">{error.message}</p>}
        {failed && <p role="alert">{failed}</p>}
      </fieldset>
      <footer className="questionnaire-actions">
        {current > 0 && <button type="button" disabled={disabled} onClick={() => leave(false)}>Atrás</button>}
        <button type="submit" disabled={disabled}>{last ? 'Ver mi plan' : 'Continuar'}</button>
        {canSkip && <button type="button" className="skip-question" disabled={disabled}
          onClick={() => advance(initial)}>Responder después</button>}
      </footer>
    </form>
  )
}
