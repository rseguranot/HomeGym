# Avisos locales · E5

La entrada pública es [index.ts](index.ts). Las funciones calculan datos en memoria. El adaptador aporta la hora local, las preferencias y los avisos pendientes. También se encarga de persistir el resultado y de entregarlo cuando haya permiso.

## Integración

Usar el `Snapshot` de E1 y las entradas confirmadas del diario personal. Este ejemplo usa una fecha ficticia y activa dos franjas de comida.

```ts
import { planReminders, reconcileReminders, type ReminderInput } from './reminders'

const input: ReminderInput = {
  snapshot,
  now: { date: '2026-12-16', time: '07:00' },
  enabled: true,
  nextWeekReady: true,
  sundayTime: '17:30',
  quietHours: { start: '22:00', end: '07:00' },
  mealTimes: { Desayuno: '08:00', Cena: '19:45' },
  confirmedMeals: diary.entries,
  deliveredKeys,
}

const expected = planReminders(input)
const { cancel, schedule, next } = reconcileReminders(input, pending)
```

- `planReminders` calcula la lista completa de este perfil, ordenada desde el minuto actual inclusive. Solo considera `snapshot.active`. Indicar `enabled: false` al retirar el permiso.
- `reconcileReminders` compara la lista con los avisos pendientes. Retirar primero las claves de `cancel` y después programar los elementos de `schedule`. Una corrección del plato puede reemplazar el contenido bajo la misma clave. Tras aplicar los cambios, guardar `next` únicamente para ese perfil y conservar los demás. Repetir con `next` y la misma entrada produce dos listas de cambios vacías.
- Recalcular después de aceptar o modificar el plan, confirmar o retirar un consumo, cambiar las preferencias o recibir el plan siguiente. Pasar en `deliveredKeys` las claves ya entregadas para evitar repeticiones en el mismo minuto.

## Reglas

Cada sesión tiene un aviso 15 minutos antes de empezar, aunque caiga el día anterior. Moverla cambia su clave y retira la hora antigua. Una revisión sin cambios de agenda conserva las claves.

Activar `nextWeekReady` cuando esté preparado el plan que comienza el lunes siguiente a la semana activa. El aviso se programa ese domingo a las 17:00 salvo que se indique otra hora. El motor descarta los avisos cuya hora ya pasó.

Las comidas quedan desactivadas si se omite `mealTimes`. Las claves de esa opción son los nombres de las franjas de E1. El título del aviso identifica la franja y el cuerpo contiene el plato sugerido. Una entrada confirmada para el mismo perfil, fecha y franja cancela el aviso, aunque el plato haya sido otro. Mantener las consultas y los borradores fuera de `confirmedMeals`.

**Fotos mensuales** es una preferencia opcional y empieza apagada. El primer domingo del mes a las 09:30, HomeGym puede mostrar un aviso si el perfil adulto tiene un plan activo y la lista de sus fotos confirmadas se pudo verificar. Una foto propia del mismo mes cancela el aviso. La consulta usa fechas, y el aviso de Android solo muestra «HomeGym» y «Revisa tu progreso mensual.». El laboratorio de fotos puede comprobar el flujo con cuentas sintéticas. En la demo, las fechas corresponden a la galería ficticia. Las cuentas solo ofrecen el control si tienen disponible la galería privada.

Las fechas usan `YYYY-MM-DD` y las horas `HH:mm` locales. Resolver la zona horaria del perfil y los cambios de horario de verano al convertir los avisos en instantes de entrega.

`quietHours` guarda un solo intervalo local por perfil. El silencio empieza en `start` y termina justo antes de `end`. Puede cruzar medianoche y requiere horas distintas. El planificador omite los avisos dentro del intervalo, incluidos los avisos de entrenamiento que caen el día anterior. Al guardar otro intervalo, la conciliación retira los pendientes que queden dentro del silencio. Sin este campo se conservan los horarios habituales. En Mis recordatorios → Horas de silencio, la fila desplegable muestra el intervalo guardado. Al activar el silencio por primera vez se propone 10:00 PM – 7:00 AM. Guardar avisos aplica los cambios. Si ambos extremos coinciden se indica el error y se impide guardar.

