# E5 · Gasto y memoria del coach

Módulo de servidor en TypeScript. Usa [Store](../../server/port.ts) y no realiza llamadas de IA, red o AWS. Las pruebas usan [memoryStore](../../server/store.ts). Desde la raíz ejecutar `npm.cmd test -- tests/coach` y `npm.cmd run typecheck`. La primera integración se limita al [laboratorio de cuentas](../../docs/simulador.md) con proveedor de texto simulado. No hay acceso del coach de prueba desde la Lambda ni desde la APK.

## Primer bloque integrado

- `server/lab.ts` acepta únicamente solicitudes locales de la sesión de prueba en `POST /coach`. `server/coach-command.ts` limita el cuerpo a consultar estado, preguntar, administrar recuerdos o ajustar los límites de prueba. `server/lab-coach.ts` comprueba el perfil y la familia en la transacción y aplica la configuración local al crear un grupo.
- `server/demo-coach.ts` simula una respuesta de Leo o Sofía sobre la semana aceptada. Puede adaptar la extensión de la respuesta según los recuerdos. La consulta queda identificada por un resumen criptográfico del perfil, familia e identificador de solicitud. Repetir una solicitud ya procesada devuelve un aviso y evita otro consumo. El servidor no conserva la conversación.
- Se simulan 100 microdólares por pregunta y topes mensuales de 1000 por familia y 2000 en total. Equivalen a 10 y 20 consultas respectivamente. Son valores ficticios para probar los cortes. La aplicación no llama a un proveedor externo. El calendario de ejemplo y las notas diarias usan America/Santo_Domingo. La liquidación ficticia se completa dentro de la transacción. Las llamadas externas futuras deberán separarse de las transacciones que admiten reintento.
- La memoria sigue disponible durante la pausa de consultas. El laboratorio usa un almacén volátil y las sesiones del navegador son locales. El envío real de notificaciones, la conciliación de cobros externos, la zona horaria por cuenta y la persistencia de producción siguen pendientes.

## Probar el presupuesto del propietario

