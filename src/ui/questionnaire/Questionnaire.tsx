import { useLayoutEffect, useId, useRef, useState, type FormEvent } from 'react'
import { weekdays, type Action, type Answers, type Snapshot } from '../../contracts'
import {
  compatibleAnswers, isComplete, isMultiple, optionsFor, prompts, selectOption, steps, validationError,
} from './questions'

interface Props {
  realAccount?: boolean
  snapshot: Snapshot
  onAction: (action: Action) => Promise<void>
  busy: boolean
  onExit: () => void
}

export default function Questionnaire({ snapshot, ...props }: Props) {
  const { profile, answers, step, revision } = snapshot
  const initial = compatibleAnswers(answers)
  const missing = steps.findIndex(field => validationError(field, initial))
  const last = missing < 0 ? steps.length - 1 : missing
  const current = Math.min(Math.max(0, step), last)
  return (
    <QuestionForm key={`${profile.id}:${revision}:${current}`} {...props} initial={initial} current={current} />
  )
}

function QuestionForm({ initial, current, busy, onAction, onExit, realAccount }: Omit<Props, 'snapshot'> & {
  initial: Partial<Answers>
  current: number
}) {
  const [answers, setAnswers] = useState(initial)
  const [error, setError] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const group = useRef<HTMLFieldSetElement>(null)
  const id = useId()
  const field = steps[current]!
  const value = answers[field]
  const coach = answers.gender === 'Femenino' ? 'Sofía' : 'Leo'
  const multiple = isMultiple(field)
  const last = current === steps.length - 1
  const disabled = busy || pending

  // Llevar el foco al enunciado antes de que el usuario pueda editar el primer campo.
  useLayoutEffect(() => { heading.current?.focus() }, [])

  function update(next: Partial<Answers>) {
    setAnswers(next)
    setError(undefined)
    setFailed(false)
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
    setFailed(false)
    try {
      await onAction(action)
      if (exit) onExit()
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    const problem = validationError(field, answers)
    if (problem) {
      setError(problem)
      group.current?.querySelector('input')?.focus()
      return
    }
    const next = compatibleAnswers(answers)
    if (!last) {
      void send({ type: 'save', step: current + 1, answers: next })
    } else if (isComplete(next)) {
      void send({ type: 'generate', answers: next })
    }
  }

  function leave(exit: boolean) {
    if (disabled) return
    // Retroceder o salir también es posible sin completar la pregunta actual.
    const changed = answers[field] !== initial[field] && !validationError(field, answers)
    if (exit && !changed) return onExit()
    void send({
      type: 'save',
      step: exit ? current : current - 1,
      answers: changed ? compatibleAnswers(answers) : initial,
    }, exit)
  }

  const inputProps = {
    name: field,
    disabled,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${id}-error` : undefined,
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
      <fieldset ref={group} className="questionnaire-field">
        <legend>
          <h1 ref={heading} tabIndex={-1}
            aria-describedby={current >= 2 ? `${id}-step ${id}-coach` : `${id}-step`}>
            {realAccount && field === 'age' ? '¿Cuántos años tienes?' : prompts[field]}
          </h1>
        </legend>
        {field === 'age' ? (
          <label className="questionnaire-input">
            {realAccount ? 'Edad en años' : 'Edad ficticia en años'}
            <input {...inputProps} type="number" inputMode="numeric" min={15} max={110} step={1}
              required value={answers.age ?? ''} onChange={event => updateAge(event.currentTarget.valueAsNumber)} />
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
        {error && <p id={`${id}-error`} role="alert">{error}</p>}
        {failed && <p role="alert">No se pudo guardar el cambio. Inténtalo de nuevo.</p>}
      </fieldset>
      <footer className="questionnaire-actions">
        {current > 0 && <button type="button" disabled={disabled} onClick={() => leave(false)}>Atrás</button>}
        <button type="submit" disabled={disabled}>{last ? 'Ver mi plan' : 'Continuar'}</button>
      </footer>
    </form>
  )
}
