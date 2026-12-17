import { choices, type Answers } from '../../contracts'
import { foodGroups } from '../../domain/menu'
import { toggleExtra, type ExtraList, type Field } from './questions'

export interface WeightUnitControl {
  unit: string
  setUnit: (unit: string) => void
}

interface Props extends WeightUnitControl {
  field: Field
  answers: Partial<Answers>
  update: (answers: Partial<Answers>) => void
  invalid?: keyof Answers
  errorId: string
}

const kgPerLb = 0.45359237
const additionalStyles: Record<string, string> = {
  'Rétame': 'Que me retes',
  'Dame ánimo': 'Que me des ánimo',
  'Explícame por qué': 'Que me expliques por qué',
}

function Measurements({ answers, update, invalid, errorId, unit, setUnit }: Props) {
  const factor = unit === 'lb' ? kgPerLb : 1
  const weight = answers.weightKg

  function change(field: 'weightKg' | 'heightCm', value: number) {
    update({ ...answers, [field]: Number.isNaN(value) ? undefined : value })
  }

  return (
    <details>
      <summary>Peso y estatura (opcional)</summary>
      <label className="questionnaire-input">
        Unidad de peso
        <select value={unit} onChange={event => setUnit(event.currentTarget.value)}>
          <option value="lb">Libras (lb)</option>
          <option value="kg">Kilogramos (kg)</option>
        </select>
      </label>
      <label className="questionnaire-input">
        Peso ({unit})
        <input key={unit} type="number" name="weightKg" inputMode="decimal" step="any"
          defaultValue={weight === undefined ? '' : Number((weight / factor).toFixed(2))}
          aria-invalid={invalid === 'weightKg'}
          aria-describedby={invalid === 'weightKg' ? errorId : undefined}
          onChange={event => change('weightKg', event.currentTarget.valueAsNumber * factor)} />
      </label>
      <label className="questionnaire-input">
        Estatura (cm)
        <input type="number" name="heightCm" inputMode="decimal" step="any"
          defaultValue={answers.heightCm ?? ''}
          aria-invalid={invalid === 'heightCm'}
          aria-describedby={invalid === 'heightCm' ? errorId : undefined}
          onChange={event => change('heightCm', event.currentTarget.valueAsNumber)} />
      </label>
    </details>
  )
}

export function Personalization(props: Props) {
  const { field, answers, update } = props

  function checklist(name: ExtraList, title: string, options: readonly string[]) {
    const selected = answers[name] ?? []
    const count = options.filter(option => selected.includes(option)).length
    return (
      <details key={title}>
        <summary>{title}{count > 0 && ` · ${count}`}</summary>
        <div className="questionnaire-options" role="group" aria-label={title}>
          {options.map(option => (
            <label key={option} className="questionnaire-option">
              <input type="checkbox" name={name} value={option} checked={selected.includes(option)}
                onChange={() => update(toggleExtra(answers, name, option))} />
              <span>
                {name === 'dislikedFoods' && 'Evitar '}
                {name === 'extraMotivation' ? additionalStyles[option] : option}
              </span>
            </label>
          ))}
        </div>
      </details>
    )
  }

  switch (field) {
    case 'goal':
      return (
        <>
          {checklist('focusAreas', 'Zonas que quieres trabajar (opcional)', choices.focusAreas)}
          {checklist('abilities', 'Capacidades que quieres mejorar (opcional)', choices.abilities)}
          <details>
            <summary>Tu próxima meta (opcional)</summary>
            <label className="questionnaire-input">
              Siguiente meta
              <select name="nextGoal" value={answers.nextGoal ?? ''} onChange={event => {
                update({ ...answers, nextGoal: event.currentTarget.value || undefined })
              }}>
                <option value="">Sin definir</option>
                {choices.nextGoal.map(goal => goal === 'Definición muscular' && (answers.age ?? 0) < 18
                  ? null : <option key={goal}>{goal}</option>)}
              </select>
            </label>
          </details>
        </>
      )
    case 'level':
      return (answers.age ?? 0) >= 18 ? <Measurements {...props} /> : null
    case 'equipment':
      return checklist('homeObjects', 'Objetos que tienes en casa (opcional)', choices.homeObjects)
    case 'allergies':
      return (
        <details>
          <summary>
            Alimentos que prefieres evitar (opcional)
            {!!answers.dislikedFoods?.length && ` · ${answers.dislikedFoods.length}`}
          </summary>
          <p>Elige por categoría los ingredientes que no comes. Marca tus alergias arriba.</p>
          {Object.entries(foodGroups()).map(([category, foods]) => checklist('dislikedFoods', category, foods))}
        </details>
      )
    case 'motivation':
      return answers.motivation
        ? checklist('extraMotivation', 'Otras formas de motivarte (opcional)',
          choices.motivation.filter(option => option !== answers.motivation))
        : null
    default:
      return null
  }
}
