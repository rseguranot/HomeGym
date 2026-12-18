import { choices, type Answers } from '../contracts'
import { chairExercise, hasStableChair } from './plan'

type Level = typeof choices.level[number]
type Equipment = typeof choices.equipment[number]
type Guide = {
  readonly group: string
  readonly cue: string
  readonly photo?: 'sentadilla' | 'hombros'
  readonly level?: Level
  readonly equipment?: Equipment
  readonly chair?: true
  readonly floor?: boolean
  readonly jumps?: boolean
  readonly timed?: boolean
}

function coreGuide(level: Level, flags: Pick<Guide, 'timed' | 'jumps'>, cue: string): Guide {
  return { group: 'Abdomen', floor: true, level, ...flags, cue: cue + ' Si sientes dolor, detente.' }
}

// Mismas indicaciones y referencias fotográficas que en la sesión guiada.
export const guides: Readonly<Record<string, Guide>> = {
  'Plancha de rodillas': coreGuide('Principiante', { timed: true },
    'Apoya los antebrazos y las rodillas. Coloca los codos debajo de los hombros. Mantén la cabeza, la espalda y la cadera alineadas. Respira con calma.',
  ),
  'Plancha frontal': coreGuide('Intermedio', { timed: true },
    'Apóyate en los antebrazos y las puntas de los pies. Mantén los codos debajo de los hombros y el cuerpo alineado. Sigue respirando.',
  ),
  'Abdominal corto': coreGuide('Principiante', {},
    'Boca arriba, dobla las rodillas y apoya los pies. Cruza los brazos sobre el pecho. Eleva un poco los hombros sin forzar el cuello y baja despacio.',
  ),
  'Bicicleta abdominal': coreGuide('Intermedio', {},
    'Boca arriba, acerca una rodilla al hombro contrario mientras estiras la otra pierna. Gira el torso sin tirar del cuello y alterna los lados.',
  ),
  'Escalador de montaña': coreGuide('Avanzado', { jumps: true },
    'Apoya las manos debajo de los hombros y extiende las piernas. Acerca una rodilla al pecho, vuelve y cambia de lado. Mantén la cadera estable.',
  ),
  'Elevación de piernas': coreGuide('Avanzado', {},
    'Boca arriba, apoya los brazos a los lados. Eleva las piernas con las rodillas algo flexionadas. Baja despacio sin arquear la espalda.',
  ),
  'Giro ruso sin peso': coreGuide('Avanzado', {},
    'Siéntate con las rodillas flexionadas y los pies apoyados. Mantén la espalda recta y gira el torso suavemente de un lado al otro.',
  ),
  'Media sentadilla': {
    group: 'Cuádriceps', photo: 'sentadilla',
    cue: 'Lleva la cadera hacia atrás y flexiona un poco las rodillas. Mantén los talones apoyados y vuelve a subir.',
  },
  [chairExercise]: {
    group: 'Muslos y glúteos', chair: true,
    cue: 'Usa una silla firme, sin ruedas, colocada sobre una superficie donde no resbale. Siéntate con los pies bien apoyados. Inclina un poco el torso hacia delante, ponte de pie y vuelve a sentarte con control. Hazlo a tu ritmo y detente si sientes dolor.',
  },
  'Movilidad de hombros': {
    group: 'Hombros', photo: 'hombros',
    cue: 'Extiende los brazos a los lados a la altura de los hombros. Dibuja círculos pequeños con las manos y cambia de sentido.',
  },
  'Marcha en el sitio': {
    group: 'Piernas', cue: 'Sin avanzar, levanta un pie y luego el otro. Acompaña cada paso con el brazo contrario.',
  },
  'Bisagra de cadera': {
    group: 'Glúteos e isquiotibiales',
    cue: 'Flexiona apenas las rodillas. Lleva la cadera hacia atrás con la espalda recta y vuelve a ponerte de pie.',
  },
  'Elevación de talones': {
    group: 'Pantorrillas', cue: 'De pie, eleva los talones sin despegar la parte delantera de los pies. Baja despacio.',
  },
  'Puente de glúteos en el piso': {
    floor: true,
    group: 'Glúteos', cue: 'Boca arriba, flexiona las rodillas y apoya los pies. Eleva la cadera hasta alinear hombros, cadera y rodillas. Baja despacio.',
  },
  'Prensa de piernas en máquina': {
    equipment: 'Máquinas',
    group: 'Cuádriceps y glúteos', cue: 'Apoya la espalda en el respaldo y los pies en la plataforma. Empuja sin bloquear las rodillas y vuelve despacio.',
  },
  'Flexión en la pared': {
    group: 'Pectorales y tríceps', cue: 'Apoya las manos en la pared a la altura del pecho. Flexiona los codos para acercarte y empuja para volver, con el cuerpo alineado.',
  },
  'Remo con mancuernas': {
    equipment: 'Mancuernas',
    group: 'Espalda', cue: 'Inclina el torso desde la cadera. Lleva las mancuernas hacia la cintura con los codos cerca del cuerpo y baja despacio.',
  },
  'Curl de bíceps de pie con mancuernas': {
    equipment: 'Mancuernas',
    group: 'Bíceps', cue: 'De pie, mantén los codos junto al torso. Con las palmas hacia delante, acerca las mancuernas a los hombros y baja despacio.',
  },
  'Remo con banda elástica': {
    equipment: 'Bandas',
    group: 'Espalda', cue: 'Con la banda sujeta delante de ti, lleva los codos hacia atrás junto al torso. Regresa sin soltar la tensión de golpe.',
  },
  'Remo en máquina': {
    equipment: 'Máquinas',
    group: 'Espalda', cue: 'Con el torso estable, lleva las empuñaduras hacia el abdomen. Acerca los omóplatos y extiende los brazos despacio.',
  },
  'Pasos laterales': {
    group: 'Piernas y glúteos', cue: 'Da un paso hacia un lado y acerca el otro pie sin cruzarlo. Repite hacia el lado contrario.',
  },
  'Elevación alterna de rodillas': {
    group: 'Flexores de cadera', cue: 'Con el torso erguido, eleva una rodilla hacia el pecho. Baja el pie y cambia de lado.',
  },
  'Pasos laterales con banda elástica': {
    equipment: 'Bandas',
    group: 'Glúteos', cue: 'Con la banda por encima de las rodillas, flexiónalas un poco. Da pasos laterales cortos sin perder la tensión y cambia de lado.',
  },
  'Saltos laterales': {
    level: 'Intermedio', jumps: true,
    group: 'Piernas', cue: 'Con los pies juntos, salta una distancia corta hacia un lado. Aterriza con las rodillas flexionadas y vuelve al otro lado.',
  },
  'Vuelta a la calma': {
    group: 'Cuerpo completo', cue: 'Camina despacio en el sitio. Relaja los hombros y reduce el ritmo de los pasos poco a poco.',
  },
}

