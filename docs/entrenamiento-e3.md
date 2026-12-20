# Entrenamiento E3 · integración técnica

Rama `codex/e3-entrenamiento`, basada en `codex/e2-cuentas`. Se eligió la [propuesta A](pantallas.md) con el cuerpo completo y el contador debajo. La demo y el laboratorio usan el mismo reproductor.

## Probar la demo 0.3.0

1. Con una semana aceptada, selecciona un día de entrenamiento. Abre **Entrenamiento** y, si hace falta, **Ajustar solo esta sesión**. Cambia minutos, lugar y equipo antes de empezar. El resto del calendario conserva sus valores.
2. Pulsa **Empezar entrenamiento**. El conteo marca el ritmo y no mide movimientos. **Volumen** ajusta música y voz. El micrófono es opcional. Usa **Pausar** o **Tengo una molestia** para detener la serie. Solo se reanuda con una orden expresa.
3. Sal o cierra la app. Vuelve al mismo perfil y fecha en ese dispositivo, elige **Abrir sesión** y reanuda. En un descanso puedes corregir las repeticiones. Termina la sesión y confirma la valoración para ver el resultado. En **Progreso** aparecen los registros de la semana de este dispositivo.
4. Para ensayar sin internet carga primero la demo web completa o usa la APK local. La cuenta requiere conexión para autenticar y restaurar el plan al recargar. Si pierdes conexión durante una sesión abierta, sigue en el dispositivo y sincroniza el cierre al recuperar acceso. La demo independiente nunca lo envía.

Las referencias de media sentadilla y movilidad de hombros son imágenes fijas de prueba. Para el resto se muestra texto. Falta validar técnica y producir movimiento antes del uso familiar. En equipos sin una voz local compatible se conserva el contador visual. Aún no se utiliza conversación de Bedrock.

## Ciclo de vida

