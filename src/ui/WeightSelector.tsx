import type { WeightUnit } from '../progress'

type Props = { unit: WeightUnit; disabled?: boolean; change: (unit: WeightUnit) => void }

export function WeightSelector({ unit, disabled, change }: Props) {
  return <label className="questionnaire-input">
    Unidad de peso
    <select value={unit} disabled={disabled} onChange={event => {
      const value = event.currentTarget.value
      if ((value === 'kg' || value === 'lb') && value !== unit) change(value)
    }}>
      <option value="lb">Libras (lb)</option>
      <option value="kg">Kilogramos (kg)</option>
    </select>
  </label>
}
