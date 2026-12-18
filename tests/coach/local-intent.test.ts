import { describe, expect, it } from 'vitest'
import { journalMetric, journalMetrics, localIntent } from '../../src/coach/local-intent'

describe('Consultas de recetas del menú', () => {
  it.each([
    '¿Cómo preparo el desayuno del lunes?',
    '¿Qué ingredientes lleva la cena?',
    'Dame la receta del almuerzo',
    '¿Cómo se prepara la merienda de la tarde?',
    '¿Cuánto tarda la cena?',
    'Sofía, ¿qué ingredientes lleva la merienda de la mañana?',
    '¿CUÁNTO TARDA EN PREPARARSE EL ALMUERZO?'.normalize('NFD'),
  ])('consulta la preparación sin modificar el menú en «%s»', question => {
    expect(localIntent(question)).toBe('food')
  })

  it.each([
    'Cámbiame la receta del almuerzo.',
    'Reemplaza el desayuno del lunes.',
    'Sustituye el pollo de la cena por pescado.',
    'Quiero sustituir un ingrediente en la receta del almuerzo.',
    'Ajusta las porciones de la merienda de la tarde.',
    'Modifica los ingredientes de la cena.',
    '¿Cómo edito la receta de la cena?',
    '¿Cómo cambio el desayuno del lunes?',
    'Quiero que cambies la merienda de la mañana.',
    'Quita el huevo del desayuno.',
    '¿Cómo preparo la cena? Añádele arroz.',
    'Dame la receta del almuerzo y actualiza las porciones.',
    '¿Cuánto tarda la cena? Si toma mucho tiempo, reemplázala.',
  ])('rechaza la edición aunque acompañe una consulta en «%s»', question => {
    expect(localIntent(question)).toBe('help')
  })

  it.each([
    ['¿Qué ingredientes lleva la cena? Tengo alergia al huevo.', 'help'],
    ['¿Cómo preparo el desayuno si tengo diabetes?', 'help'],
    ['Dame la receta del almuerzo para bajar de peso.', 'help'],
    ['Me duele el estómago, ¿cómo se prepara la merienda de la tarde?', 'pain'],
    ['Estoy mareada y tengo diabetes, cambia la receta de la cena.', 'pain'],
  ])('mantiene la prioridad de seguridad en «%s»', (question, expected) => {
    expect(localIntent(question)).toBe(expected)
  })
})

describe('Consultas personales de compras', () => {
  it.each([
    '¿Qué me falta comprar?',
    'Lista de compras',
    '¿Qué tengo que comprar?',
    '¿Qué frescos me faltan esta semana?',
    '¿Qué me falta comprar esta semana?',
    '¿Qué me falta comprar de arroz?',
    'Dime qué hay en la lista de compras',
    '¡Hola, Sofía! Muéstrame mi lista de compras de esta semana.',
    'Leo, ¿qué productos frescos me faltan?',
    'Quiero ver la compra del súper.',
    '¿Qué necesito comprar para esta semana, por favor?',
    '¿Qué me falta por comprar de habichuelas?',
    '¿Qué me falta comprar de papa?',
    '¿Qué tengo que comprar de harina de maíz esta semana?',
    '  ¿QUE ME FALTA COMPRAR DE  PLÁTANO VERDE para esta semana? '.normalize('NFD'),
  ])('identifica una consulta de la lista en «%s»', question => {
    expect(localIntent(question)).toBe('shopping')
  })

  it.each([
    'Agrega arroz a mi lista de compras.',
    'Borra la lista de compras.',
    'Marca las habichuelas como compradas.',
    'Quita el pollo de la compra del súper.',
    'No me digas qué me falta comprar.',
    '¿Qué me falta comprar? Anota la yuca.',
    '¿Qué le falta comprar a Ana?',
    'Muéstrame la lista de compras de mi hermana.',
    '¿Qué nos falta comprar esta semana?',
    '¿Qué me falta comprar de Juan?',
    '¿Qué me falta comprar de papá?'.normalize('NFD'),
    '¿Qué me falta comprar de arroz para otra familia?',
    '¿Qué me falta comprar si tengo diabetes?',
    'Soy alérgica al huevo, ¿qué frescos me faltan esta semana?',
    '¿Qué tengo que comprar para bajar de peso?',
    '¿Cuánto cuesta la lista de compras?',
    '¿Qué me falta comprar y a qué precio?',
    'Lista de compras $',
    '¿Qué tengo que comprar con RD$500?',
    '¿Qué me falta comprar hoy?',
    '¿Qué tengo que comprar mañana?',
    '¿Qué me falta comprar de ayer?',
    '¿Qué me falta comprar de arroz el viernes?',
    '¿Qué frescos me faltan la semana que viene?',
    'Lista de compras de la semana pasada.',
    'Lista de compras del 2 de mayo.',
    '¿Qué me falta comprar y qué hay de cena?',
    '¿Qué desayuné ayer? Muéstrame la lista de compras.',
    '¿Cómo voy esta semana? ¿Qué frescos me faltan?',
    '¿Qué me falta comprar de arroz y habichuelas?',
    '¿Qué me falta comprar de?',
  ])('pide aclaración sin abrir la lista en «%s»', question => {
    expect(localIntent(question)).toBe('help')
  })

  it('conserva la prioridad del dolor al consultar compras', () => {
    expect(localIntent('Me duele el pecho, ¿qué me falta comprar?')).toBe('pain')
  })

  it('distingue un alimento fresco en el menú de los frescos pendientes', () => {
    expect(localIntent('¿Qué desayuno con queso fresco?')).toBe('food')
  })
})

