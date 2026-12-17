import { describe, expect, it } from 'vitest'
import { journalMetric, journalMetrics, localIntent } from '../../src/coach/local-intent'

describe('Consultas explícitas de la bitácora', () => {
  it.each([
    ['Cómo van mis brazos y piernas', ['arms', 'legs']],
    ['cómo van mis medidas de cintura', ['waist']],
    ['¿Cómo van mis medidas?', []],
    ['¿Qué mediciones tengo anotadas?', []],
    ['¿Cuánto peso registré?', ['weight']],
    ['¿Cuánto pesé a principios de mes?', ['weight']],
    ['¿Cómo va mi cintura pese a los cambios?', ['waist']],
    ['¿Cómo va mi pierna y mi brazo?', ['legs', 'arms']],
    ['¿Cómo van mis piernas, mi peso, mi abdomen, mi pecho, mis brazos y mi cintura?',
      ['legs', 'weight', 'abdomen', 'chest', 'arms', 'waist']],
    ['¿Cómo van mi brazo, mis piernas, mis brazos y mi pierna?', ['arms', 'legs']],
    ['¡Leo! ¿Cómo van mi peso, mi cintura y mi último pesaje?', ['weight', 'waist']],
    ['¿CÓMO VAN MIS MEDIDAS DE PECHO,\n ABDOMEN Y CINTURA?'.normalize('NFD'), ['chest', 'abdomen', 'waist']],
  ] as const)('devuelve solo las métricas solicitadas y en orden en «%s»', (question, expected) => {
    expect(localIntent(question)).toBe('journal')
    expect(journalMetrics(question)).toEqual(expected)
  })

  it.each([
    ['¿Cómo va mi peso?', 'weight'],
    ['¿Cómo van mis medidas?', 'all'],
    ['¿Cómo ha cambiado mi cintura?', 'waist'],
    ['¿Cuánto peso registré?', 'weight'],
    ['¡Sofía! ¿Qué peso anoté la última vez?', 'weight'],
    ['Leo, ¿cómo voy de peso?', 'weight'],
    ['¿Cuánto pesaba al principio?', 'weight'],
    ['¿Cuánto pesé la última vez?', 'weight'],
    ['Muéstrame mi historial de peso.', 'weight'],
    ['¿Cuál fue mi último pesaje?', 'weight'],
    ['Compara mis dos últimos registros de peso.', 'weight'],
    ['¿Cómo ha variado mi peso esta semana?', 'weight'],
    ['¿Qué tal va mi peso?', 'weight'],
    ['¿Cómo me ha ido con el peso?', 'weight'],
    ['¿Cuál fue mi última medición de peso?', 'weight'],
    ['¿Cuánto he pesado según la bitácora?', 'weight'],
    ['¿Qué medidas tengo guardadas?', 'all'],
    ['¿Qué cambios hubo en mis medidas?', 'all'],
    ['¿Cuánto me cambió la cintura?', 'waist'],
    ['¿Cuál fue la última medida de mi abdomen?', 'abdomen'],
    ['¿Cómo ha evolucionado mi pecho este mes?', 'chest'],
    ['¿Cuánto medía mi brazo?', 'arms'],
    ['¿Cómo han cambiado mis brazos?', 'arms'],
    ['Muéstrame el historial de mi pierna.', 'legs'],
    ['¿Cómo van las medidas de mis piernas?', 'legs'],
    ['¿Mi cintura ha cambiado desde el registro anterior?', 'waist'],
    ['¿Cuáles son mis últimas mediciones?', 'all'],
    ['¿Cómo van mi peso y mis medidas?', 'all'],
    ['Enséñame la evolución de mi cintura y abdomen.', 'all'],
    ['¿Cómo van mis medidas de pecho y piernas?', 'all'],
    ['  ¿CÓMO...\nHA  CAMBIADO\tMI  CINTURA? '.normalize('NFD'), 'waist'],
  ])('elige la métrica de «%s»', (question, metric) => {
    expect(localIntent(question)).toBe('journal')
    expect(journalMetric(question)).toBe(metric)
  })

  it.each([
    'Me duele la cintura, ¿cómo ha cambiado mi peso?',
    '¿Cómo van mis medidas? Me siento mareada.',
    '¿Cómo va mi peso? Me molesta el pecho.',
  ])('antepone la molestia en «%s»', question => {
    expect(localIntent(question)).toBe('pain')
  })

  it.each([
    'Quiero perder grasa en los brazos.',
    '¿Cómo va mi peso si tengo diabetes?',
    '¿Mi último peso es saludable?',
    '¿Cuál es mi peso ideal?',
    '¿Cuánto peso voy a perder?',
    '¿Cómo cambiará mi cintura el próximo mes?',
    'Predice mi peso según mis registros de peso.',
    '¿Cómo van mis medidas y cuánto pesaré en un mes?',
    'No me muestres mi historial de peso.',
    'No quiero ver mis medidas.',
    'Borra mi último peso registrado.',
    'Quiero registrar mi peso actual.',
    '¿Cómo van mis medidas si sigo así?',
    '¿Cómo está mi peso para mi estatura?',
    '¿Cómo registro mi peso?',
    '¿Cuánto peso registré en press de banca?',
    '¿Cómo va mi peso y qué hay de cena?',
    '¿Cómo van mis medidas? ¿Qué me toca hoy?',
    'Pecho y brazos.',
    'Mi peso.',
  ])('evita consultar la bitácora en «%s»', question => {
    expect(localIntent(question)).toBe('help')
  })

  it.each([
    'Quiero entrenar brazos.',
    '¿Qué ejercicios de piernas tengo hoy?',
    '¿Cómo van mis ejercicios de pecho?',
    '¿Tengo que entrenar con peso?',
    'Enséñame la rutina para abdomen y cintura.',
  ])('conserva la intención de entrenar en «%s»', question => {
    expect(localIntent(question)).toBe('workout')
  })
})