En la versión familiar, declara **Silla estable** en la pregunta sobre objetos en casa. La biblioteca muestra la guía **Sentarse y levantarse de una silla**. Durante una media sentadilla en una sesión habitual en casa, abre **Cambiar ejercicio** y confirma la alternativa. Usa una silla estable, sin ruedas y que no se deslice. El cambio se aplica al bloque actual. [Ejercicios de fuerza del NHS](https://www.nhs.uk/live-well/exercise/strength-exercises/).

- En la demostración, `openWorkout` de `src/integration/workout.ts` recibe la instantánea, perfil, fecha local, identificador de dispositivo, funciones de presentación y aviso de error. Para la web autenticada usar `openAccountWorkout` con la vista verificada de E2. Los cambios de lugar, equipo y duración se pasan en `today`. El plan semanal permanece intacto.
- Usar `beginDeviceWorkout` de `src/integration/device-workout.ts` desde el gesto de inicio. Este adaptador abre el audio, delega según el modo `demo` o `account` y lo libera al cerrar o fallar la apertura. En equipos sin Web Audio se omite la música. Los recuentos hablados requieren voces locales en español latino. Los niveles de voz y música se conservan por perfil y dispositivo.
- El controlador serializa operaciones, persiste en IndexedDB y entrega la sesión a `render`. Consultar `playback(session)` para obtener la fase, posición y velocidad. Con Web Locks se evita abrir dos entrenamientos en el mismo origen. En navegadores sin esa API solo se bloquean aperturas duplicadas en la misma pestaña.
- `command` recibe una orden táctil. `transcript` procesa una transcripción final y un identificador estable. El micrófono requiere un gesto de escucha independiente. La sesión se pausa al ocultar la página. Al cerrar la vista llamar a `close()`. Al volver se puede retomar desde el último punto guardado o reiniciar la serie. El cierre abrupto puede perder el intervalo desde el último guardado.

## Sesiones privadas y sincronización

El adaptador de escucha es opcional. Solo se inicia por petición explícita con `listen()`. Comprueba [la disponibilidad local del idioma](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/available_static) y exige [procesamiento local](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally). La primera propuesta técnica de idioma es `es-MX`, configurable para otras variantes latinas. Cuando falta soporte o el paquete del idioma, conserva los botones y no inicia una captura remota ni instala paquetes. Detiene el reconocimiento al ocultarse la página, cerrar la sesión o finalizar el ejercicio. Las pruebas usan dobles, sin acceso al micrófono. Queda por verificar el soporte en teléfonos reales.

Si el navegador termina la escucha durante el entrenamiento, HomeGym apaga el indicador de micrófono y ofrece activarlo otra vez con un toque. El [ensayo del reproductor](../tests/e2e/player.spec.ts) comprueba el gesto de activación, la pausa sin avance del contador, la reanudación, la corrección de diez a ocho repeticiones durante el descanso y la recuperación del dato al volver a abrir la sesión. También comprueba el fin de escucha y la reactivación. El ensayo inyecta transcripciones de prueba en lugar de usar el micrófono.

El reproductor solo anuncia la escucha activa cuando llega el evento `start` del reconocimiento. Si la comprobación del idioma o el inicio se quedan pendientes durante 30 segundos, cancela el intento. Las confirmaciones tardías se descartan y los controles táctiles siguen disponibles. [Evento de inicio del navegador](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/start_event) · [Pruebas del adaptador](../tests/integration/local-commands.test.ts).

Si falla el guardado durante la sesión, el reproductor interrumpe el reconocimiento local y pide volver a abrir el entrenamiento. La escucha solo puede volver a activarse mediante un gesto en el entrenamiento reabierto. Los ensayos inyectan el fallo tanto al pulsar Pausar como al avanzar el reloj. [Pruebas del controlador](../tests/integration/device-workout.test.ts).

La prueba en Chromium pasó también contra la demo pública de CloudFront. En la tercera repetición, «repetir demostración» detiene la salida del conteo y mantiene el número visible. «Terminar entrenamiento» abre la confirmación y «cancelar» deja la sesión en pausa. Al continuar, el número mostrado y el enviado a la síntesis avanzan juntos a cuatro. Si el navegador indica que falta el idioma local, el micrófono permanece apagado y los controles táctiles siguen disponibles. La prueba sustituye las interfaces de reconocimiento y síntesis. La escucha por micrófono, la salida audible y la mezcla con música se comprueban en dispositivos físicos.

Otro recorrido pasó en Chromium local y en la demo de CloudFront. Usa el grafo Web Audio conectado a una salida de prueba sin altavoces. Con la red cortada, observa una señal musical y comprueba que el volumen de la música pasa de 0,5 a 0,125 durante el conteo hablado. Al pausar, la fuente se detiene, el contador permanece en tres y el volumen configurado vuelve a 0,5. Al reanudar, vuelve la música y el siguiente conteo reduce otra vez el volumen. Guardar y salir detiene la fuente. Se simula el inicio de la voz para comprobar la mezcla sin depender de las voces instaladas.

- El controlador conserva la sesión interrumpida en IndexedDB en el dispositivo original. El transporte de cuentas envía únicamente cierres con valoración final, tanto completos como anticipados. La respuesta debe coincidir en perfil, entrenamiento, revisión y clave de idempotencia. La aplicación reintenta al recuperar internet o visibilidad, al abrir una cuenta y después de un cierre. Los reintentos temporizados empiezan a los 15 segundos y llegan a un máximo de cinco minutos entre intentos.
- La ruta autenticada de cuentas recibe `recordWorkout`. Reconstruye el entrenamiento desde el plan aceptado, comprueba tiempo, equipo y series, y calcula los totales. Un reenvío idéntico devuelve el recibo original. Si esa rutina ya tiene otro cierre aceptado, el servidor devuelve un conflicto identificado. El dispositivo conserva la sesión y el aviso de revisión tras recargar. Las demás sesiones siguen sincronizándose. Los rechazos sin esa confirmación pueden volver a intentarse al reabrir. Los registros son declaraciones de la persona. La validación comprueba coherencia, sin afirmar que se observó el movimiento.
- `workoutHistory` devuelve únicamente los cierres del titular. El perfil conserva su historial al salir y recuperarlo requiere una nueva invitación. El servidor incluye los registros en la exportación y los elimina dentro de la transacción de borrado. El dispositivo que solicita el borrado intenta purgar su propia copia. Falta resolver la limpieza de otros dispositivos, incluidos los que estén desconectados.
- El informe incluye duración, horario, equipo, repeticiones guiadas y corregidas, valoración y comentario privado. Se excluyen grabaciones, transcripciones de órdenes y el registro de eventos. Las correcciones admiten enteros de 0 a 999 y el comentario de cierre admite entre 1 y 320 caracteres. El almacenamiento de la versión actual agrupa los cierres por perfil y cubre la semana activa de E1. Antes de habilitar semanas sucesivas se debe particionar y paginar el historial y preparar su borrado completo.

Para probar la cuenta en el laboratorio, ejecutar `npm.cmd run test:accounts`. La prueba temporal usa el controlador desde el plan aceptado e interrumpe la conexión. Después de recibir el cierre en el servidor, descarta la primera respuesta. Al recargar, la aplicación reenvía la misma clave desde la cola y un segundo contexto de navegador consulta el historial. La [prueba adicional de DynamoDB Local](cuentas.md) repite dos solicitudes simultáneas contra el adaptador de almacenamiento. Estos ensayos usan identidades ficticias. Quedan pendientes los teléfonos físicos y el entorno de AWS con Google.

El mismo recorrido en Chromium y WebKit guarda un segundo cierre en otro dispositivo ficticio y recibe el conflicto del servidor. Al recargar, siguen disponibles el aviso y el cierre local. En Progreso → Línea de tiempo, la entrada «Pendiente de revisión» muestra el tiempo y las repeticiones locales junto con los totales del cierre aceptado para esa rutina, cuando está disponible en el historial. Ambos cierres se conservan por separado y el servidor sigue usando el aceptado para los totales de la cuenta. [Prueba de sincronización](../tests/accounts-mobile/sync.spec.ts).

## Pruebas

Tras compilar, `npm.cmd run test:e2e -- player.spec.ts` verifica la interfaz en Chromium y WebKit con audio simulado. Cubre la reapertura sin internet, pausa por molestia, reducción de 20 a 15 minutos, corrección de 10 a 8, valoración y un solo resultado al recargar. La variable local `HG_CHECK_UI=1` permite obtener capturas de prueba en `private/`. Los errores de contrato o de permisos no causan reintentos periódicos de la misma revisión mientras la cuenta siga montada.

Cuando falla una prueba web de CI, el artefacto `HomeGym-traza-web` conserva hasta tres días el contexto del error y la traza de Playwright. La traza corresponde a datos ficticios de la demo. Tras descomprimir el artefacto, abre el `trace.zip` del caso con `npx.cmd playwright show-trace` para comparar el estado antes y después de la acción que falló.

El ensayo de música con red desactivada usa la fuente y el control de ganancia de Web Audio. Comprueba que se genera una señal, que la voz simulada del conteo atenúa la música y que pausar detiene la fuente y congela las repeticiones. En WebKit, la sonda conserva el `AudioParam` instrumentado durante toda la sesión. El paso web pasó en el perfil iPhone de CI después de ese ajuste. Queda comprobar el sonido y la voz instalada en un teléfono. [Prueba de audio en WebKit](https://github.com/rseguranot/HomeGym/actions/runs/50285945037/job/155103819203).

La lectura local del resumen, las preguntas y las guías libera el control si el motor sigue sin comenzar tras 12 segundos. Si la voz comenzó y el motor queda inactivo sin emitir el evento de fin, la lectura vuelve al estado inicial tras observar dos segundos de inactividad. El resumen escrito permanece disponible y la lectura se puede volver a solicitar con un toque. La prueba del simulador mantiene la red cortada y usa un motor local simulado, incluido un primer intento que queda pendiente. [Prueba de lectura sin red](../tests/simulator/lectura.spec.ts).

La [primera compilación verificada](https://github.com/rseguranot/HomeGym/actions/runs/49956152155) usa el sitio temporal de pruebas. Se comprobó también la pausa con el reloj real de Chromium y WebKit sin audio. Los casos de regresión cubren el reloj del dispositivo atrasado una hora al recuperar la sesión, la pulsación de pausa mientras IndexedDB guarda una repetición y el uso de órdenes táctiles sin depender de `crypto.randomUUID`. Al pausar se invalidan las salidas visuales y de voz que aún no se habían entregado.

```powershell
npm.cmd ci
npx.cmd playwright install chromium webkit
npm.cmd run build
npm.cmd test -- tests/training tests/integration
./node_modules/.bin/playwright.cmd test tests/e2e/training.spec.ts --workers=2
node scripts/render-music.mjs
```

El sitio efímero de prueba usa el mismo generador de service worker que la aplicación. Se apaga el servidor, se corta la red y se recarga tras la tercera repetición. Se comprueba pausa por molestia, continuación, corrección de diez a ocho, cierre doble, separación de perfiles y reintento de envío. El reloj se adelanta de forma determinista. En Chromium se mide la señal de audio sin altavoces. WebKit para Windows sin Web Audio comprueba la continuidad en silencio. Falta escuchar y medir la sincronía en teléfonos físicos.

## Referencia musical privada

La base original de ocho compases se sintetiza localmente. El ritmo se puede reducir de 120 a 90 o 60 pulsos por minuto. La referencia a 120 se guardó en S3 con acceso público bloqueado. Las grabaciones y las imágenes quedan fuera de Git. El renderizado puede cambiar entre motores.

```powershell
$account = aws sts get-caller-identity --profile personal --query Account --output text
if ($LASTEXITCODE -ne 0 -or $account -notmatch '^\d{12}$') { throw 'Revisar perfil personal' }
$buckets = @(aws s3api list-buckets --profile personal --query "Buckets[?starts_with(Name, 'homegym-visuals-')].Name" --output json | ConvertFrom-Json | ForEach-Object { $_ })
if ($LASTEXITCODE -ne 0 -or $buckets.Count -ne 1) { throw 'Verificar bucket' }
$path = 'private/music/training-120-a50abbdce4c3.wav'
New-Item -ItemType Directory -Path 'private/music' -Force | Out-Null
if (!(Test-Path -LiteralPath $path)) {
  aws s3api get-object --profile personal --region us-east-1 --expected-bucket-owner $account --bucket $buckets[0] --key 'musica/entrenamiento/training-120-a50abbdce4c3.wav' $path | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'No se recuperó el audio' }
}
if ((Get-FileHash -LiteralPath $path).Hash -ne 'A50ABBDCE4C36DF5DF3D77BF5592E9D0B56374FF767AAEFCC014D8B545CA3394') { throw 'Revisar la copia' }
```
