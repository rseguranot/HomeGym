# Alimentación y compras · E4

La rama `codex/e4-alimentacion` parte de la [demo E3](https://github.com/rseguranot/HomeGym/commit/24e8e348db53a4ecbaf97478dd4ec91b0e8fa66c). Los paquetes locales 0.3.0 se conservan para comparar. El inventario de [pantallas](pantallas.md) enumera la lámina de tres propuestas. No incluir imágenes privadas en el repositorio.

## Contratos de integración

- `loadFood` en [src/integration/food.ts](../src/integration/food.ts) recibe la instantánea de demo o la vista de la cuenta activa. El ámbito se deriva de la semana aceptada y la pertenencia al hogar. La semana tiene 35 turnos. No reconstruirla a partir del cuestionario después de cambiar un desayuno.
- `review` en la apertura del menú significa que falta la porción base. Mostrar los platos sin cantidades de compra hasta que la persona confirme una cantidad. `change({ type: 'portions', portions })` fija la base. `portion` modifica un turno concreto. Los componentes reciben el nuevo estado después de cada operación.
- `period` admite la semana del plan, 14 días desde el mismo lunes o un mes calendario tocado por la semana. Si la semana cruza el cambio de mes se puede elegir cualquiera de los dos. Los ajustes se conservan al regresar al período anterior. La ampliación del menú no cambia el calendario de entrenamiento.
- `replace` exige una alternativa compatible. `exclude` aplica a partir de la fecha seleccionada, hasta el domingo o en forma permanente. `allow` retira esa preferencia. Las restricciones por dieta y alergias se siguen validando. Las preferencias pertenecen a la persona, las porciones y cambios al perfil, hogar, lunes y revisión del plan.
- `draft` crea un borrador del menú. `review` verifica los datos de la ingesta, calcula el total proyectado y entrega la revisión para mostrarla. Solo `confirm` con esa revisión y confirmación explícita cambia el diario. Una corrección requiere el identificador original, el modo `edit` y otra revisión. Un reintento idéntico no suma calorías. Al eliminar se vuelve a calcular el día.
- `saveStock` recibe existencias y compras ya hechas. Cada cantidad se descuenta una vez en el período. Los frescos semanales son el desglose del total general. Si se sustituye un plato, lo comprado sigue disponible y el excedente queda en `leftovers`. Un cambio de hogar mantiene el diario de la persona y utiliza una despensa distinta.
- `deleteFoodProfile` limpia en el dispositivo el diario, las preferencias, los cambios por semana y la despensa vinculada al perfil eliminado. Salir del grupo conserva el historial. El borrado remoto de otras copias desconectadas queda pendiente.
- Si una corrección mueve la ingesta a otro turno, el turno libre admite un nuevo registro. Un segundo intento conserva el mismo identificador. Cambiar el período conserva el plato al que se ajustó cada porción.
- `FoodSource.restrictions` admite ingredientes de intolerancias e indicaciones adicionales del perfil, sin anular la dieta ni las alergias. Los datos deben venir de una fuente de confianza. La captura en el cuestionario sigue pendiente.

## Sesión y privacidad

Al salir, cambiar de hogar o eliminar una cuenta en una pestaña, se invalida el acceso anterior del perfil afectado en otras pestañas del mismo origen. Al cerrar la sesión general se invalidan todas. La comprobación local complementa los permisos del servidor. Los dispositivos distintos y los cambios realizados sin conexión necesitan revalidación remota.

En el laboratorio, la descarga del historial agrega `localMeals` cuando la cuenta activa y la exportación identifican al mismo titular y hay comidas confirmadas. No incorpora despensa, consultas, fotos ni grabaciones. Una cuenta sin membresía activa solo recibe la exportación del servidor. Para recuperar los registros del dispositivo hace falta reingresar con una invitación nueva y la misma cuenta.

Una revisión abierta se vuelve a comprobar al confirmar. Si cambió el menú en otra pestaña se pide una nueva revisión. El diario solo registra lo que se comió. Se puede declarar un plato legítimo aunque esté pausado por gusto. Una alergia o incompatibilidad de dieta sí bloquea el registro incompatible.

## Consultas, avisos y resumen

- `consult(draft, context)` comprueba restricciones, porción, ingredientes y estimación antes de comparar. Solo calcula el margen para adultos con una referencia diaria aportada. Si faltan turnos anteriores, pide aclararlos. El contexto `previousSlotsConfirmed` permite informar que no falta ningún registro. La consulta no guarda comida ni inventa una meta. Para registrarla se muestra la revisión recibida y se confirma de manera explícita.
- `foodReminderInput` conecta las reglas de avisos con los platos vigentes y los turnos registrados. La corrección o el borrado se reflejan al volver a calcular. No pide permisos ni envía notificaciones.
- `weeklyFood` resume en privado los datos confirmados hasta la fecha de corte. Si faltan días se limita a las fechas con datos. No compara platos que quedaron fuera de la vista mensual ni asigna una meta calórica.
- `nextWeek()` prepara una vista previa desde el lunes siguiente al plan aceptado. Mantiene los platos y las porciones ya elegidos en el menú extendido. Para calcular la compra solo lleva el excedente tras reservar lo previsto para las fechas anteriores del período visible. No altera las existencias, el consumo ni la semana activa. El envío automático del resumen y la activación de la semana siguiente siguen pendientes.

## Cocina del hogar

`projectHouseholdFood` es una función interna del servidor. Combina semanas coincidentes y personas autorizadas del mismo hogar, descuenta ausencias y calcula porciones por turno. Devuelve la agenda del titular, las preparaciones que le corresponden y la compra agregada. La función no constituye una ruta pública. El servidor debe obtener por sí mismo las cuentas vigentes y las autorizaciones. Nunca debe aceptar esas decisiones del dispositivo.

## Comprobación local

Desde la raíz con Node y las dependencias instaladas, ejecutar lo siguiente en PowerShell.

```powershell
npm.cmd run typecheck
.\node_modules\.bin\vitest.cmd run tests/food tests/integration/food tests/accounts/household-food.test.ts --no-cache
npm.cmd run build
npm.cmd run test:e2e -- food.spec.ts
```

Los ensayos de navegador usan datos ficticios y un módulo temporal de pruebas. Verifican los adaptadores con IndexedDB y recarga sin conexión, sin abrir el micrófono ni enviar fotos. Mantener separadas estas pruebas de los recorridos de interfaz.

## Límites de la demostración

Las cantidades del catálogo son ficticias. El tiempo y la dificultad de las recetas son orientativos. Las calorías se introducen como estimaciones revisadas para el registro, sin generar metas de adelgazamiento. No usar con información personal real. La cuenta del laboratorio permite ensayar la pertenencia al hogar. El diario y las existencias en este equipo no se comparten automáticamente entre dispositivos. La sincronización real, el análisis de fotos y la conversación por voz dependen de controles posteriores. Ver [motor de menús](../src/food/README.md) para los límites de la cocina compartida y del catálogo.
