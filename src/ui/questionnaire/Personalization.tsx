import { choices, type Answers } from '../../contracts'
import { FoodChoices } from './FoodChoices'
import { toggleExtra, type Field } from './questions'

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

function Measurements({ field, answers, update, invalid, errorId, unit, setUnit }: Props) {
  const factor = unit === 'lb' ? kgPerLb : 1
  const weight = answers.weightKg

  function change(field: 'weightKg' | 'heightCm', input: HTMLInputElement, factor = 1) {
    const value = input.value === '' && !input.validity.badInput ? undefined : input.valueAsNumber * factor
    update({ ...answers, [field]: value })
  }

  return (
    <>
      {field === 'weightKg' ? <>
      <div className="hg-tabs" role="group" aria-label="Unidad de peso">
        {['lb','kg'].map(u => <button key={u} type="button" aria-pressed={unit === u}
          onClick={() => setUnit(u)}>{u === 'lb' ? 'Libras (lb)' : 'Kilogramos (kg)'}</button>)}
      </div>
      <label className="questionnaire-input">
        Peso ({unit})
        <input key={unit} type="number" name="weightKg" inputMode="decimal" step="any"
          defaultValue={weight === undefined ? '' : Number((weight / factor).toFixed(2))}
          aria-invalid={invalid === 'weightKg'}
          aria-describedby={invalid === 'weightKg' ? errorId : undefined}
          onChange={event => change('weightKg', event.currentTarget, factor)} />
      </label></> : <label className="questionnaire-input">
        Estatura (cm)
        <input type="number" name="heightCm" inputMode="decimal" step="any"
          defaultValue={answers.heightCm ?? ''}
          aria-invalid={invalid === 'heightCm'}
          aria-describedby={invalid === 'heightCm' ? errorId : undefined}
          onChange={event => change('heightCm', event.currentTarget)} />
      </label>}
    </>
  )
}

export function Personalization(props: Props) {
  const { field, answers, update } = props

  if (field === 'weightKg' || field === 'heightCm') return <Measurements {...props} />
  if (field === 'dislikedFoods') return <>
    <p>Marca lo que no comes. Las alergias se registran por separado.</p>
    <FoodChoices answers={answers} update={update} />
  </>
  if (field === 'nextGoal') return <div className="questionnaire-options">
    {choices.nextGoal.filter(goal => goal !== 'Definición muscular' || (answers.age ?? 0) >= 18)
      .map(goal => <label key={goal} className="questionnaire-option">
        <input name="nextGoal" type="radio" checked={goal === answers.nextGoal}
          onChange={() => update({ ...answers, nextGoal: goal })} />
        <span>{goal}</span>
      </label>)}
  </div>
  if (field !== 'focusAreas' && field !== 'homeObjects' && field !== 'abilities' && field !== 'extraMotivation') return null
  const selected = answers[field] ?? []
  const options = field === 'extraMotivation' ? choices.motivation.filter(m => m !== answers.motivation) : choices[field]
  const sheet = field === 'focusAreas' ? 'zonas' : field === 'homeObjects' ? 'objetos' : undefined
  return <>
    <p>Puedes marcar varias opciones.</p>
    <div className={sheet ? 'hg-cards' : 'questionnaire-options'}>
      {options.map((option, i) => {
        const index = i + (sheet === 'zonas' && answers.gender === 'Femenino' ? 8 : 0)
        return <label key={option} className={sheet ? 'hg-card' : 'questionnaire-option'}>
          <input type="checkbox" name={field} value={option} checked={selected.includes(option)}
            onChange={() => update(toggleExtra(answers, field, option))} />
          {sheet && <img alt="" src={'/media/q-' + sheet + '-' + index + '.webp'} />}
          <span>{field === 'extraMotivation' ? additionalStyles[option] : option}</span>
        </label>
      })}
    </div>
  </>
}
