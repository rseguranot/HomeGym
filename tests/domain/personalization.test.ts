import { describe, expect, it } from 'vitest'
import { choices, type Answers } from '../../src/contracts'
import { foodGroups } from '../../src/domain/menu'
import { generatePlan } from '../../src/domain/plan'
import { PlannerError, recommendMinutes, saveAnswers, validateAnswers } from '../../src/domain/questionnaire'
import { planSession } from '../../src/training/plan'
import { example } from './example'

const week = (changes: Partial<Answers> = {}) =>
  generatePlan('perfil-ficticio', { ...example, ...changes }, 2, new Date(2026, 11, 14, 12))

const first = (changes: Partial<Answers>) => week(changes).days[0].workout!

describe('Respuestas opcionales', () => {
  it('conserva el perfil anterior y acepta listas vacías al quitar selecciones', () => {
    const empty = { focusAreas: [], abilities: [], homeObjects: [], extraMotivation: [], dislikedFoods: [] }
    expect(week(empty)).toEqual(week())
    expect(saveAnswers({ focusAreas: ['Pecho'] }, empty, 3)).toEqual(empty)
    expect(first({}).exercises).toEqual([
      'Movilidad de hombros', 'Media sentadilla', 'Flexión en la pared', 'Elevación de talones',
      'Pasos laterales', 'Bisagra de cadera', 'Vuelta a la calma',
    ])
  })

  it.each([
    { focusAreas: ['Cintura', 'Cintura'] }, { focusAreas: ['Otra zona'] },
    { abilities: ['Cargar objetos', 'Cargar objetos'] }, { abilities: ['Otra capacidad'] },
    { nextGoal: 'Otra meta' }, { nextGoal: '' },
    { homeObjects: ['Silla estable', 'Silla estable'] }, { homeObjects: ['Una caja'] },
    { extraMotivation: ['Dame ánimo'] }, { extraMotivation: ['Rétame', 'Rétame'] },
    { extraMotivation: ['Otro estilo'] }, { dislikedFoods: ['yuca', 'yuca'] },
    { dislikedFoods: [''] }, { dislikedFoods: [' yuca'] }, { dislikedFoods: ['arroz\ncon leche'] },
  ])('rechaza opciones repetidas o inválidas en guardado parcial y generación %j', changes => {
    expect(() => saveAnswers(example, changes, 1)).toThrow(PlannerError)
    expect(() => week(changes)).toThrow(PlannerError)
  })

  it('rechaza listas mal formadas y propiedades ajenas al contrato', () => {
    for (const field of ['focusAreas', 'abilities', 'homeObjects', 'extraMotivation', 'dislikedFoods']) {
      for (const value of [null, 'texto', [false], Array(1)]) {
        expect(() => saveAnswers({}, { [field]: value }, 0)).toThrow(PlannerError)
      }
    }
    expect(() => validateAnswers({ ...example, campoDesconocido: true } as Answers)).toThrow(PlannerError)
  })

  it('usa los nombres canónicos de los ingredientes y descarta otros textos al generar', () => {
    const names = Object.values(foodGroups()).flat()
    const ingredient = week().days[0].meals[0].ingredients![0]
    expect(names).toContain(ingredient)
    const updated = week({ dislikedFoods: [ingredient] })
    expect(updated.days.flatMap(day => day.meals.flatMap(meal => meal.ingredients))).not.toContain(ingredient)
    expect(() => week({ dislikedFoods: ['fuera del catálogo'] })).toThrow(PlannerError)
  })

  it('al cambiar la motivación principal conserva las otras sin duplicar la nueva', () => {
    const initial = { ...example, extraMotivation: ['Rétame', 'Explícame por qué'] }
    expect(saveAnswers(initial, { motivation: 'Rétame' }, 12)).toMatchObject({
      motivation: 'Rétame', extraMotivation: ['Explícame por qué'],
    })
    expect(initial.extraMotivation).toEqual(['Rétame', 'Explícame por qué'])
  })
})

