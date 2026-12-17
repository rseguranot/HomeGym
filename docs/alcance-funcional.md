# Alcance funcional antes de programar

**Fuera de la primera versión.** Se posponen la creación manual de rutinas y el seguimiento del sueño, la hidratación y el nivel de energía.

Se prioriza definir el recorrido completo. La prueba de una serie en el teléfono y la construcción de una app instalable quedan para después del análisis. El [documento principal](../README.md) reúne las decisiones confirmadas. Las soluciones de esta tabla son propuestas abiertas.

## Una semana de uso

En preferencias, alternar entre libras y kilogramos sin crear mediciones nuevas, comprobar que el modo automático sigue al teléfono y verificar que cambiar la foto de perfil no afecta las fotos privadas de progreso.

En Progreso, comprobar que la línea de tiempo permita consultar desde el primer registro hasta el más reciente y que cambiar el período de las gráficas conserve el historial.

**Propuesta para Alimentación.** Mostrar las cinco comidas con imagen y accesos para cambiar el plato, registrar el consumo y consultar las compras. Al abrir una receta, mostrar ingredientes, cantidades, calorías estimadas y pasos. El tiempo de preparación y la dificultad están confirmados como datos opcionales dentro de cada receta.

En Familia, comprobar que se pueda reaccionar a una medalla y dejar un mensaje de ánimo. Verificar que las interacciones solo sean visibles dentro del grupo y respeten la privacidad del logro original.

En Entrenamiento, abrir una demostración de la biblioteca sin iniciar ni registrar una sesión. Pedir al coach una rutina de piernas de veinte minutos sin equipo y comprobar que respeta el tiempo, las limitaciones del perfil y el resto del calendario.

En el primer ingreso, comprobar que Leo o Sofía da la bienvenida y guía el cuestionario. Verificar que la persona pueda completarlo en pantalla sin habilitar el micrófono o responder por voz.