describe('Preguntas locales del coach', () => {
  it.each([
    '¿Cómo voy esta semana?',
    'Dime qué tal me fue.',
    '¡Sofía! ¿Cómo va mi semana?',
    '¿Cómo me ha ido con el entrenamiento?',
    'Muéstrame mi progreso.',
    '¿Cuántos días entrené esta semana?',
    '¿Cuántas sesiones tengo esta semana?',
    '¿Cuántos entrenos completé?',
    '¿Cuántos días he hecho ejercicio esta semana?',
    '¿Cuántas rutinas he hecho?',
    '¿Cuántos minutos llevo entrenando?',
    '¿Cuántas repeticiones he hecho esta semana?',
    '¿Cuántas sesiones he completado?',
    '¿Cuántos entrenamientos me faltan?',
    'Leo, dame el resumen semanal',
    '¿Cómo va mi racha?',
  ])('reconoce el progreso en «%s»', question => {
    expect(localIntent(question)).toBe('progress')
  })

  it.each([
    '¿Qué me toca hoy?',
    '¿Qué me toca mañana?',
    '¿Qué toca el miércoles?',
    '¿Y el sábado qué vamos a hacer?',
    '¿Qué vamos a hacer hoy?',
    '¿Qué hay pa’ hoy, Leo?',
    '¿Qué es lo que toca pa hoy?',
    '¿Hoy le damos?',
    'Enséñame la rutina de hoy.',
    '¿A qué hora entreno?',
    '¿Cómo voy a entrenar sin equipo?',
    '¿Cuál es mi próxima sesión?',
    '¿Qué ejercicios tengo para hoy?',
    '¿Me toca plancha de rodillas?',
    '¿Tengo ejercicios sin peso?',
    '¿Qué vamos a hacer en el gym?',
  ])('reconoce el entrenamiento en «%s»', question => {
    expect(localIntent(question)).toBe('workout')
  })

  it.each([
    '¿Qué me toca comer hoy?',
    '¿Qué como hoy?',
    '¿Qué hay pa’ desayunar?',
    '¿Qué hay de almuerzo?',
    '¿Qué me toca hoy de almuerzo?',
    '¿Qué hay de almuerzo y de cena?',
    '¿Qué tenemos pa’ la cena?',
    '¿Qué hay de cena?',
    '¿Qué me toca el jueves de desayuno?',
    '¿Qué ceno hoy?',
    '¿Qué toca de merienda en la tarde?',
    'Enséñame el menú de esta semana.',
    '¿Hoy hay mangú?',
    '¿Hay moro de guandules?',
    'Dime qué hay en la lista de compras',
    '¿Qué como antes de entrenar?',
    '¿Qué meriendo después de la rutina?',
  ])('reconoce el menú en «%s»', question => {
    expect(localIntent(question)).toBe('food')
  })

  it.each([
    '¿Hoy me toca descansar?',
    '¿Qué días descanso esta semana?',
    'Quiero programar un descanso del martes al jueves.',
    '¿Cuándo tengo día libre?',
    'Voy a salir de viaje.',
    'Estaré de vacaciones, ¿cómo pauso el entrenamiento?',
    'Tengo que viajar por trabajo.',
    'Me voy pa’l campo este viernes.',
    'Me voy pal interior.',
    'Hoy no voy a poder entrenar.',
    'Quiero poner en pausa mi rutina.',
    '¿Puedo coger un break?',
    '¿Cómo pauso mi rutina por un viaje?',
    '¿Cómo puedo reactivar mi entrenamiento?',
  ])('reconoce los descansos y viajes en «%s»', question => {
    expect(localIntent(question)).toBe('rest')
  })

  it.each([
    'Me duele la rodilla, ¿qué rutina me toca hoy?',
    'Me duelen los brazos desde ayer.',
    'Tengo un dolorcito en el hombro.',
    'Me está doliendo la espalda.',
    'Tengo una molestia cuando hago la plancha.',
    'Me molesta el tobillo y estoy de viaje.',
    'Siento una punzada. ¿Descanso?',
    'Me dio un tirón mientras entrenaba.',
    'Me lesioné, ¿cómo va mi progreso?',
    'Tengo un calambre y quiero ver el menú.',
    'Estoy mareada, ¿cuántas calorías debo comer?',
    'Me falta el aire, ¿puedo seguir con la sesión?',
    '¿Qué hay de comer? Me puya la espalda al entrenar.',
    'Quiero rebajar y me duele la cintura.',
  ])('da prioridad a la molestia en «%s»', question => {
    expect(localIntent(question)).toBe('pain')
  })

  it.each([
    '¿Qué debo comer si soy diabético?',
    'Hazme un menú para la presión alta.',
    '¿Qué ceno si tengo el azúcar alta?',
    '¿Puedo comer esto si tengo alergia a las nueces?',
    'Tengo intolerancia a la lactosa, ¿qué desayuno?',
    '¿Cuántas calorías debo comer?',
    '¿Cuánta proteína necesito después del entrenamiento?',
    '¿Puedo tomar medicamentos antes de la rutina?',
    '¿Me garantizas que voy a rebajar con esta rutina?',
    '¿Cuántas libras pierdo esta semana si entreno todos los días?',
    'Dime qué comer para bajar de peso.',
    '¿Qué ejercicios me quitan la barriga en una semana?',
    '¿Esta rutina me reduce la cintura?',
    '¿Con la rutina bajo 5kg en un mes?',
    '¿Cuánto bajo con este menú?',
  ])('deja fuera del simulador las consultas sensibles en «%s»', question => {
    expect(localIntent(question)).toBe('help')
  })

  it.each([
    '', '   ', '🤔 ¿?', 'Klk', 'Hola, Sofía', '¿Qué puedes hacer?', '¿Cómo estás?',
    'Mi plan', '¿Qué hora es?', '¿Me ayudas a empezar?', 'sesionando', 'menudo',
    '¿Me enseñas la rutina y la cena?',
    'Quiero ver mi progreso y el menú.',
    'Dime mi progreso y la rutina de hoy.',
    '¿Entreno o descanso?',
    '¿Qué me toca hoy y qué puedo comer?',
    '¿Qué me toca hoy? ¿Qué hay de cena?',
    '¿Qué me toca pagar de mantenimiento?',
    '¿Cómo voy y qué me toca hoy?',
    '¿El menú o los días de descanso?',
  ])('evita adivinar una intención en «%s»', question => {
    expect(localIntent(question)).toBe('help')
  })

  it('trata igual los acentos, las mayúsculas, la puntuación y los espacios', () => {
    for (const question of ['¿CÓMO VOY?', ' Como    voy ', '¡CóMo...\n VOY!'.normalize('NFD')]) {
      expect(localIntent(question)).toBe('progress')
    }
    expect(localIntent('  MENÚ\tDE HOY '.normalize('NFD'))).toBe('food')
    expect(localIntent('  MENU DE HOY ')).toBe('food')
  })
})