describe('Privacidad, edad y minutos editables', () => {
  it('no usa los datos físicos para decidir la intensidad ni los incluye en el plan', () => {
    for (const measurements of [
      { weightKg: 20 }, { weightKg: 500 }, { heightCm: 80 }, { heightCm: 250 },
      { weightKg: 72.75, heightCm: 172.5 },
    ]) {
      expect(week(measurements)).toEqual(week())
      expect(recommendMinutes({ ...example, ...measurements })).toBe(recommendMinutes(example))
    }
    for (const value of [NaN, Infinity, -1, 0, '72', null]) {
      for (const name of ['weightKg', 'heightCm']) {
        expect(() => saveAnswers(example, { [name]: value }, 1)).toThrow(PlannerError)
      }
    }
    for (const measurements of [{ weightKg: 19.9 }, { weightKg: 501 }, { heightCm: 79 }, { heightCm: 251 }]) {
      expect(() => week(measurements)).toThrow(PlannerError)
    }
  })

  it('protege a menores incluso al cambiar la edad de un borrador adulto', () => {
    const adult = { age: 18, goal: 'Bajar de peso', nextGoal: 'Definición muscular',
      weightKg: 74, heightCm: 169, focusAreas: ['Espalda'] }
    expect(saveAnswers(adult, { age: 17 }, 1)).toEqual({ age: 17, focusAreas: ['Espalda'] })
    expect(adult.heightCm).toBe(169)
    for (const values of [{ weightKg: 60 }, { heightCm: 158 }, { nextGoal: 'Definición muscular' }]) {
      expect(() => saveAnswers({}, values, 0)).toThrow(PlannerError)
      expect(() => saveAnswers(adult, { ...values, age: 15 }, 1)).toThrow(PlannerError)
      expect(() => week({ ...values, age: 17 })).toThrow(PlannerError)
    }
    const teen = week({ age: 16, focusAreas: ['Abdomen'], nextGoal: 'Mejorar resistencia' })
    expect(teen.reason).toContain('constancia')
    expect(teen.reason).not.toMatch(/adelgaz|peso|IMC|definición/i)
  })

  it('sugiere una duración válida por nivel y días sin sustituir los minutos elegidos', () => {
    expect(recommendMinutes({})).toBe(20)
    const suggestions = choices.level.map(level => [1, 3, 5, 7].map(count =>
      recommendMinutes({ level, days: Array.from({ length: count }, (_, i) => i) })))
    expect(suggestions).toEqual([[20, 15, 10, 10], [30, 20, 15, 15], [45, 30, 20, 20]])
    expect(first({ minutes: 60 }).minutes).toBe(60)
  })
})