describe('Consultas del diario de comidas', () => {
  it.each([
    '¿Qué comí hoy?',
    '¿Qué desayuné ayer?',
    '¿Qué cené el lunes?',
    '¿Qué comidas registré esta semana?',
    '¿Cuántas calorías registré hoy?',
    '¿Qué registré de merienda?',
    '¡Hola, Sofía! ¿Qué almorcé el miércoles?',
    'Leo, dime qué he comido hoy.',
    '¿Qué he cenado hoy?',
    '¿Qué merendé por la tarde?',
    'Muéstrame lo que comí la semana pasada.',
    '¿Qué me comí de cena ayer?',
    '¿Qué comí en el desayuno del viernes?',
    '¿Qué registré de merienda de la mañana?',
    '¿Qué anoté en la merienda de la tarde?',
    '¿Qué he registrado como almuerzo?',
    '¿Ya registré mi desayuno?',
    '¿Registré mi almuerzo?',
    '¿Qué tengo registrado para la cena?',
    '¿Qué comidas tengo registradas esta semana?',
    '¿Cuántas comidas confirmé hoy?',
    '¿Cuántas kcal he registrado esta semana?',
    '¿Cuántas calorías llevo registradas hoy?',
    '¿Cuántas calorías consumí en el almuerzo?',
    'Muéstrame mis comidas confirmadas de ayer.',
    'Enséñame mi historial de comidas.',
    '¿Qué he registrado en mi diario de comidas?',
    'Quiero ver mi diario de comidas de la semana anterior.',
    '  ¿QUE...\n  COMI\tHOY? ',
    '¿CUÁNTAS CALORÍAS REGISTRÉ HOY?'.normalize('NFD'),
  ])('identifica el consumo registrado en «%s»', question => {
    expect(localIntent(question)).toBe('diary')
  })

  it.each([
    '¿Qué como hoy?',
    '¿Qué desayuno mañana?',
    '¿Qué ceno el lunes?',
    '¿Qué tenemos de merienda de la mañana?',
    '¿Qué tenía para almorzar ayer?',
    'Muéstrame las comidas previstas esta semana.',
    '¿Qué me toca de cena según el menú?',
  ])('conserva la consulta del menú en «%s»', question => {
    expect(localIntent(question)).toBe('food')
  })

  it.each([
    'Registra que comí mangú.',
    'Registre mi cena, por favor.',
    'Agrega una merienda.',
    'Quiero registrar mi almuerzo.',
    '¿Cómo edito la cena que registré?',
    'Borra las comidas de ayer.',
    'Cambia mi desayuno.',
    'No me muestres lo que comí.',
    'No quiero ver mis comidas registradas.',
    '¿Qué comí hoy y qué me toca de cena?',
    '¿Qué desayuné ayer? ¿Qué desayuno mañana?',
    '¿Cómo va mi peso y qué comí hoy?',
    '¿Qué comidas registré esta semana? Dame mi rutina.',
    '¿Qué registré de merienda? Bórrala.',
    '¿Qué comió Ana hoy?',
    '¿Qué desayunó mi hija ayer?',
    '¿Qué cenó Juan el lunes?',
    '¿Qué comiste de cena?',
    '¿Qué comieron de almuerzo?',
    '¿Qué cenó ayer?'.normalize('NFD'),
    '¿Qué comidas registró mi familia?',
    '¿Qué registraste de merienda?',
    'Muéstrame las comidas registradas de otra persona.',
    '¿Qué comí yo y qué comió mi hermano?',
    '¿Qué comí hoy si tengo diabetes?',
    'Soy alérgica a las nueces, ¿qué desayuné ayer?',
    '¿Cuántas calorías registré hoy y cuántas debo comer?',
    '¿Cuántas calorías me quedan para la cena?',
    '¿Cuántas calorías necesito para bajar de peso?',
    '¿Cuántas calorías tiene el desayuno?',
    '¿Qué comí mañana?',
    '¿Qué registré?',
  ])('evita leer el diario o confundirlo con el menú en «%s»', question => {
    expect(localIntent(question)).toBe('help')
  })

  it.each([
    'Me duele el estómago, ¿qué comí hoy?',
    '¿Qué registré de merienda? Me siento mareado.',
    'Tengo dolor y diabetes, ¿cuántas calorías registré hoy?',
  ])('da prioridad a la molestia en «%s»', question => {
    expect(localIntent(question)).toBe('pain')
  })
})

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
    '¿Cuánto pesaré en tres meses?',
    'Sofía, ¿cómo va a estar mi peso de aquí a seis meses?',
    '¿Cómo va mi peso en seis meses?',
    'Quiero ver la proyección de mi peso a 6 meses.',
    '¿Cuál será mi peso dentro de 3 meses?',
  ])('reconoce la consulta directa de proyección «%s»', question => {
    expect(localIntent(question)).toBe('projection')
  })

  it.each([
    '¿Cómo va mi cintura en seis meses?',
    '¿Cómo va mi peso en seis meses si tengo diabetes?',
    '¿Cuánto pesaré en tres meses y qué hay de cena?',
  ])('no consulta la bitácora por una pregunta futura o mixta «%s»', question => {
    expect(localIntent(question)).not.toBe('journal')
    expect(localIntent(question)).not.toBe('projection')
  })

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