El reloj del cuestionario, los ajustes de entrenamiento y los recordatorios usan hora, minutos y AM/PM. La medianoche se presenta como 12:00 AM y el mediodía como 12:00 PM. El contrato y el almacenamiento mantienen `HH:mm` en hora local.

Para probar desde la raíz del proyecto, ejecutar `npx.cmd vitest run tests/reminders`.

## Android desde 0.7.0

La demo nativa ofrece «Avisos con la app cerrada» al guardar Mis recordatorios. El permiso se solicita por acción explícita. Sin permiso se mantienen los avisos internos. El simulador web usa solo los avisos internos. El [adaptador](android.ts) usa [Capacitor Local Notifications](https://capacitorjs.com/docs/apis/local-notifications) con alarmas inexactas y reserva los identificadores 41000 a 41999. Evita incluir nombres, platos o datos corporales en los avisos del sistema. El reloj del teléfono define la hora y Android puede retrasar la entrega. No se solicita acceso a alarmas exactas.

El alcance es el plan activo descargado en el teléfono. Al guardar cambios, confirmar una comida o regresar se concilian los próximos avisos. Al salir se retiran los programados y visibles de este rango. El cambio de zona horaria sin volver a abrir la app, el reinicio, las restricciones de batería, el cierre forzado y los permisos revocados requieren prueba física.

Si una cuenta pierde la respuesta de un guardado de horarios, HomeGym consulta los recordatorios de ese titular sin repetir la escritura. Cierra el formulario y aplica el permiso local de Android solo cuando la revisión inmediata y todas las preferencias coinciden. Si cambió la cuenta o llegó otra edición, el guardado queda sin confirmar. Apagar los avisos locales del teléfono sigue funcionando con la red interrumpida.

Si también falla la comprobación, cerrar el diálogo y pulsar **Volver a consultar mis recordatorios**. La aplicación cancela la lectura anterior al guardado para impedir que una respuesta atrasada oculte el reintento. Consultar de nuevo solo lee la cuenta. Abrir **Mis recordatorios** para ver el horario vigente. Ver el [ensayo con dos sesiones](../../tests/accounts-mobile/reminders.spec.ts) y las [pruebas del permiso local](../../tests/ui/native-reminders.test.tsx).

Cuando vuelve la red con HomeGym abierto, se consultan los horarios vigentes del titular. Una lectura iniciada antes de reconectar se cancela y sus resultados se descartan. Los eventos repetidos comparten la lectura pendiente. Si la red cae otra vez, la siguiente reconexión sustituye la consulta anterior aunque todavía esté abierta. El formulario abierto conserva su borrador y su revisión original. Al volver a abrirlo se muestran los horarios comprobados.

Al reconectar se vuelven a consultar también las fechas de las fotos y la bitácora si el titular tiene activados esos avisos. Mientras se comprueban los datos, se suspenden los avisos correspondientes a esas lecturas. Con los datos vigentes se retiran los avisos ya atendidos y se conservan los que siguen pendientes. El cierre semanal conserva su programación.

La programación nativa incluye los límites del silencio en minutos locales. Cuando cambia el intervalo, HomeGym reemplaza los avisos pendientes que conserven el anterior. El receptor comprueba la hora local al entregar, también si Android retrasa el aviso. La sincronización de Android prepara esta comprobación para la versión fijada de Capacitor Local Notifications. Solo se aplica al rango de HomeGym y no añade permisos. En Android 16 se verificó la supresión al adelantar el reloj. Queda repetirla en un teléfono físico bloqueado con el reloj normal.

Prueba con un perfil ficticio. Programa una comida unos minutos más tarde, acepta el permiso, vuelve al inicio del teléfono y espera el aviso sin conexión. Repite con una comida confirmada antes de su hora y con cierre de sesión. Comprueba que esos dos últimos avisos no se entregan. Rechaza el permiso y verifica que siguen disponibles los recordatorios internos.