describe('Personalización del circuito con el catálogo de entrenamiento', () => {
  it.each([
    ['Abdomen', 'Elevación alterna de rodillas'], ['Cintura', 'Pasos laterales'],
    ['Pecho', 'Flexión en la pared'], ['Brazos', 'Curl de bíceps de pie con mancuernas'],
    ['Piernas', 'Prensa de piernas en máquina'], ['Espalda', 'Remo con banda elástica'],
    ['Glúteos', 'Puente de glúteos en el piso'],
  ])('prioriza %s en el trabajo real de una sesión corta', (area, name) => {
    const profile = { ...example, location: 'Gimnasio', equipment: ['Máquinas', 'Mancuernas', 'Bandas'],
      minutes: 10, focusAreas: [area] }
    const workout = first(profile)
    expect(workout.exercises[1]).toBe(name)
    expect(planSession(workout, profile).blocks[1]).toMatchObject({ kind: 'work', exercise: name })
  })

  it.each([
    ['Mejorar resistencia', 'Pasos laterales'], ['Cargar objetos', 'Bisagra de cadera'],
    ['Mejorar movilidad', 'Elevación alterna de rodillas'],
  ])('adapta el circuito para %s sin atribuir equipo a los objetos del hogar', (ability, name) => {
    const settings = { abilities: [ability], homeObjects: [...choices.homeObjects], minutes: 10 }
    const workout = first(settings)
    expect(workout.exercises[1]).toBe(name)
    expect(workout.exercises).not.toEqual(first({ minutes: 10 }).exercises)
    expect(workout.exercises).toEqual(first({ ...settings, homeObjects: [] }).exercises)
    expect(workout.exercises.join(' ')).not.toMatch(/mochila|botella|silla|pelota|toalla|mancuerna|máquina|banda/i)
  })

  it('combina dos zonas y equipo en diez minutos y ofrece variantes si falta equipo o se evita el piso', () => {
    const short = first({ minutes: 10, focusAreas: ['Pecho', 'Piernas'], equipment: ['Mancuernas'] })
    expect(short.exercises.slice(1, -1)).toEqual(['Flexión en la pared', 'Media sentadilla', 'Remo con mancuernas'])
    const glutes = { focusAreas: ['Glúteos'], limitations: ['Sin ejercicios de piso'] }
    expect(first(glutes).exercises[1]).toBe('Bisagra de cadera')
    expect(first({ ...glutes, equipment: ['Bandas'] }).exercises[1]).toBe('Pasos laterales con banda elástica')
    expect(first({ focusAreas: ['Espalda'] }).exercises[1]).toBe('Bisagra de cadera')
  })

  it('alterna prioridades y todos los movimientos son compatibles sin sustituciones del reproductor', () => {
    for (const minutes of [10, 20, 60]) {
      for (const equipment of [['Sin equipo'], ['Bandas'], ['Mancuernas', 'Máquinas']]) {
        const profile = { ...example, minutes, days: [0, 1, 2, 3, 4, 5, 6], level: 'Avanzado',
          location: 'Gimnasio', equipment, limitations: ['Sin saltos', 'Sin ejercicios de piso'],
          focusAreas: [...choices.focusAreas], abilities: [...choices.abilities] }
        const plan = week(profile)
        expect(new Set(plan.days.map(day => day.workout!.exercises[1])).size).toBeGreaterThan(1)
        for (const { workout } of plan.days) {
          const exercises = workout!.exercises
          expect(exercises.join(' ')).not.toMatch(/saltos|piso/i)
          expect(new Set(exercises).size).toBe(exercises.length)
          const session = planSession(workout!, profile)
          expect(session.durationMs).toBe(minutes * 60_000)
          expect(session.blocks.every(block => block.kind !== 'work' ||
            block.exercise === block.originalExercise)).toBe(true)
        }
      }
    }
  })

  it('explica las etapas, restricciones y motivaciones sin prometer pérdida de grasa por zona', () => {
    const answers = { goal: 'Ganar fuerza', nextGoal: 'Definición muscular', focusAreas: ['Abdomen', 'Cintura'],
      abilities: ['Mejorar movilidad', 'Cargar objetos'], homeObjects: ['Toalla', 'Pelota'],
      limitations: ['Sin saltos'], extraMotivation: ['Rétame', 'Explícame por qué'] }
    const { reason, days } = week(answers)
    for (const text of ['ganar fuerza', 'En la próxima etapa nos enfocaremos en la definición muscular.',
      'Trabajaremos especialmente el abdomen y la cintura.',
      'movilidad', 'cargar objetos', 'toalla y pelota', 'sin saltos', 'retos', 'ánimo', 'explicarte']) {
      expect(reason).toContain(text)
    }
    expect(reason).not.toMatch(/reducir|adelgazar|quemar|IMC/i)
    expect(days).toEqual(week({ ...answers, nextGoal: 'Mejorar resistencia' }).days)
  })
})

const floorExercises = [
  'Plancha de rodillas', 'Plancha frontal', 'Abdominal corto', 'Bicicleta abdominal',
  'Escalador de montaña', 'Elevación de piernas', 'Giro ruso sin peso',
]
const allDays = [0, 1, 2, 3, 4, 5, 6]
const floorByDay = (changes: Partial<Answers>) => week(changes).days.map(day =>
  day.workout?.exercises.filter(name => floorExercises.includes(name)) ?? [])

