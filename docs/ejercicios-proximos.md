# Ejercicios de piso en HomeGym

## Disponible en la rama de integración

El [plan semanal](../src/domain/plan.ts) puede incluir ejercicios de piso al elegir **Abdomen** o **Cintura**. El nivel, la meta y los días disponibles orientan la selección. Estas prioridades organizan la rutina y no implican una promesa de reducción localizada.

| Nivel a partir del cual pueden aparecer | Por tiempo | Por repeticiones |
| --- | --- | --- |
| Principiante | Plancha de rodillas (modificada) | Abdominal corto (*crunch*) |
| Intermedio | Plancha frontal | Bicicleta abdominal |
| Avanzado | — | Elevación de piernas, Giro ruso sin peso, Escalador de montaña (*mountain climber*) |

**Sin ejercicios de piso** excluye los siete movimientos. **Sin saltos** también excluye el escalador por precaución. El [planificador de la sesión](../src/training/plan.ts) evita sustituir un ejercicio de pie por uno de piso. Las cinco variantes por repeticiones forman su propio grupo de cambios.

El cambio respeta el nivel mínimo del movimiento actual, incluso después de una sustitución. **Abdominal corto** queda sin alternativa. **Bicicleta abdominal** permite pasar a **Abdominal corto**. Los movimientos avanzados admiten otras variantes compatibles del mismo grupo.

### Durante la sesión

- La [pantalla](../src/ui/SessionPlayer.tsx) presenta guías de texto. En una plancha, el [motor](../src/training/session.ts) muestra el tiempo restante a velocidad normal. Los 30 segundos son el máximo de un bloque de demostración. Se puede pausar o terminar antes. El descanso posterior permite pedir más tiempo y bloquea las correcciones de repeticiones.
- **Tengo una molestia** pausa el reloj por voz o por botón. Pedir un cambio durante una plancha o sin alternativa compatible deja la sesión en pausa. Si hay alternativa, confirmar el cambio tampoco reanuda la sesión. Para seguir hace falta una acción expresa.
- Leo o Sofía guían las repeticiones cada tres segundos al ritmo base si hay una voz local compatible. El reloj no detecta el movimiento real ni distingue los lados. Las planchas no generan series, conteos ni avisos hablados de segundos.
- El [servidor](../server/accounts/workouts.ts) reconstruye la sesión aceptada y valida las series por repeticiones. El [informe](../src/contracts/workout.ts) conserva el bloque alcanzado y el tiempo activo total, incluidos los descansos. No mide por separado los segundos de cada postura.

## Propuestas pendientes

1. Acordar cómo contar los lados en bicicleta, escalador y giro antes de anunciar o guardar un lado específico.
2. Para ampliar la calistenia, confirmar los apoyos disponibles ese día. Evaluar sentarse y levantarse con una silla estable sin ruedas y flexiones de bíceps con botellas. Evitar inferir el peso de un objeto o exigirlo al elegir **Sin equipo**. El cuestionario actual registra objetos sin convertirlos en cargas.
3. Si se necesita un historial por postura, versionar el informe y validar los milisegundos de cada bloque contra su duración. Conservar la lectura de cierres anteriores.

## Criterios de prueba

- [Motor y almacenamiento](../tests/training/holds.test.ts) · Tras siete segundos de una plancha de 30, reabrir sin conexión en pausa con 23 segundos pendientes. Verificar que la demostración y el descanso preservan la serie anterior.
- [Plan semanal](../tests/domain/personalization.test.ts) y [pantalla](../tests/ui/hold.test.tsx) · Verificar restricciones, guías y controles. En un cierre mixto, contar solo las series por repeticiones y comprobar que un reintento no duplica el registro.

## Referencias

[Mayo Clinic](https://www.mayoclinic.org/healthy-lifestyle/fitness/in-depth/core-strength/art-20546851) describe el abdominal y la plancha de rodillas. ACE ofrece un [catálogo por nivel](https://www.acefitness.org/resources/everyone/exercise-library/body-part/abs/rectus-abdominus%28abs%29/) y una [variante del escalador con salto](https://www.acefitness.org/resources/everyone/exercise-library/258/mountain-climbers/). El [NHS](https://www.nhs.uk/live-well/exercise/strength-exercises/) ilustra el uso de sillas y botellas.
