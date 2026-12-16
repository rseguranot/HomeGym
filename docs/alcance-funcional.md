# Alcance funcional antes de programar

Se prioriza definir el recorrido completo. La prueba de una serie en el teléfono y la construcción de una app instalable quedan para después del análisis. El [documento principal](../README.md) reúne las decisiones confirmadas. Las soluciones de esta tabla son propuestas abiertas.

## Una semana de uso

| Momento | Propuesta | Caso que hay que resolver |
| --- | --- | --- |
| Acceso | Solo el propietario habilita creadores de grupos. Cada administrador familiar invita directamente a miembros de su grupo sin aprobación adicional. Los miembros entran con Google y no pueden crear grupos ni extender invitaciones. | Comprobar que una invitación de miembro no otorga permisos de administrador ni acceso a otra familia. Definir la pérdida de acceso a Google. |
| Salida y regreso | El miembro que sale libera su cupo y pierde el acceso. Una nueva invitación con la misma cuenta de Google permite recuperar su historial. | Probar que el enlace anterior no funciona y que el regreso recupera los registros previos una sola vez, sin duplicar el perfil. |
| Cuestionario | Acceso desde los 15 años. Para adolescentes de 15 a 17, adaptar el coach sin metas automáticas de adelgazamiento y mostrar solo su actividad en el tablón. | Verificar que el peso y sus variaciones no aparezcan en las vistas familiares de adolescentes. Definir el acompañamiento. |
| Primer plan | Dar una vista previa con horario, equipo, comidas y motivos. | Corregir una preferencia antes de aceptar. La semana empieza el lunes. Falta definir la zona horaria durante viajes. |
| Hoy | Confirmada la adaptación al tiempo, lugar y equipo disponibles solo para ese día. Conservar el objetivo y sustituir los ejercicios incompatibles. Queda por definir la adaptación al ruido. | Si una sesión de 30 minutos se adapta a 15, comprobar que los bloques y descansos caben en 15 minutos y que la siguiente sesión conserva su duración prevista. |
| Sesión | Sincronizar voz, movimiento y conteo. Permitir corregir por voz o en pantalla durante el descanso. Ante una molestia o interrupción, pausar y esperar. | Si el coach cuenta diez y la persona indica ocho, registrar ocho sin reiniciar el descanso. Verificar que una pausa mantiene la posición y que el paso del tiempo no reanuda ni sustituye la serie. |
| Audio y avisos | Ajustar música, volumen relativo, descansos y recordatorios por separado. | Elegir origen de la música, comandos para reanudar, horarios de silencio y avisos en pantalla bloqueada. |
| Comida | Revisar la porción y los ingredientes, validar restricciones y guardar una vez. | Foto ambigua, comida fuera de casa, corrección posterior o cálculo incompleto. Separar lo previsto de lo consumido. |
| Cocina compartida | Juntar las porciones de quienes comen juntos y descontar ingredientes disponibles. | Decidir cómo recalcular una compra ya marcada cuando alguien cambia un plato o no estará en casa. |
| Sesión perdida | El coach propone un horario libre de la misma semana. Solo reprograma esa sesión tras la confirmación de la persona, que también puede omitirla. | Verificar que aceptar no duplica la sesión y que omitir o dejar sin respuesta la propuesta no altera la agenda. Conservar el horario habitual. |
| Cierre semanal | El domingo por la tarde se presentan el resumen escrito y narrado por el coach, el plan, el menú y las compras de la semana que empieza el lunes. | Comprobar que texto y voz coinciden tras registrar otra sesión ese domingo. No duplicarla ni contarla para el lunes. |
| Preferencias del menú | Permitir pausar un plato o ingrediente hasta el domingo o excluirlo de forma permanente para ese perfil. | Al pausar el huevo el miércoles, excluirlo hasta el domingo incluso en comidas compartidas. Verificar que al preparar el domingo el menú del lunes ya sea elegible si no hay otras restricciones. La exclusión permanente debe persistir al cambiar de semana. Los demás perfiles pueden seguir recibiéndolo cuando comen por separado. |
| Duración del menú | Permitir elegir una semana, dos semanas o un mes completo con cinco comidas diarias. Presentar la compra general del período y los frescos por semana, con ajustes según la despensa. | Comprobar que se cubran todos los días al cambiar de mes, que los frescos no se sumen dos veces y que cada cantidad disponible en casa se descuente una sola vez. |
| Continuidad | Descargar al inicio videos, conteo por voz y descansos. Sin conexión, continuar la rutina y suspender la conversación en vivo. Al cerrar la app, pausar y ofrecer retomar o reiniciar la serie al volver. | Cortar internet tras la descarga, cerrar en la tercera repetición y verificar las dos opciones al reabrir. Conservar series anteriores y comprobar que dos reconexiones no duplican el progreso. |
| Control del coach | Separar sugerencias, acciones autorizadas y cambios que requieren confirmación. | Acordar qué puede recordar, cómo deshacer cambios, controlar gastos y solicitar la eliminación de datos. |

## Criterio de primera versión propuesto

Comprobar el límite de cinco integrantes por grupo. Con un administrador y tres familiares, se admite a un cuarto familiar. Con los cinco cupos ocupados, no se admite a una sexta persona, incluso si se aceptan dos invitaciones al mismo tiempo o se crea otro hogar dentro del grupo.

Una persona debe poder completar una semana, resolver imprevistos y recibir la siguiente planificación sin perder su historial. Para evaluar los flujos familiares, contemplar dos integrantes de un mismo hogar y un tercero de otra casa. Verificar que las compras y comidas compartidas respeten esa separación y que el tablón familiar muestre las métricas acordadas.
