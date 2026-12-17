# Entrenamiento E3 · integración técnica

Rama `codex/e3-entrenamiento`, basada en `codex/e2-cuentas`. El controlador está disponible como módulo. La interfaz de entrenamiento espera la elección de una de las [tres propuestas](pantallas.md). La APK de demostración todavía no abre el reproductor.

## Ciclo de vida

- En la demostración, `openWorkout` de `src/integration/workout.ts` recibe la instantánea, perfil, fecha local, identificador de dispositivo, funciones de presentación y aviso de error. Para la web autenticada usar `openAccountWorkout` con la vista verificada de E2. Los cambios de lugar, equipo y duración se pasan en `today`. El plan semanal permanece intacto.
- Abrir solo tras una acción de la persona. En ese gesto crear o reanudar un AudioContext disponible y pasar `music: createMusic(context)` de `src/training/music.ts`. En equipos sin Web Audio se omite la música. Los recuentos hablados requieren voces locales en español latino. Los niveles de voz y música se conservan por perfil y dispositivo.
- El controlador serializa operaciones, persiste en IndexedDB y entrega la sesión a `render`. Consultar `playback(session)` para obtener la fase, posición y velocidad. Con Web Locks se evita abrir dos entrenamientos en el mismo origen. En navegadores sin esa API solo se bloquean aperturas duplicadas en la misma pestaña.
- `command` recibe una orden táctil. `transcript` procesa una transcripción final y un identificador estable que se reutiliza en reintentos. La fuente del micrófono aún está pendiente. Al ocultar la página, la música se detiene y la sesión se pausa. Al cerrar la vista llamar a `close()` antes de soltar el contexto de audio. Al volver se ofrece retomar desde el último punto guardado o reiniciar la serie. El cierre abrupto puede perder el intervalo desde el último guardado.
- `trainingStore.sync` requiere transporte autenticado y confirmación por perfil, rutina, revisión y clave de idempotencia. La prueba usa un receptor simulado. Vincular salida, cambio de usuario y eliminación con el cierre del controlador y la limpieza de datos locales antes de usar perfiles reales.

## Pruebas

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