| Momento | Propuesta | Caso que hay que resolver |
| --- | --- | --- |
| Acceso | Solo el propietario habilita creadores de grupos. Cada administrador familiar invita directamente a miembros de su grupo sin aprobación adicional. Los miembros entran con Google y no pueden crear grupos ni extender invitaciones. | Comprobar que una invitación de miembro no otorga permisos de administrador ni acceso a otra familia. |
| Recuperación con otra cuenta de Google | Verificar la identidad y obtener autorización del propietario de HomeGym antes de vincular el perfil al nuevo correo. | Definir el método de verificación. Comprobar que se conserva el historial sin duplicar el perfil ni ocupar otro cupo y que la cuenta anterior pierde acceso. |
| Salida y regreso | El miembro que sale libera su cupo y pierde el acceso. Una nueva invitación con la misma cuenta de Google permite recuperar su historial. | Probar que el enlace anterior no funciona y que el regreso recupera los registros previos una sola vez, sin duplicar el perfil. |
| Cuestionario | Acceso desde los 15 años. Para adolescentes de 15 a 17, adaptar el coach sin metas automáticas de adelgazamiento y mostrar solo su actividad en el tablón. | Verificar que el peso y sus variaciones no aparezcan en las vistas familiares de adolescentes. Definir el acompañamiento. |
| Primer plan | Mostrar una pregunta por pantalla con barra de progreso. Permitir retomar el cuestionario. Presentar el análisis personalizado y el primer plan semanal antes de confirmar. | Salir a mitad del cuestionario y volver al mismo punto sin perder respuestas. Falta definir la zona horaria durante viajes. |
| Revisión inicial | Ofrecer «Aceptar mi plan», «Hacer ajustes» y «Hablar con mi coach». | Cambiar un horario en pantalla y un desayuno por conversación. Comprobar que ambos cambios se conservan, el resto queda igual y el plan solo se activa al aceptarlo. |
| Hoy | Confirmada la adaptación al tiempo, lugar y equipo disponibles solo para ese día. Conservar el objetivo y sustituir los ejercicios incompatibles. Queda por definir la adaptación al ruido. | Si una sesión de 30 minutos se adapta a 15, comprobar que los bloques y descansos caben en 15 minutos y que la siguiente sesión conserva su duración prevista. |
| Sesión | Sincronizar voz, movimiento y conteo. Permitir corregir por voz o en pantalla durante el descanso. Ante una molestia o interrupción, pausar y esperar. | Si el coach cuenta diez y la persona indica ocho, registrar ocho sin reiniciar el descanso. Verificar que una pausa mantiene la posición y que el paso del tiempo no reanuda ni sustituye la serie. |
| Control de la sesión | Continuar, repetir la demostración, cambiar de ejercicio, ampliar el descanso o terminar por voz o en pantalla. | Pedir la demostración en la tercera repetición y comprobar que el contador no avanza. Cancelar el cierre y verificar que la sesión sigue en pausa. Probar los controles táctiles sin conexión. |
| Audio y avisos | Descargar pistas instrumentales propias desde S3 privado junto con la rutina. Ajustar música, volumen relativo, descansos y recordatorios por separado. | Comprobar que la música sigue sin internet y baja al hablar el coach. Definir horarios de silencio y avisos en pantalla bloqueada. |
| Comida | Revisar la porción y los ingredientes, validar restricciones y guardar una vez. Ante una foto ambigua, pedir confirmación de la porción. Permitir editar o eliminar lo registrado. | Comprobar que sin confirmar no se modifica el total del día. Al corregir, recalcular el total y ajustar sugerencias pendientes una sola vez. Separar lo previsto de lo consumido. |
| Iniciativa del coach | Señalar durante el día patrones de alimentación o entrenamiento en privado, con lenguaje cercano y una propuesta concreta. | Distinguir entre una sesión sin registro y una omitida. Si la persona ha repetido sesiones cortas por falta de tiempo, proponer una versión breve sin cambiar su horario habitual. Verificar que el aviso llega con la aplicación cerrada y que al abrirlo se accede a la conversación privada. |
| Comentario semanal privado | Reconocer logros, señalar desvíos concretos y proponer un cambio según las circunstancias de la persona. | Con dos días de comidas registradas, limitar el comentario a esos días. Si se corrigió una comida, usar el valor actualizado. Evitar recetar ejercicio para compensar comidas. |
| Cocina compartida | Juntar las porciones de quienes comen juntos y descontar ingredientes disponibles. | Decidir cómo recalcular una compra ya marcada cuando alguien cambia un plato o no estará en casa. |
| Cierre de sesión | Preguntar cómo se sintió la persona y si la rutina fue fácil, adecuada o muy difícil. Adaptar las próximas sesiones según su meta, plazo, tiempo disponible y constancia. | Comparar dos sesiones incompletas. Si faltó tiempo y el esfuerzo fue adecuado, proponer una versión más corta. Si hubo tiempo y resultó muy difícil, proponer menor dificultad. Mantener el horario y el objetivo. |
| Sesión perdida | El coach propone un horario libre de la misma semana. Solo reprograma esa sesión tras la confirmación de la persona, que también puede omitirla. | Verificar que aceptar no duplica la sesión y que omitir o dejar sin respuesta la propuesta no altera la agenda. Conservar el horario habitual. |
| Cierre semanal | El domingo por la tarde se presentan el resumen escrito y narrado por el coach, el plan, el menú y las compras de la semana que empieza el lunes. | Comprobar que texto y voz coinciden tras registrar otra sesión ese domingo. No duplicarla ni contarla para el lunes. |
| Preferencias del menú | Permitir pausar un plato o ingrediente hasta el domingo o excluirlo de forma permanente para ese perfil. | Al pausar el huevo el miércoles, excluirlo hasta el domingo incluso en comidas compartidas. Verificar que al preparar el domingo el menú del lunes ya sea elegible si no hay otras restricciones. La exclusión permanente debe persistir al cambiar de semana. Los demás perfiles pueden seguir recibiéndolo cuando comen por separado. |
| Duración del menú | Permitir elegir una semana, dos semanas o un mes completo con cinco comidas diarias. Presentar la compra general del período y los frescos por semana, con ajustes según la despensa. | Comprobar que se cubran todos los días al cambiar de mes, que los frescos no se sumen dos veces y que cada cantidad disponible en casa se descuente una sola vez. |
| Continuidad | Descargar al inicio videos, conteo por voz y descansos. Sin conexión, continuar la rutina y suspender la conversación en vivo. Al cerrar la app, pausar y ofrecer retomar o reiniciar la serie al volver. | Cortar internet tras la descarga, cerrar en la tercera repetición y verificar las dos opciones al reabrir. Conservar series anteriores y comprobar que dos reconexiones no duplican el progreso. |
| Memoria personal | Guardar resúmenes relevantes por perfil y permitir consultar, corregir y borrar recuerdos. | Comprobar que se usa la versión corregida, que un recuerdo borrado no reaparece al resumir, que «solo hoy» caduca y que otro familiar no recibe esos recuerdos. Definir el plazo de conservación. |
| Gasto de IA | Panel exclusivo del propietario con límites mensuales por familia y para toda la aplicación, alerta al 80 % y pausa de conversaciones al 100 %. | Probar con dos familias y solicitudes simultáneas. Al agotar su límite, una familia conserva sus planes y la otra puede seguir conversando mientras quede presupuesto general. Definir qué ocurre con fotos y planes nuevos. |
| Control del coach | Separar sugerencias, acciones autorizadas y cambios que requieren confirmación. | Acordar cómo deshacer cambios y solicitar la eliminación de datos. |

## Criterio de primera versión propuesto

Verificar que los avisos de peso semanal y de medidas y fotos mensuales sean opcionales. Probar un aumento semanal con tendencia mensual estable y un registro sin semana anterior. El coach debe distinguir ambos casos y evitar inventar explicaciones o atribuir el cambio a una comida.

En progreso físico, comprobar que cada medida tenga su propia gráfica y que los días sin registro no aparezcan como valores de cero. Comparar dos fotos por fecha y verificar que ningún otro perfil, incluido el administrador familiar, pueda verlas. Usar datos ficticios en las pruebas.

Comprobar que la descarga incluye solo el historial de quien la solicita. Verificar que salir del grupo permite recuperar el historial con otra invitación y que eliminar definitivamente la cuenta impide restaurarlo. Quedan por definir el formato de descarga y el proceso de confirmación del borrado.

Comprobar el límite de cinco integrantes por grupo. Con un administrador y tres familiares, se admite a un cuarto familiar. Con los cinco cupos ocupados, no se admite a una sexta persona, incluso si se aceptan dos invitaciones al mismo tiempo o se crea otro hogar dentro del grupo.

Una persona debe poder completar una semana, resolver imprevistos y recibir la siguiente planificación sin perder su historial. Para evaluar los flujos familiares, contemplar dos integrantes de un mismo hogar y un tercero de otra casa. Verificar que las compras y comidas compartidas respeten esa separación y que el tablón familiar muestre las métricas acordadas.
