# HomeGym

Proyecto de app móvil en español para entrenar en casa. La idea es poder empezar una sesión sin equipo, ver cómo se hace cada ejercicio y ajustar la siguiente rutina con lo que ocurrió durante el entrenamiento.

**Estado al 16 de diciembre de 2026** · Análisis inicial. El diseño, la plataforma móvil y la arquitectura siguen abiertos. Este repositorio aún no contiene una app ejecutable.

## Qué se busca

- Poder elegir «Sin equipo» y un objetivo como «Bajar de peso» sin tener que elegir entre opciones pensadas para levantamiento de pesas.
- Seguir una rutina con videos y guías paso a paso desde el teléfono.
- Registrar el progreso y usar IA para revisar el entrenamiento y personalizar el plan. Falta definir qué podrá cambiar el asistente y qué requerirá confirmación.
- Tener en cuenta el costo de uso. Aún no se ha elegido proveedor de IA ni presupuesto.

## Qué hacía el prototipo

Se revisó la primera versión web de *A Tu Ritmo* en Sites. Se comparó el comportamiento de `dist/app.js` con las reglas de `dist/plan.js` y se probó el planificador con historiales ficticios. Las siguientes funciones sirven como referencia para discutir el alcance de HomeGym.

| Sección | Comportamiento observado |
| --- | --- |
| Hoy | Rotaba entre fuerza de cuerpo completo, cardio sin saltos y fuerza con movimiento. Incluía calentamiento, rondas, descansos y vuelta a la calma. |
| Guías | Seis demostraciones animadas, instrucciones y una variante más suave por movimiento. |
| Progreso | Mostraba sesiones, minutos guiados, esfuerzo y peso opcional. Los datos se guardaban en el navegador del dispositivo. |
| Coach | Aplicaba reglas locales y preparaba un resumen de hasta ocho sesiones, sin el peso, para copiarlo manualmente a ChatGPT. La app carecía de una conexión directa con un modelo de IA. |

El catálogo incluía marcha en el sitio, media sentadilla, flexión en la pared, elevación de talones, pasos laterales y bisagra de cadera. Los seis videos y sus imágenes de portada siguen en el proyecto original. Su reutilización está pendiente.

### Cómo se adaptaba el plan

- La meta semanal de 2 a 5 sesiones cambiaba el contador de progreso. La rutina se elegía según la cantidad de sesiones completadas.
- El tiempo disponible de 10 o 15 minutos seleccionaba dos o tres rondas. El punto de partida era una meta de tres sesiones por semana y una primera sesión de 7 min 30 s, que se mostraba como 8 min.
- El trabajo duraba de 15 a 30 segundos por ejercicio, en pasos de 5 segundos. Los descansos duraban 30 segundos. Dos sesiones fáciles consecutivas subían un nivel. Una difícil lo bajaba. «A mi ritmo» lo mantenía.
- Una interrupción por molestia bajaba un nivel si era posible y repetía la misma rutina. El registro no identificaba el movimiento implicado.

## Qué conviene resolver primero

El ajuste más útil para discutir es **qué debe cambiar mañana según lo que pasó hoy**. Estas son propuestas para evaluar, todavía sin aprobar.

| Situación de uso | Posible respuesta de HomeGym |
| --- | --- |
| Hoy hay menos tiempo del habitual. | Ofrecer una sesión más corta para ese día sin modificar la meta semanal. |
| Solo un ejercicio resulta difícil. | Permitir cambiar ese movimiento y recordar la preferencia sin bajar toda la rutina. |
| Se interrumpe un ejercicio por molestia. | Registrar el movimiento, excluirlo de la siguiente propuesta y pedir una revisión antes de reintroducirlo. |
| El teléfono está lejos durante la sesión. | Ofrecer avance automático y avisos de voz opcionales. El prototipo requería iniciar cada intervalo. |
| Se vuelve a entrenar desde otro teléfono. | Poder recuperar el historial mediante un mecanismo privado aún por elegir. |

Antes de diseñar las pantallas falta acordar el papel de la IA, el tipo de demostraciones, los dispositivos compatibles y el uso sin conexión. Android fue la referencia del prototipo. La nutrición apareció en otra app durante la exploración y queda fuera de los requisitos confirmados.

## Cómo retomar el proyecto

1. Clonar [rseguranot/HomeGym](https://github.com/rseguranot/HomeGym) y leer este archivo y `AGENTS.md`.
2. Revisar las decisiones pendientes antes de elegir la tecnología o producir material visual.
3. Cuando se necesite AWS, configurar el perfil personal en la nueva máquina y verificar la identidad con `aws sts get-caller-identity --profile personal`. Las credenciales se mantienen fuera del repositorio.
4. Guardar los diseños, imágenes y videos de HomeGym en S3 privado. Registrar en GitHub las referencias y versiones de los recursos cuando existan. Durante este análisis no se creó ningún bucket.

GitHub conserva el contexto de desarrollo. El historial de entrenamiento pertenece al usuario y necesita su propio mecanismo de almacenamiento y recuperación.
