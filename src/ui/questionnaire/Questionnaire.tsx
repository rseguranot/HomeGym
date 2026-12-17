import { useLayoutEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Square, Volume2 } from 'lucide-react'
import { weekdays, type Action, type Answers, type Snapshot } from '../../contracts'
import { PlannerError, recommendMinutes } from '../../domain/questionnaire'
import { useNarration } from '../../training/narration'
import { Personalization, type WeightUnitControl } from './Personalization'
import {
  compatibleAnswers, draftAnswers, isComplete, isMultiple, measurementError,
  optionsFor, prompts, selectOption, steps, validationError,
} from './questions'

interface Props {
  realAccount?: boolean
  lockAge?: boolean
  snapshot: Snapshot
  onAction: (action: Action) => Promise<void>
  busy: boolean
  onExit: () => void
}

export default function Questionnaire({ snapshot, ...props }: Props) {
  const { profile, answers, step, revision } = snapshot
  const [unit, setUnit] = useState('lb')
  const initial = compatibleAnswers(answers)
  const missing = steps.findIndex(field => validationError(field, initial))
  const last = missing < 0 ? steps.length - 1 : missing
  const current = Math.min(Math.max(0, step), last)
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
  const field = steps[current]!
  const question = realAccount && field === 'age' ? '¿Cuántos años tienes?' : prompts[field]
  const narration = useNarration(question)
  const suggestion = field === 'minutes' ? recommendMinutes(answers) : field === 'diet' ? 'Variada' : undefined
  const value = answers[field] ?? suggestion
  const coach = answers.gender === 'Femenino' ? 'Sofía' : 'Leo'
  const multiple = isMultiple(field)
  const last = current === steps.length - 1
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
    const details = input?.closest('details')
    if (details) details.open = true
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
    if (field === 'level') {
      for (const name of ['weightKg', 'heightCm'] as const) {
        const problem = measurementError(name, next[name])
        if (problem) return showError(name, problem)
      }
    }
    if (!last) {
      void send({ type: 'save', step: current + 1, answers: next })
    } else if (isComplete(next)) {
      void send({ type: 'generate', answers: next })
    }
  }

  function leave(exit: boolean) {
    if (disabled) return
    narration.stop()
    // Retroceder o salir también es posible sin completar la pregunta actual.
    const next = draftAnswers(initial, answers, field)
    const changed = (Object.keys(next) as (keyof Answers)[]).some(name => next[name] !== initial[name])
    if (exit && !changed) return onExit()
    void send({
      type: 'save',
      step: exit ? current : current - 1,
      answers: changed ? next : initial,
    }, exit)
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
        <span id={`${id}-step`}>Pregunta {current + 1} de {steps.length}</span>
        <progress value={current + 1} max={steps.length} aria-label="Progreso del cuestionario" />
      </header>
      {current >= 2 && (
        <p id={`${id}-coach`} className="questionnaire-coach">
          {current === 2 ? `¡Hola! Soy ${coach}, tu coach.` : `Tu coach, ${coach}`}
        </p>
      )}
      <fieldset ref={group} className="questionnaire-field" disabled={disabled}>
        <legend>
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
        {field === 'age' ? (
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
          <div className="questionnaire-options">
            {multiple && <p>Selecciona una o más opciones.</p>}
            {field === 'minutes' && <p>Te sugiero {suggestion} minutos. Puedes elegir otra duración.</p>}
            {field === 'motivation' && <p>Elige la que más te ayuda. Puedes agregar otras después.</p>}
            {optionsFor(field, answers).map(option => (
              <label key={option} className="questionnaire-option">
                <input {...inputProps} type={multiple ? 'checkbox' : 'radio'} value={option}
                  required={!multiple}
                  checked={Array.isArray(value) ? value.some(item => item === option) : value === option}
                  onChange={() => update(selectOption(answers, field, option))} />
                <span>{field === 'days' ? weekdays[Number(option)] : field === 'minutes' ? `${option} min` : option}</span>
              </label>
            ))}
          </div>
        )}
        <Personalization field={field} answers={answers} update={update} unit={unit} setUnit={setUnit}
          invalid={error?.field} errorId={`${id}-error`} />
        {error && <p id={`${id}-error`} role="alert">{error.message}</p>}
        {failed && <p role="alert">{failed}</p>}
      </fieldset>
      <footer className="questionnaire-actions">
        {current > 0 && <button type="button" disabled={disabled} onClick={() => leave(false)}>Atrás</button>}
        <button type="submit" disabled={disabled}>{last ? 'Ver mi plan' : 'Continuar'}</button>
      </footer>
    </form>
  )
}
