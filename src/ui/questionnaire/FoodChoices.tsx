import { useState } from 'react'
import type { Answers } from '../../contracts'
import { foodGroups } from '../../domain/menu'
import { FoodImage } from './FoodImage'
import { toggleExtra } from './questions'

interface Props {
  answers: Partial<Answers>
  update: (answers: Partial<Answers>) => void
}

const groups = foodGroups()
const categories = Object.keys(groups)

export function FoodChoices({ answers, update }: Props) {
  const [category, setCategory] = useState(categories[0])
  const selected = answers.dislikedFoods ?? []

  return (
    <>
      <div className="hg-tabs" role="group" aria-label="Categorías de alimentos">
        {categories.map(name => (
          <button key={name} type="button" aria-pressed={category === name} onClick={() => setCategory(name)}>
            {name}
          </button>
        ))}
      </div>
      <div className="hg-cards" role="group" aria-label={category}>
        {groups[category].map(option => (
          <label key={option} className="hg-card">
            <input type="checkbox" name="dislikedFoods" value={option} aria-label={`Evitar ${option}`}
              checked={selected.includes(option)}
              onChange={() => update(toggleExtra(answers, 'dislikedFoods', option))} />
            <FoodImage food={option} />
            <span>{option}</span>
          </label>
        ))}
      </div>
    </>
  )
}