describe('Trabajo de abdomen y cintura en el piso', () => {
  it('no agrega ejercicios abdominales de piso sin una selección explícita de la zona', () => {
    for (const goal of choices.goal) {
      const profile = { level: 'Avanzado', days: allDays, goal, minutes: 60 }
      expect(floorByDay(profile).flat()).toEqual([])
      expect(floorByDay({ ...profile, focusAreas: ['Pecho', 'Glúteos', 'Espalda'],
        abilities: [...choices.abilities] }).flat()).toEqual([])
      expect(week({ ...profile, focusAreas: [] })).toEqual(week(profile))
    }
  })

  it('rota por sesión de piso, dejando los días consecutivos para movimientos de pie', () => {
    const profile = { days: allDays, minutes: 60, focusAreas: ['Abdomen'] }
    expect(floorByDay(profile)).toEqual([
      ['Plancha de rodillas'], [], ['Abdominal corto'], [], ['Plancha de rodillas'], [], ['Abdominal corto'],
    ])
    expect(floorByDay({ ...profile, days: [1, 2, 5], focusAreas: ['Cintura'] })).toEqual([
      [], ['Abdominal corto'], [], [], [], ['Plancha de rodillas'], [],
    ])
    expect(week(profile).days.flatMap(day => day.workout!.exercises)).not.toContain('Puente de glúteos en el piso')
  })

  it('ajusta las variantes a la experiencia, la zona y la meta vigente', () => {
    const profile = { days: allDays, focusAreas: ['Abdomen'] }
    const intermediate = floorByDay({ ...profile, level: 'Intermedio' }).flat()
    expect(intermediate).toContain('Bicicleta abdominal')
    expect(intermediate).not.toContain('Escalador de montaña')
    const advanced = { ...profile, level: 'Avanzado' }
    const strength = floorByDay(advanced).flat()
    const waist = floorByDay({ ...advanced, focusAreas: ['Cintura'] }).flat()
    const endurance = floorByDay({ ...advanced, goal: 'Mejorar resistencia' }).flat()
    expect(strength).toContain('Elevación de piernas')
    expect(waist[0]).toBe('Giro ruso sin peso')
    expect(waist).not.toEqual(strength)
    expect(endurance).toContain('Escalador de montaña')
    expect(new Set([...strength, ...waist, ...endurance, ...floorByDay(profile).flat()]))
      .toEqual(new Set(floorExercises))
  })

  it.each(choices.level)('respeta ambas restricciones para el nivel %s', level => {
    const profile = { days: allDays, level, focusAreas: ['Abdomen', 'Cintura'], minutes: 60,
      goal: 'Mejorar resistencia' }
    const standing = { ...profile, limitations: ['Sin ejercicios de piso'] }
    expect(floorByDay(standing).flat()).toEqual([])
    expect(week(standing).days.flatMap(day => day.workout!.exercises).join(' ')).not.toMatch(/piso/i)
    const noJumps = { ...profile, limitations: ['Sin saltos'] }
    expect(floorByDay(noJumps).flat().length).toBeGreaterThan(0)
    const names = week(noJumps).days.flatMap(day => day.workout!.exercises)
    expect(names.join(' ')).not.toMatch(/saltos|escalador/i)
  })

  it.each([10, 15, 20, 30, 45, 60])('espacia las series reales de piso en sesiones de %i minutos', minutes => {
    for (const level of choices.level) {
      const profile = { ...example, minutes, level, days: allDays, focusAreas: ['Abdomen', 'Cintura', 'Piernas'],
        equipment: ['Mancuernas'], goal: 'Mejorar resistencia' }
      for (const { workout } of week(profile).days) {
        const variants = workout!.exercises.filter(name => floorExercises.includes(name))
        expect(variants.length).toBeLessThanOrEqual(1)
        if (!variants.length) continue
        const session = planSession(workout!, profile)
        const active = session.blocks.filter(block => block.kind === 'hold' || block.kind === 'work')
        const floor = active.filter(block => floorExercises.includes(block.exercise))
        expect(session.durationMs).toBe(minutes * 60_000)
        expect(floor.length).toBeGreaterThan(0)
        expect(floor.length).toBeLessThanOrEqual(level === 'Principiante' ? 2 : 3)
        expect(active.some(block => block.exercise === 'Media sentadilla')).toBe(true)
        for (const block of floor) {
          expect(block.exercise).toBe(variants[0])
          if (block.exercise.startsWith('Plancha')) {
            expect(block.kind).toBe('hold')
            expect(block).not.toHaveProperty('target')
          } else {
            expect(block.kind).toBe('work')
          }
        }
      }
    }
  })

  it('redacta las zonas con sus artículos y mantiene la siguiente meta como una etapa futura', () => {
    const { reason } = week({ focusAreas: ['Pecho', 'Espalda', 'Brazos'], nextGoal: 'Mantener el progreso' })
    expect(reason).toContain('Trabajaremos especialmente el pecho, la espalda y los brazos.')
    expect(reason).toContain('En la próxima etapa nos enfocaremos en mantener el progreso que logres.')
  })
})