1. En el [laboratorio de cuentas](../../docs/simulador.md#probar-el-coach-con-cuentas-de-laboratorio), entrar con Alex, crear el grupo y aceptar el plan de ejemplo. Abrir el coach y desplegar **Presupuesto del coach**. El panel carga el total general y una fila por familia con consumo, límite, saldo disponible y reservas. La familia de Alex aparece seleccionada inicialmente. Los administradores familiares y los demás integrantes reciben únicamente la disponibilidad de las consultas.
2. En un laboratorio recién iniciado, dejar el límite general en 2000 y cambiar el familiar a 500 microdólares ficticios. Pulsar **Guardar límites**. Se admiten cero y múltiplos enteros de 100 para que el saldo alcance para consultas completas.
3. Hacer cuatro preguntas. El aviso del 80 % se ve incluso con el panel cerrado. La quinta respuesta sigue disponible y deja en pausa al grupo al alcanzar el 100 %. Un segundo grupo con saldo puede seguir preguntando. Con el límite general agotado se pausan todos los grupos. El plan y la memoria siguen disponibles.
4. Subir el límite familiar y comprobar que se conserva el consumo. Cero pausa de inmediato el ámbito correspondiente. Tras cambios en otra sesión, usar **Actualizar presupuesto** o **Actualizar disponibilidad**. Reiniciar el servidor borra el estado de prueba.
5. Abrir el presupuesto de la misma familia en dos sesiones del propietario. Cambiar ambos límites en la segunda y dejar el formulario abierto. Guardar primero un cambio familiar en la primera. Al guardar el borrador anterior en la segunda, debe aparecer **El presupuesto cambió** y retirarse las filas. Pulsar **Actualizar**, abrir **Presupuesto del coach** y comprobar que se conservan el límite general, el cambio de la primera sesión y el saldo de la otra familia. Ver la [prueba con dos sesiones del propietario](../../tests/accounts-mobile/coach.spec.ts).
6. Ejecutar `npm.cmd run test:accounts -- coach.spec.ts` para simular la pérdida de respuesta al pausar Ceibas. El panel consulta los saldos de esa misma familia y confirma el mes y ambos límites antes de mostrar **Límites guardados**. Si la comprobación falla, pulsar **Actualizar** y volver a abrir el presupuesto. El guardado nunca se repite automáticamente. El ensayo verifica que Robles conserva sus diez consultas y que la pausa de Ceibas no consume saldo.

La respuesta del propietario incluye `budget` con `period`, `global` y `family`. Cada saldo contiene `limit`, `spent`, `held`, `available` y `threshold` (80, 100 o `null`). El aviso se calcula con el gasto confirmado y el límite vigente. Consultar el panel no retira avisos de `takeAlerts`.

El comando `setBudget` envía los dos límites nuevos en `global` y `family`. Los campos `period`, `expectedGlobal` y `expectedFamily` describen el formulario que se revisó. El servidor usa su reloj UTC. Con el comando administrativo `budgetStatus` el propietario puede consultar los límites de otra familia del laboratorio. La respuesta incluye el nombre, identificador y saldo de cada familia vigente en el mismo período UTC. El identificador seleccionado solo cambia el presupuesto que se muestra o edita. El plan, los recuerdos y la disponibilidad de conversación siguen siendo los de la sesión del propietario. `setBudget` usa la familia de la sesión si se omite `familyId`. Si cambió el mes o alguno de los límites, devuelve 409 sin sobrescribir datos. Ambos cambios se guardan en una sola transacción y rigen los meses siguientes hasta otra edición. Al abrir el panel, `budgetStatus` carga las filas. Cambiar de fila mantiene el borrador del límite general y descarta el del grupo anterior. Guardar envía el `familyId` de la fila marcada y el límite previo de esa familia. Si desaparece el grupo o cambian los permisos, el panel retira los saldos. Estas operaciones solo se ejecutan en el laboratorio con gasto ficticio.

## Contrato de confianza

El servidor verifica la identidad y resuelve una cuenta activa antes de cada operación. El módulo usa `snapshot.profile.id` y `familyId` de esa cuenta para toda consulta y recuerdo del coach. `familyId` solo puede llegar en las dos operaciones administrativas y se valida contra los grupos vigentes. El rol, la identidad, el reloj, los importes de reserva o consumo y `ownerSub` proceden del servidor. La administración exige que `access.identity.sub` coincida con el propietario configurado. El administrador familiar no obtiene esos permisos.

Las funciones abren transacciones propias. Evitar envolverlas en otro `Store.run` o invocar proveedores desde una transacción que pueda repetirse. La comprobación de membresía anterior debe mantenerse vigente hasta autorizar la operación. Al conectar las rutas, revisar la posible salida o baja de la cuenta durante una solicitud.

## Presupuesto

Crear `const budget = coachBudget(store)`. Para pruebas se puede inyectar un reloj que devuelve milisegundos desde la época Unix. Las cantidades se expresan en microdólares enteros. El mes contable es UTC. El saldo disponible descuenta las reservas abiertas de todos los meses hasta que se cierran. El gasto confirmado se registra en el mes de la reserva.

| Operación | Resultado |
| --- | --- |
| `setLimit(access, 'global', amount)` y `setLimit(access, { familyId }, amount)` | Fija el límite del mes y de los siguientes hasta que se cambie. Si falta un límite o vale cero se bloquean nuevas conversaciones. Bajar el tope conserva los cargos y compromisos anteriores. |
| `usage(access, familyId)` | Consulta el mes actual y los dos ámbitos. `spent` es el gasto confirmado, `held` lo reservado y `available` el saldo libre. |
| `availability(account)` | Informa si queda saldo general y familiar para texto y voz. Los planes guardados siguen disponibles. Consultar el estado no reserva dinero. |
| `reserve(account, { id, channel, maximum })` | Bloquea el máximo simultáneamente en ambos ámbitos o lo deniega sin afectar los saldos. El canal admite `text` y `voice`. Solo `start === true` permite iniciar una llamada. |
| `settle(id, actual)` | Liquida el gasto real en el mes de la reserva y devuelve la diferencia a ambos saldos. Rechaza superar el máximo. |
| `release(id)` | Libera ambos saldos si se confirmó que no hubo gasto. Tanto la liberación como el cierre son operaciones internas del servidor. |
| `takeAlerts(access, familyId, period?)` | Retira atómicamente avisos pendientes del propietario para la familia y el ámbito general. El mes opcional usa `AAAA-MM` y permite recoger cierres tardíos. |
| `pendingAlerts(access, familyId, period?)` | Lee los avisos pendientes del propietario sin retirarlos. Un reintento devuelve los mismos identificadores mientras sigan pendientes. |
| `acknowledgeAlert(access, familyId, period, alertId)` | Confirma un aviso de la familia indicada o del ámbito general, en el mes exacto de la entrega. La misma confirmación repetida devuelve `changed: false`. |

Generar un identificador global por intento lógico, por ejemplo un UUID, y conservarlo durante los reintentos. Una respuesta repetida nunca vuelve a autorizar la llamada. Cambiar perfil, grupo, canal o máximo con el mismo identificador produce un conflicto. Un nuevo intento después de una denegación requiere otro identificador. Repetir la misma liquidación o liberación devuelve `changed: false`. Los resultados incompatibles se rechazan.

El máximo debe cubrir toda la solicitud, incluidos los límites efectivos de salida y tiempo de voz. Para voz prolongada, reservar previamente cada segmento acotado. Si se desconoce el costo tras una interrupción, conservar la reserva y conciliarla con el proveedor. No liberar automáticamente una llamada que pueda haberse cobrado. La conciliación con un recibo del proveedor, el cálculo de tarifas reales y la retención de comprobantes siguen pendientes. Para iniciar el piloto, inicializa los límites global y familiar en un almacén sin filas de presupuesto previas. Una configuración anterior con límites y sin contadores de reservas requiere revisión antes de abrir nuevas consultas. Los registros de solicitud contienen identificadores y cantidades, sin mensajes.

Los avisos se generan al alcanzar o superar el 80 % del gasto confirmado en cada ámbito y mes. Una reserva puede agotar temporalmente el saldo sin producir un aviso. Para integrar un canal externo, leer con `pendingAlerts`, usar `alert.id` como clave de idempotencia en el canal y confirmar solo después de una recepción verificable. El aviso permanece pendiente si se interrumpe el envío. `takeAlerts` retira al leer y se conserva para sus consumidores actuales. Falta conectar un canal capaz de confirmar y deduplicar, y elegir cómo enumerar los ámbitos y los períodos que se deben revisar. El límite general y los familiares se aplican a texto y voz. Sigue abierta la política de fotos y planes nuevos.

## Memoria privada

Crear `const memory = coachMemory(store, account, timeZone)` con una zona IANA verificada del perfil. El cuarto argumento opcional es el reloj de pruebas. La memoria sigue al identificador estable del perfil. No existe un método de lectura por familia.

| Operación | Resultado |
| --- | --- |
| `view()` | Devuelve `{ revision, entries }` con los resúmenes vigentes. |
| `add(revision, text, scope)` | Guarda una nota breve ya resumida. El alcance explícito es `profile` o `today`. |
| `correct(revision, id, text)` | Modifica la nota existente conservando su vencimiento. |
| `remove(revision, id)` | Elimina la nota y su texto. |
| `summary()` | Reconstruye el contexto con las notas vigentes más recientes, sin fragmentar una nota ni recuperar versiones antiguas. |
| `eraseProfileMemory(tx, profileId)` | Elimina la memoria completa dentro de la transacción de baja definitiva de E2. Salir de la familia conserva la memoria. |
| `exportProfileMemory(tx, profileId, now)` | La descarga de E2 incluye las notas propias vigentes. Omite las temporales vencidas y las de otros perfiles. |

Usar la revisión devuelta por la última lectura o edición. Ante un conflicto, consultar de nuevo antes de decidir qué conservar. No reinsertar automáticamente una nota anterior. El módulo no genera resúmenes a partir de conversaciones ni decide qué recordar.

Se proponen 64 notas por perfil, 320 caracteres por nota y 1600 por contexto, contando puntos de código Unicode. Las notas de hoy caducan al cambiar la fecha en la zona original y se retiran en la siguiente operación. Falta definir la retención general y el borrado físico en ausencia de actividad. No incorporar datos reales hasta integrar los controles de cuenta y privacidad.
