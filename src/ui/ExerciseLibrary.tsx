import { useState } from 'react'
import { ChevronRight, Square, Volume2 } from 'lucide-react'
import { choices, type Answers } from '../contracts'
import { libraryExercises, libraryLevels } from '../training/library'
import { useNarration } from '../training/narration'
import { Modal } from './Shared'

type Props = { answers: Partial<Answers> }

export function ExerciseLibrary({ answers }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="large secondary" onClick={() => setOpen(true)}>
        Biblioteca de ejercicios
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      {open && (
        <Modal title="Biblioteca de ejercicios" close={() => setOpen(false)}>
          <Catalog answers={answers} />
        </Modal>
      )}
    </>
  )
}

function Catalog({ answers }: Props) {
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('')
  const [limitations, setLimitations] = useState<string[]>([])
  const levels = libraryLevels(answers)
  const results = libraryExercises(answers, { query, level, limitations })
  return (
    <>
      <p>Consulta la técnica sin empezar un entrenamiento. Los filtros no cambian tu plan.</p>
      <label>
        Buscar por ejercicio o músculo
        <input type="search" value={query} onChange={event => setQuery(event.currentTarget.value)} />
      </label>
      <label>
        Nivel máximo
        <select value={levels.find(item => item === level) ?? levels.at(-1)}
          disabled={levels.length === 1} onChange={event => setLevel(event.currentTarget.value)}>
          {levels.map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Restricciones</legend>
        {choices.limitations.filter(item => item !== 'Sin restricciones').map(item => {
          const fixed = answers.limitations?.includes(item) ?? false
          return (
            <label className="row" key={item}>
              {item}
              <input type="checkbox" disabled={fixed} checked={fixed || limitations.includes(item)}
                onChange={event => setLimitations(event.currentTarget.checked
                  ? [...limitations, item] : limitations.filter(value => value !== item))} />
            </label>
          )
        })}
      </fieldset>
      <p role="status">{results.length === 0 ? 'No encontramos ejercicios con esos filtros.'
        : results.length === 1 ? '1 ejercicio' : results.length + ' ejercicios'}</p>
      {results.map(exercise => <ExerciseGuide key={exercise.name} exercise={exercise} />)}
    </>
  )
}

function ExerciseGuide({ exercise }: { exercise: ReturnType<typeof libraryExercises>[number] }) {
  const { name, group, equipment, level, timed, cue } = exercise
  const { reading, error, toggle, stop } = useNarration(cue)
  return (
    <details onToggle={event => { if (!event.currentTarget.open) stop() }}>
      <summary className="row">{name}</summary>
      <p>{level}{timed && ' · Por tiempo'}</p>
      <p><strong>Músculos</strong> · {group}</p>
      <p><strong>Equipo</strong> · {equipment}</p>
      <p><strong>Técnica</strong> · {cue}</p>
      <button type="button" className="row" onClick={toggle}>
        {reading ? <Square size={17} aria-hidden="true" /> : <Volume2 size={17} aria-hidden="true" />}
        {reading ? 'Detener lectura' : 'Escuchar técnica'}
      </button>
      {error && <p role="status">No se pudo leer la técnica. Verifica que tengas una voz local en español disponible.</p>}
    </details>
  )
}