type Filters = {
  readonly query?: string
  readonly level?: string
  readonly limitations?: readonly string[]
}

export function libraryLevels(answers: Partial<Answers>) {
  const index = choices.level.findIndex(level => level === answers.level)
  return index < 0 ? choices.level : choices.level.slice(0, index + 1)
}

function searchable(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

const exercises = Object.entries(guides).map(([name, guide]) => ({
  ...guide, name, level: guide.level ?? 'Principiante',
  equipment: guide.chair ? 'Silla estable' : guide.equipment ?? 'Sin equipo',
})).sort((a, b) => a.name.localeCompare(b.name, 'es-DO'))

/** La consulta puede añadir restricciones sin eliminar las que ya indicó el perfil. */
export function libraryExercises(answers: Partial<Answers>, filters: Filters = {}) {
  const levels = libraryLevels(answers)
  const selected = levels.findIndex(level => level === filters.level)
  const allowed = selected < 0 ? levels : levels.slice(0, selected + 1)
  const limits = new Set([...(answers.limitations ?? []), ...(filters.limitations ?? [])])
  const query = searchable(filters.query ?? '')
  return exercises.filter(item => {
    if (!allowed.includes(item.level)) return false
    if (item.floor && limits.has('Sin ejercicios de piso')) return false
    if (item.jumps && limits.has('Sin saltos')) return false
    if (item.chair && !hasStableChair(answers)) return false
    if (item.equipment === 'Máquinas' && answers.location === 'Casa') return false
    if (!item.chair && item.equipment !== 'Sin equipo' && answers.equipment && !answers.equipment.includes(item.equipment)) return false
    return !query || searchable(item.name + ' ' + item.group).includes(query)
  })
}
