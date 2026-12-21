# HomeGym en Android · Operación local

Usar PowerShell desde la raíz del proyecto en Windows. Los dos scripts trabajan con archivos ya compilados. No instalan dependencias, aceptan licencias, crean una clave de distribución ni publican la APK. El integrador prepara la web y la base nativa de la misma versión. Usar datos ficticios y mantener todas las APK y fotos fuera de Git.

| Uso | Identificador | Entrada | Salida |
| --- | --- | --- | --- |
| Prueba local con fotos | `com.rseguranot.homegym.debug` | `private/ci/app-debug.apk`, `SHA256SUMS` y `dist/` | `private/HomeGym-debug.apk` |
| Distribución privada | `com.rseguranot.homegym` | `android/app/build/outputs/apk/release/app-release-unsigned.apk` y `dist/` | `private/HomeGym-<versión>-release.apk` |

La APK de prueba y la privada se instalan por separado. La base de CI y la copia local de depuración comparten identificador, pero pueden tener certificados distintos. Conservar la identidad de cada instalación y evitar desinstalar para resolver un conflicto de firma. La variante de distribución tampoco activa las cuentas reales por sí sola.

## 1. Revisar el equipo y las versiones

```powershell
$estado = .\scripts\android-verificar.ps1
$estado | Format-List
$estado.Faltantes
```

La inspección valida `versionName`, `versionCode`, la versión de `package.json` y las dos entradas raíz de `package-lock.json`. Comprueba el identificador de Capacitor y el sufijo de depuración. Antes de una actualización, añadir `-CodigoAnterior 4` si la última versión de ese mismo canal usaba el código 4. Usar el número real de la entrega anterior. El script exige un aumento cuando se proporciona. Para una primera entrega se puede omitir. Revisar también que la versión visible aumente según el [contrato de actualizaciones](actualizaciones-android.md).

El diagnóstico enumera faltantes de los dos recorridos. `IndiceWebCoincide` compara solo el HTML de entrada de `dist` con el de Capacitor. Una diferencia indica que hace falta sincronizar para compilar desde Android. El empaquetador de depuración sustituye la web de CI directamente.

- PowerShell 7.2 o superior, JDK 21 con JShell en `%LOCALAPPDATA%\HomeGym\jdk-21`, Node y paquetes del proyecto según la [guía de compilación](compilacion-pruebas.md). Para verificar y firmar la versión privada también se admite `JAVA_HOME` cuando falta el JDK local.
- La inspección de la firma y del manifiesto binario usa `apksig` 8.13.0 de la caché de Gradle o de `%LOCALAPPDATA%\HomeGym\apk-tools`. El empaquetado de pruebas requiere también `zipflinger` 8.13.0 y `annotations` 31.13.0. Se validan las sumas fijadas en los scripts antes de usarlos. Si faltan, revisar la caché de la compilación nativa o recuperar los JAR de Google Maven mediante el procedimiento autorizado.
- La vía nativa usa `ANDROID_HOME`, después `ANDROID_SDK_ROOT` y finalmente `%LOCALAPPDATA%\Android\Sdk`. Configurar la misma ruta para Gradle y para los scripts. Plataforma 36, Build Tools 35.0.0 y JDK 21 para compilar. Platform Tools aporta `adb` para pruebas en teléfono. El SDK no hace falta para inspeccionar la APK existente ni para combinar la base de CI con la web local.

## 2. Preparar depuración con la identidad existente

Obtener la base de la ejecución de confianza para la versión actual y conservar `app-debug.apk` y `SHA256SUMS` juntos en `private/ci/`. La suma detecta errores de copia. Verificar el origen de la ejecución por separado. Una base anterior con el código desactualizado se rechaza aunque la suma sea correcta.

```powershell
.\scripts\android-verificar.ps1 -Variante BaseCI
npm.cmd run build -- --mode android
if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación web.' }
.\scripts\android-empaquetar.ps1 -Variante Debug -WhatIf
.\scripts\android-empaquetar.ps1 -Variante Debug
.\scripts\android-verificar.ps1 -Variante Debug -CompararWeb
```

`-WhatIf` comprueba los requisitos y la base antes de delegar la combinación en [apk-local.ps1](../scripts/apk-local.ps1). El paso efectivo necesita las fotos, el almacén y la contraseña protegida ya existentes en `%LOCALAPPDATA%\HomeGym\apk-debug`. Si falta alguno de los dos archivos de identidad, detenerse y recuperar el respaldo. El script nuevo no inicia el flujo de creación de claves. La salida de depuración se reemplaza al completarse la comprobación del empaquetador existente. Si hay un error, puede seguir allí la copia anterior.

El modo `android` compila para Chrome 69 e inserta el módulo de compatibilidad que usa la WebView de Android 7. Se puede comprobar el resultado ejecutando `node scripts/check-android-compat.mjs` desde la raíz, después de compilar.

Comparar `CertificadoSHA256` con el certificado público registrado para las pruebas anteriores. Para exigir esa coincidencia, añadir `-CertificadoSHA256 $huellaDebug` al verificador. No distribuir este APK ni reutilizar su clave en la versión privada.

Para comprobar una actualización local de 0.4.0 a 0.5.0 con una copia anterior de confianza, usar lo siguiente. La referencia debe ser una APK final firmada de versión y código inferiores. El modo de referencia no se admite para la base de CI ni para empaquetar.

```powershell
$anterior = .\scripts\android-verificar.ps1 -Variante Debug -Apk .\private\HomeGym-0.4.0-debug.apk -ReferenciaAnterior
.\scripts\android-verificar.ps1 -Variante Debug -CodigoAnterior $anterior.VersionCode -CertificadoSHA256 $anterior.CertificadoSHA256 -CompararWeb
```

## 3. Preparar la versión privada

Compilar la web con el modo de distribución. Sin `VITE_ANDROID_UPDATE_URL`, la APK Release omite la consulta de actualizaciones. Un canal autorizado puede usar su URL HTTPS de metadatos en esa variable. Los valores `VITE_*` quedan en la APK y son públicos.

```powershell
$estado = .\scripts\android-verificar.ps1
$env:JAVA_HOME = $estado.Jdk
$env:ANDROID_HOME = $estado.Sdk
Remove-Item Env:\VITE_ANDROID_UPDATE_URL -ErrorAction SilentlyContinue
npm.cmd run android:sync:release
if ($LASTEXITCODE -ne 0) { throw 'Falló la sincronización de Capacitor.' }
.\android\gradlew.bat -p android :app:assembleRelease '-Pandroid.builder.sdkDownload=false' --no-daemon
if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación nativa.' }
.\scripts\android-verificar.ps1 -Variante ReleaseSinFirma -CompararWeb
```

Conservar el almacén de distribución y su respaldo fuera del repositorio y de carpetas sincronizadas. Tener a mano el alias y la huella SHA-256 del certificado público autorizado, obtenida por una vía de confianza. La huella consta de 64 caracteres hexadecimales sin separadores. El ejemplo solicita esos datos en la terminal. Introducir las contraseñas únicamente cuando las solicite [apksigner](https://developer.android.com/tools/apksigner).

```powershell
$firma = @{
    Variante = 'Release'
    Almacen = Read-Host 'Ruta absoluta del almacén privado existente'
    AliasClave = Read-Host 'Alias de distribución'
    CertificadoSHA256 = Read-Host 'Huella SHA-256 del certificado autorizado'
}
.\scripts\android-empaquetar.ps1 @firma -WhatIf
$resultado = .\scripts\android-empaquetar.ps1 @firma
$resultado | Format-List
.\scripts\android-verificar.ps1 -Variante Release -Apk $resultado.Archivo -CertificadoSHA256 $firma.CertificadoSHA256 -CompararWeb
```

La vista previa no abre el almacén ni comprueba la contraseña. La ejecución efectiva usa [zipalign](https://developer.android.com/tools/zipalign) antes de firmar, revisa de nuevo la alineación del archivo firmado y verifica la firma y la huella antes de guardar el nombre final. Una salida privada existente no se sobrescribe. El script elimina sus archivos temporales al terminar. Evitar cualquier modificación posterior del APK firmado.

## 4. Criterios de salida

- Para cada APK revisada, comprobar paquete, atributo de depuración, versión, API mínima 24, destino 36, configuración de Capacitor y presencia de la web local. Se rechazan mapas de código y el directorio del simulador. Para release también se busca la referencia al canal de prueba en el JavaScript empaquetado. Esta revisión no certifica el acceso al servidor, la privacidad de cada recurso ni la configuración de cuentas.
- La base de CI requiere firma v2. Las copias finales requieren v2 y v3 con un firmante. El verificador distingue la huella del certificado de `ApkSHA256`, la suma de los bytes del archivo. Usar esta última para comprobar la copia entregada. `ReleaseSinFirma` solo comprueba la entrada a la firma.
- `-CompararWeb` compara cada archivo de `dist/` por SHA-256 y rechaza archivos adicionales en `assets/public/` salvo los dos archivos vacíos de Cordova que añade Capacitor. Repetirlo antes de reutilizar `dist/` para otra variante. El verificador sin ese parámetro sirve para revisar una copia de la versión actual independientemente del contenido de `dist/`.
- En un teléfono autorizado, probar la instalación y la actualización sobre la variante anterior con la misma identidad, abrir sin conexión y verificar que persiste el perfil ficticio. Registrar la versión, el código, las dos huellas y los resultados en el registro privado de entregas. La verificación estática no sustituye esta prueba.

### Comprobar qué APK quedó instalada en el teléfono

En el teléfono de prueba, autoriza la depuración USB y anota localmente el identificador que muestra `adb devices`. Usa el perfil principal de Android y una instalación en almacenamiento interno. Ejecuta el comando antes de actualizar con el archivo anterior y `-ReferenciaAnterior`. Después de instalar y confirmar la actualización por la interfaz del teléfono, ejecútalo con la APK nueva y sin ese parámetro. Usa la misma variante y la huella de su certificado, comprobada por una vía de confianza. [Conexión de un dispositivo físico con ADB](https://developer.android.com/tools/adb#Enabling).

```powershell
$serial = Read-Host 'Identificador del teléfono de prueba'
$certificado = Read-Host 'SHA-256 del certificado del canal'
$apk = Read-Host 'Ruta de la APK firmada de referencia'
.\scripts\comprobar-apk-instalada.ps1 -Variante Release -Serial $serial -Apk $apk -CertificadoSHA256 $certificado
```

El script verifica la firma y la versión del archivo de referencia. Para esa variante, lee la ruta del paquete con ADB, copia solo su APK base a un directorio temporal del equipo y compara el SHA-256 exacto antes de retirar esa copia. La comprobación se detiene si hay varias APK, si cambia la ruta durante la lectura o si los bytes difieren. El resultado registra versión, código, API de Android y ambas huellas, sin incluir el identificador del teléfono. Luego abre HomeGym sin red, comprueba el perfil y la semana ficticios y recupera la sesión en pausa. Guarda también el resultado de esos pasos en el registro privado. [Verificador del paquete instalado](../scripts/comprobar-apk-instalada.ps1).

La comprobación local usó las APK de depuración firmadas 0.14.0 y 0.15.0 con respuestas sintéticas de ADB. Incluyó una APK de la misma firma con bytes distintos, una copia incompleta y un cambio de ruta durante la lectura. La ejecución separada de Android 16 en CI completó la actualización con el instalador del sistema y las APK de distribución de ensayo. Queda ejecutar el cotejo y la recuperación en un teléfono físico. [Ensayo en Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50335583436/job/155274398733).

El ensayo del emulador usa el mismo cotejo SHA-256 antes y después de actualizar. Lee la ruta de la APK base del usuario principal y la vuelve a consultar después de copiar el archivo. Se comprobaron con respuestas sintéticas las rutas de Android antiguo y reciente, la copia incompleta, las APK divididas y el cambio de ruta. La interfaz del teléfono físico sigue exigiendo un dispositivo físico y la huella del certificado de su canal.

## Verificar la migración a 0.9.0

Conserva la APK de depuración de la instalación anterior. Compila los recursos de la versión 0.9.0, sincroniza Android y empaqueta con la misma clave local de pruebas. Ejecuta desde la raíz del proyecto lo siguiente.

```powershell
.\scripts\comprobar-migracion.ps1 -Anterior private/HomeGym-0.8.0-debug.apk -Actual private/HomeGym-0.9.0-debug.apk
```

El script comprueba paquete, versiones, códigos y certificado y extrae cada carpeta web a un directorio nuevo bajo private. La comparación con dist aplica cuando la versión de destino es la vigente. Ejecuta la migración en Chromium y WebKit sobre un mismo origen local con perfiles ficticios. Es una comprobación de persistencia en el navegador. Para validar el instalador de Android se requiere instalar la nueva APK sobre la anterior sin borrar datos y repetir la revisión en el teléfono.

## Verificar la migración a 0.10.0

La compilación de pruebas usa el código 10 y la identidad de depuración local. Conserva por separado la APK anterior verificada. Tras sincronizar la web y comprobar la base de GitHub Actions del mismo código, ejecuta en PowerShell desde la raíz del proyecto lo siguiente.

```powershell
$ErrorActionPreference = 'Stop'
$anterior = '.\private\HomeGym-0.9.0-debug.apk'
$actual = '.\private\HomeGym-0.10.0-debug.apk'
if (Test-Path -LiteralPath $actual) { throw 'Ya existe esa copia local. Verifica su origen antes de continuar.' }
$ref = .\scripts\android-verificar.ps1 -Variante Debug -ReferenciaAnterior -Apk $anterior
if ($ref.VersionCode -ne 9) { throw 'Se requiere la versión de referencia 0.9.0.' }
.\scripts\android-empaquetar.ps1 -Variante Debug -CodigoAnterior 9
.\scripts\android-verificar.ps1 -Variante Debug -CompararWeb -CodigoAnterior 9 -CertificadoSHA256 $ref.CertificadoSHA256
Copy-Item -LiteralPath .\private\HomeGym-debug.apk -Destination $actual
.\scripts\comprobar-migracion.ps1 -Anterior $anterior -Actual $actual
```

En Chromium y WebKit se comprueban las respuestas del cuestionario en curso, el horario aceptado y las consultas al coach sobre el lunes y la merienda del martes. Las rutas históricas a 0.8.0 y 0.9.0 comparan los certificados y las versiones de ambas APK sin comparar con el dist actual. La prueba en un Android físico debe conservar los datos de la instalación previa y verificar la apertura sin conexión. El archivo de depuración queda fuera del canal de distribución familiar.

## Verificar la migración a 0.11.0

Se requiere la base de la [compilación 50109142541](https://github.com/rseguranot/HomeGym/actions/runs/50109142541) del commit 77882a2, la clave de depuración local y la APK 0.10.0. Conserva las versiones anteriores por separado. Tras verificar la procedencia y el SHA-256 del archivo de Actions y dejar la base con su SHA256SUMS en private/ci, sincroniza y empaqueta.

```powershell
$ErrorActionPreference = 'Stop'
$old = 'private/HomeGym-0.10.0-debug.apk'
$new = 'private/HomeGym-0.11.0-debug.apk'
if (Test-Path -LiteralPath $new) { throw 'La copia de esta versión ya existe.' }
npm.cmd run android:sync
if ($LASTEXITCODE) { throw 'Falló la sincronización de Android.' }
$ref = ./scripts/android-verificar.ps1 -Variante Debug -ReferenciaAnterior -Apk $old
if ($ref.VersionCode -ne 10) { throw 'Revisa la referencia.' }
./scripts/android-empaquetar.ps1 -Variante Debug -CodigoAnterior 10
./scripts/android-verificar.ps1 -Variante Debug -CompararWeb -CodigoAnterior 10 -CertificadoSHA256 $ref.CertificadoSHA256
Copy-Item -LiteralPath private/HomeGym-debug.apk -Destination $new
./scripts/comprobar-migracion.ps1 -Anterior $old -Actual $new
```

La migración web compara el borrador de Juan y el horario ajustado de Ana en el mismo origen. Luego comprueba las consultas sobre entrenamiento, merienda y receta del desayuno con una porción. Para la prueba física, usa un único dispositivo Android autorizado con el paquete de depuración anterior. Revisa adb devices, instala con adb install -r y abre sin conexión. Si hay conflicto de firma, conserva la instalación y comprueba el certificado. Verifica el borrador, el plan, la lectura del coach y un recordatorio antes de dar por validado el dispositivo.

## Verificar la migración a 0.12.0

Usa la base del [flujo de compilación de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50113877768) y conserva la APK local 0.11.0. Tras verificar el SHA-256 del artefacto y su manifiesto, coloca la base y su SHA256SUMS en private/ci, sincroniza Android y empaqueta con la identidad local de depuración.

```powershell
npm.cmd run android:sync
if ($LASTEXITCODE) { throw 'Falló la sincronización de Android.' }
./scripts/android-empaquetar.ps1 -Variante Debug -CodigoAnterior 11
Copy-Item -LiteralPath private/HomeGym-debug.apk -Destination private/HomeGym-0.12.0-debug.apk
./scripts/comprobar-migracion.ps1 -Anterior private/HomeGym-0.11.0-debug.apk -Actual private/HomeGym-0.12.0-debug.apk
```

La prueba comprueba el certificado de depuración, los recursos web y la continuidad del cuestionario y de la semana aceptada. Incluye una solicitud de rutina de piernas. La instalación sobre una versión anterior y la apertura sin conexión se verifican en Android físico.

## Verificar la migración a 0.13.0

Usa la base de [GitHub Actions para 0.13.0](https://github.com/rseguranot/HomeGym/actions/runs/50119823437) y confirma que el SHA-256 del ZIP coincida con el registrado por Actions. Comprueba el manifiesto del ZIP antes de colocar la base Android en private/ci. La APK 0.12.0 sirve como referencia para el certificado local de depuración.

```powershell
npm.cmd run android:sync
if ($LASTEXITCODE) { throw 'Falló la sincronización de Android.' }
./scripts/android-empaquetar.ps1 -Variante Debug -CodigoAnterior 12
Copy-Item -LiteralPath private/HomeGym-debug.apk -Destination private/HomeGym-0.13.0-debug.apk
./scripts/comprobar-migracion.ps1 -Anterior private/HomeGym-0.12.0-debug.apk -Actual private/HomeGym-0.13.0-debug.apk
```

La prueba comprueba los recursos de demo, la continuidad de los datos y la vista previa de la rutina en Chromium y WebKit. La instalación sobre la versión anterior y la apertura sin conexión se comprueban por separado en Android físico.

## Verificar la migración a 0.14.0

Para reconstruir esta entrega histórica, usa la revisión de [la base compilada por GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50122015188), valida el hash del ZIP y el manifiesto SHA256SUMS antes de preparar la base local. Conserva la APK 0.13.0 como referencia de firma.

```powershell
npm.cmd run android:sync
if ($LASTEXITCODE) { throw 'Falló la sincronización de Android.' }
./scripts/android-empaquetar.ps1 -Variante Debug -CodigoAnterior 13
Copy-Item -LiteralPath private/HomeGym-debug.apk -Destination private/HomeGym-0.14.0-debug.apk
./scripts/comprobar-migracion.ps1 -Anterior private/HomeGym-0.13.0-debug.apk -Actual private/HomeGym-0.14.0-debug.apk
```

La 0.14.0 incorpora el selector y verificador del archivo para anuncios posteriores. La [prueba física de actualización](actualizaciones-android.md#prueba-local) requiere un anuncio de prueba y una APK posterior con el mismo identificador y certificado.

## Verificar la migración a 0.15.0

La compilación actual tiene versión 0.15.0 y código 15. Incorpora la guía por fases de media sentadilla, el aviso mensual opcional de fotos y la corrección del indicador de voz. Usa una base de CI del mismo código, valida los hashes del ZIP y de la APK y guarda la APK y su `SHA256SUMS` en `private/ci/`. Conserva la APK 0.14.0 con la firma de depuración local como referencia.

```powershell
npm.cmd run android:sync
if ($LASTEXITCODE) { throw 'Falló la sincronización de Android.' }
./scripts/android-empaquetar.ps1 -Variante Debug -CodigoAnterior 14
Copy-Item -LiteralPath private/HomeGym-debug.apk -Destination private/HomeGym-0.15.0-debug.apk
./scripts/comprobar-migracion.ps1 -Anterior private/HomeGym-0.14.0-debug.apk -Actual private/HomeGym-0.15.0-debug.apk
```

El ensayo comprueba el certificado, los recursos de la APK frente a `dist`, el borrador de Juan y el plan de Ana. En 0.14.0 registra un desayuno ficticio de 250 kcal. Tras cargar 0.15.0, comprueba que se conserva y que corregirlo a 275 kcal deja un único registro incluso después de recargar. También comprueba dos finalizaciones de escucha local con transcripciones de prueba. La sustitución de la APK en un teléfono y el micrófono real requieren una prueba aparte.

La APK local de depuración usa la misma firma que 0.14.0, valida las firmas v2 y v3 y contiene 164 archivos web idénticos a `dist`. Chromium y WebKit completaron la migración con los recursos extraídos de ambos paquetes firmados. SHA-256 de la copia local `0BE35C1536527E770CF407A67939DA9CE163655C65F150B748508F339E660335`. [Base Android compilada en CI](https://github.com/rseguranot/HomeGym/actions/runs/50192119910/artifacts/17180851065).

### Copia de depuración con reintento de instalación sin red

`private/HomeGym-0.15.0-debug-9b69d60.apk` conserva la APK verificada cuando falla la consulta del anuncio al volver de Ajustes. La copia tiene paquete `com.rseguranot.homegym.debug`, código 15, firmas v2 y v3, el mismo certificado que la 0.14.0 y 166 archivos web idénticos a `dist`. Su SHA-256 es `ECD990093D497524A1C1A8FAACB8BD34D87E4B309A60029E0B734573AD83B5DE`. Se cotejaron el ZIP y el APK de la base antes de firmar. [Base de CI](https://github.com/rseguranot/HomeGym/actions/runs/50693402674/artifacts/17392514349).

Chromium conservó el borrador de Juan y el plan de Ana al migrar los recursos de 0.14.0 a 0.15.0. Con los recursos idénticos a los de la APK y un puente Android simulado, el mismo comprobante habilitó el segundo intento al perder la red. Al recibir un 404 se retiró la oferta. También pasó el arranque con API antiguas simuladas. WebKit de este equipo se cerró antes de cargar la prueba de migración. Sigue pendiente repetir el recorrido del permiso y del instalador con esta copia en un teléfono. El código 15 permite verificar la transición desde el 14 con la misma firma de depuración.

### Copia de depuración con reanudación nativa

`private/HomeGym-0.15.0-debug-fb2fe96.apk` incluye la consulta del anuncio al reanudar Android. Se comprobó el evento dentro del DEX de la APK firmada. La base nativa de `e6f5238` coincidió con el SHA-256 registrado por GitHub Actions y la APK de entrada con su `SHA256SUMS`. La salida tiene paquete `com.rseguranot.homegym.debug`, código 15, firmas v2 y v3, el certificado de la 0.14.0 y 166 recursos idénticos a `dist`. Su SHA-256 es `2BAAE14D060A5D04A85157B752960FBDEC31D1BE0422985B4D756D776DA9F271`. [Base nativa utilizada](https://github.com/rseguranot/HomeGym/actions/runs/50698607772/artifacts/17395292180).

Chromium conservó el borrador de Juan y el plan de Ana con los recursos extraídos de la APK firmada. También comprobó los dos ciclos de escucha ficticia y el arranque con API antiguas simuladas. WebKit de este equipo se cerró en el arranque. Queda probar la instalación en un teléfono sobre 0.14.0 con la misma firma local.

La base `e6f5238` pasó en Android 16 con dos APK Release de firma efímera. El selector rechazó una huella incorrecta y verificó la APK anunciada. HomeGym pidió permiso y mantuvo la APK verificada cuando falló la consulta del anuncio de prueba tras volver de Ajustes. La versión cambió de 0.14.0 a 0.15.0 al confirmar en el instalador del sistema. Mi perfil, la semana de Ana y los conteos de Progreso se conservaron. [Registro del emulador](https://github.com/rseguranot/HomeGym/actions/runs/50698607772/job/156442060433).

La copia de prueba `private/HomeGym-0.15.0-debug-avisos.apk` incorpora el guardado nativo de avisos. Combina la base de `e0b3019` y la web de `2fa997d` en modo `android`. Se conservaron 164 recursos de `dist`, se comprobó que el DEX contiene `AndroidReminderPreferencesPlugin` y las firmas v2 y v3 coinciden con la identidad local de 0.14.0. El ensayo de arranque y cuestionario pasó con las API antiguas simuladas. SHA-256 `21C920F3BD7CB4CCF2155C1D2630B4959751F8AEFD424A6975F1CBEFD3C2F557`. [Base Android con el guardado nativo](https://github.com/rseguranot/HomeGym/actions/runs/50195944379/artifacts/17181946581).

La nueva copia conserva el borrador de Juan, el plan de Ana y los dos ciclos de escucha de prueba al migrar sus recursos en Chromium. WebKit se cerró antes de abrir la página, también al probar con una página mínima fuera de HomeGym. La copia conserva el código 15 y sirve para probar la migración desde el código 14. El recorrido del actualizador no anuncia ni acepta como nueva versión una APK con el código ya instalado. Sigue pendiente instalar esta copia en un teléfono.

### Copia de depuración de `a3c529c`

La copia privada `private/HomeGym-0.15.0-debug-a3c529c.apk` reúne los recursos Android de `a3c529c` y la base de CI `e6f5238`. El código Android, la configuración de Capacitor y las dependencias coinciden entre ambas revisiones. Se verificaron el ZIP de entrada y la APK base contra sus huellas, y el evento nativo de reanudación en el DEX de la copia final. El paquete `com.rseguranot.homegym.debug`, versión 0.15.0 y código 15, tiene firmas v2 y v3 válidas con el certificado de depuración de 0.14.0. Los 166 recursos web coinciden con `dist`. SHA-256 de la copia `1D340EDEE168DE3C3DBA0A644046716247E572FF19A802024D1394BE637BBB59`. [Base de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50698607772/artifacts/17395292180).

Chromium y WebKit conservaron el horario del borrador de Juan y el plan de Ana con el lunes ajustado al migrar los recursos de ambas APK firmadas. Los dos motores aprobaron dos ciclos de escucha con un motor de prueba. También pasó el arranque con API antiguas de WebView simuladas. Queda instalar esta copia sobre 0.14.0 en un teléfono físico y repetir el recorrido sin red. Para reproducirla, compila `a3c529c` con `npm run build -- --mode android` y `VITE_ANDROID_UPDATE_URL` vacío, y usa la base verificada y el certificado local siguiendo la preparación de depuración de esta guía.

### Copia de depuración de `d0ad5ae`

`private/HomeGym-0.15.0-debug-d0ad5ae.apk` incorpora el menú y el diario de la revisión `d0ad5ae`. Usa la base nativa verificada de `e6f5238`, con los mismos archivos Android, configuración de Capacitor y dependencias. El paquete `com.rseguranot.homegym.debug`, versión 0.15.0 y código 15, conserva el certificado de 0.14.0 y tiene firmas v2 y v3 válidas. Los 166 recursos web coinciden con `dist` y se confirmó el evento de reanudación en el DEX. SHA-256 `AD63F0438E4C3E07A8F3E40E6889834D472CAAC28CF718D758D580E87AD8D801`. [Base de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50698607772/artifacts/17395292180).

Chromium y WebKit conservaron el horario del borrador de Juan y el plan ajustado de Ana al migrar los recursos de las APK firmadas. Pasaron dos ciclos de escucha con un motor de prueba y el arranque con API antiguas de WebView simuladas. Para reproducirla, compila `d0ad5ae` en modo `android` con `VITE_ANDROID_UPDATE_URL` vacío y usa la base verificada y el certificado de depuración local. Sigue pendiente instalar sobre 0.14.0 en un teléfono físico y repetir el recorrido sin red.

### Copia de depuración de `d6222ef`

La copia privada `private/HomeGym-0.15.0-debug-d6222ef.apk` incorpora la recuperación de una edición de comida al reconectar y la comprobación de un guardado cuya respuesta se perdió. Reutiliza la base nativa de `e6f5238`, con los mismos archivos Android, configuración de Capacitor y dependencias. El paquete `com.rseguranot.homegym.debug`, versión 0.15.0 y código 15, tiene firmas v2 y v3 válidas con el certificado local de 0.14.0. Los 166 recursos web coinciden con `dist`. SHA-256 `F51D8DA7AE5DDD952993918D3FBE308030003DD5D2BB1D05383E7491BFAF3E95`. [Base de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50698607772/artifacts/17395292180).

Con los recursos de las APK firmadas, Chromium y WebKit conservaron el plan, el borrador y el desayuno ficticio de 0.14.0. Tras corregir el desayuno en 0.15.0 y recargar quedó una sola entrada. También pasó el arranque con API antiguas simuladas. Usa `d6222ef` con la base verificada, el modo `android` y `VITE_ANDROID_UPDATE_URL` vacío para reproducir la copia. Falta cotejarla tras instalarla en un teléfono y repetir el recorrido sin red.

### Copia de depuración con la guía del cuestionario

`private/HomeGym-0.15.0-debug-0179b3d.apk` usa la base nativa de `e6f5238` y los recursos de `0179b3d`, compilados en modo `android` con `VITE_ANDROID_UPDATE_URL` vacío. El ZIP de CI y la APK base coincidieron con sus huellas. El paquete de depuración conserva el código 15 y el certificado de 0.14.0. Pasaron las firmas v2 y v3 y el cotejo de los 166 recursos web contra `dist`. SHA-256 `2A76625274A8C081DB5DC8E6F03CF7ADFBEA4572599EC0A0C79F0B0C6EB07187`. [Base de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50698607772/artifacts/17395292180).

Con los recursos extraídos de ambas APK, Chromium y WebKit verificaron la migración desde 0.14.0 y conservaron el borrador, el plan y el desayuno. También completaron el cuestionario nuevo, eligieron una motivación adicional y comprobaron dos reactivaciones de la escucha con un motor de prueba. El arranque pasó con API antiguas simuladas. La copia es para el ensayo físico de depuración y queda por cotejar tras instalarla. [Comprobación de la APK instalada](#comprobar-qué-apk-quedó-instalada-en-el-teléfono).

### Copia familiar de depuración del 18 de diciembre

`private/HomeGym-0.15.0-debug-familiar.apk` incorpora la variante de sentadilla con silla estable, el guardado nativo de avisos y el receptor de horas de silencio. Se combinó la base `bf5099a` con los recursos Android de `b412d48`. El ZIP y la APK de entrada coincidieron con sus sumas de CI. La copia de salida conserva el paquete `com.rseguranot.homegym.debug` y el certificado de la 0.14.0, con firmas v2 y v3 válidas y 164 recursos idénticos a `dist`. SHA-256 `3886C3FF24118E5E11A60C8E8A569FF7BC1AF07F9B017C8693379D5FB9DE0B14`. [Base de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50294118563/artifacts/17226032564).

Chromium y WebKit conservaron el borrador de Juan y el plan de Ana al migrar los recursos extraídos desde 0.14.0. El arranque también pasó con API antiguas de WebView simuladas. Usa el nombre completo de esta copia para distinguirla de otras APK con código 15. La actualización mediante el verificador de HomeGym sigue requiriendo que el código suba. La copia está destinada al ensayo local desde 0.14.0. El ensayo con APK Release y firma efímera se registra por separado. [Verificación del instalador y los avisos en Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50294118516/job/155131380433).

### Copia de depuración con el guardado de porciones corregido

La copia privada `private/HomeGym-0.15.0-debug-826870e.apk` usa la base y los recursos de `826870e`, con compilación web en modo `android`. Incluye las dos fotos nuevas del menú, el cierre de la escucha al fallar el guardado de un entrenamiento y el bloqueo temporal de las tarjetas mientras se guardan porciones. El ZIP de entrada y la APK de CI coincidieron con sus huellas. El paquete `com.rseguranot.homegym.debug` conserva la versión 0.15.0, código 15 y el certificado de la copia local 0.14.0. Se comprobaron las firmas v2 y v3 y los 166 archivos web frente a `dist`. SHA-256 de esta copia `BD556ACD1CA21FA4D60EFFA33E007D38E8992648C65EAC2B8BBCB8CA2BE4970B`. [Base de CI](https://github.com/rseguranot/HomeGym/actions/runs/50316788224/artifacts/17236266320).

Chromium y WebKit comprobaron la migración de los recursos extraídos de las APK firmadas desde 0.14.0. Juan conservó su borrador y Ana su plan con el lunes ajustado. Queda instalar la copia en un teléfono de prueba con la misma firma local y comprobar conservación de datos sin red. El código 15 sirve para migrar desde el código 14. El verificador de HomeGym requiere un código mayor para anunciar una actualización a un teléfono que ya tiene el código 15.

### Copia de depuración con la conservación del menú semanal

`private/HomeGym-0.15.0-debug-1e4dbc3.apk` incorpora la revisión web `1e4dbc3`. Conserva los cambios de plato y porción al preparar la semana siguiente. La base nativa `826870e` conserva los mismos archivos Android, la configuración de Capacitor y las dependencias. El ZIP de la base coincidió con la huella de GitHub Actions y se verificó la APK antes de reutilizarla. Para reproducir la copia, usa esa base y ejecuta desde `1e4dbc3` los pasos de depuración de esta guía con la identidad local existente. [Base de CI](https://github.com/rseguranot/HomeGym/actions/runs/50316788224/artifacts/17236266320).

El paquete de depuración tiene versión 0.15.0, código 15, firmas v2 y v3 y el mismo certificado que 0.14.0. Los 166 archivos web coinciden con `dist`. El arranque y el cuestionario pasaron con API antiguas de WebView simuladas. SHA-256 de la copia `8AD47DB204158DD88076FA87BA5AB5A792A22A8461D838A151AA396FEA6E48D8`. Con los recursos extraídos de ambas APK, Chromium conservó el borrador de Juan, el horario ajustado de Ana y la reactivación de la escucha con un motor de prueba. WebKit local se cerró antes de cargar la app. Queda probar la instalación y la reapertura sin red en un teléfono físico. [Comprobación de la APK instalada](#comprobar-qué-apk-quedó-instalada-en-el-teléfono).

### Copia de depuración con recuperación de la lectura local

`private/HomeGym-0.15.0-debug-faf5c74.apk` combina la base nativa de `faf5c74` con la web compilada en modo `android` desde la misma revisión. El ZIP y la APK base coincidieron con las huellas de GitHub Actions. La copia final tiene versión 0.15.0, código 15, paquete `com.rseguranot.homegym.debug`, firmas v2 y v3 válidas y el mismo certificado de depuración que la copia 0.14.0. Sus 166 recursos web coinciden con `dist`. SHA-256 de la copia firmada `C25C33C1AE9E4A59C0006B7E70E3721773A730AB716A02B342FB1AC3469BA4C3`. Para reproducirla usa la base de CI y los [pasos de depuración](#2-preparar-depuración-con-la-identidad-existente) desde `faf5c74`. [Base de CI](https://github.com/rseguranot/HomeGym/actions/runs/50693402674/artifacts/17392514349).

Chromium reprodujo la migración desde 0.14.0 con los recursos extraídos de las APK firmadas. Conservó el borrador de Juan y el plan de Ana con el lunes ajustado. En una prueba adicional del paquete nuevo, el cuestionario recuperó la lectura de una pregunta sin red tras un primer intento de voz ficticia que quedó pendiente. El arranque pasó con API antiguas de WebView simuladas. WebKit en Windows se cerró antes de cargar la prueba de migración. Queda instalar la APK y escuchar la voz local en el teléfono. Conserva el código 15 y se destina a una instalación de pruebas desde el código 14 con la misma firma. [Prueba de la APK instalada](#comprobar-qué-apk-quedó-instalada-en-el-teléfono).

## Ensayo de actualización en el emulador de CI

El trabajo `release-fixture` de GitHub Actions prepara un emulador desechable con Android 16 (API 36) por defecto. Compila ambas APK de demostración Release desde el código del ensayo, con versiones web y nativas consecutivas y la misma firma efímera. Así la APK marcada como anterior también incorpora el selector que se quiere probar. Comprueba la versión instalada y la conservación del perfil y de la semana. Las APK y la clave del ensayo quedan en el runner. En la primera prueba de reemplazo con `adb install -r`, CI actualizó 0.13.0 a 0.14.0 y confirmó ambas versiones en Mi perfil y la conservación de la semana y los conteos de Progreso de Ana. [Resultado de CI](https://github.com/rseguranot/HomeGym/actions/runs/50129940776/job/154574227208). [Herramientas del emulador](https://developer.android.com/studio/run/emulator-commandline) · [Comandos de instalación ADB](https://developer.android.com/tools/adb).

Este ensayo comprueba la continuidad de datos con el reemplazo de APK. La descarga desde el piloto, la selección de archivo, el permiso por origen y la aprobación del instalador se verifican por separado. La instalación en un teléfono con la firma de distribución sigue pendiente.

### Selector de archivos durante el ensayo

El mismo trabajo de CI prepara un anuncio simulado dentro de la APK anterior de ensayo. El anuncio usa la versión y la huella de la APK posterior firmada. Intercepta una sola solicitud de manifiesto. El selector de documentos, la lectura y la verificación de firma de la aplicación siguen el recorrido real de Android.

El guion cancela la primera selección y luego elige la APK de ensayo desde Descargas. CI comprobó que cancelar conserve la versión anterior y que la APK válida habilite el botón de instalación. El flujo de API 36 añade el permiso por origen y el instalador del sistema. Su resultado se verifica aparte de la instalación en un teléfono físico. [Resultado del selector](https://github.com/rseguranot/HomeGym/actions/runs/50141909899/job/154616226324). [Selector de documentos de Android](https://developer.android.com/training/data-storage/shared/documents-files).

Para comprobar el regreso desde Ajustes en API 26 o posterior, el anuncio ficticio de la APK anterior falla en cuanto la aplicación vuelve a consultarlo con el aviso de permiso visible. El arnés espera que esa consulta fallida haya ocurrido y pulsa el mismo control de instalación. La comprobación usa el selector, el permiso y el instalador del sistema. Solo se simula la respuesta del anuncio en la APK efímera.

La primera ejecución de este ensayo validó la APK y regresó de Ajustes, pero no encontró el control que confirma el fallo simulado de la consulta. El puente de actualización ahora solicita una nueva lectura del anuncio cuando Android reanuda la actividad. El arnés indica si al volver estaban presentes el botón habitual, el de reintento sin red o el aviso de permiso. [Primera ejecución](https://github.com/rseguranot/HomeGym/actions/runs/50697279182/job/156437881442).

En Android 16, CI completó la selección en Descargas, el permiso por origen concedido desde Ajustes y la instalación de 0.14.0 mediante el instalador del sistema. Después de volver a HomeGym, **Mi perfil** mostró la nueva versión. Se conservaron el perfil de Ana, la semana de prueba, tres sesiones previstas y el conteo de comidas. Queda pendiente repetir el recorrido en un teléfono físico. [Ejecución del instalador](https://github.com/rseguranot/HomeGym/actions/runs/50163915086/job/154693916135).

El ensayo de Android 16 de `a737ec1` probó también la APK firmada de la versión anterior bajo el nombre de la descarga anunciada. El selector real conservó la versión instalada y el plugin rechazó el archivo en la etapa de SHA-256. Al seleccionar la APK correcta se habilitó el instalador y pasó la actualización y la recuperación del plan ficticio. [Trabajo de Android 16 en CI](https://github.com/rseguranot/HomeGym/actions/runs/50326170459/job/155241526504).

Android 16 volvió a completar el ensayo de distribución con la revisión `051435b`, que espera la confirmación del micrófono local antes de anunciar la escucha. Esta ejecución verifica el instalador y los datos ficticios tras actualizar. Sigue pendiente escuchar y grabar voz en un teléfono físico. [Verificación de la actualización](https://github.com/rseguranot/HomeGym/actions/runs/50329900288/job/155254508959).

### Compatibilidad en Android 14 y Android 7

En las ramas `codex/verificacion-android-api34` y `codex/verificacion-android-api24` se ejecuta solo el ensayo de distribución. Las demás ramas conservan API 36. Las pruebas de API 34 y API 24 usan el selector y verifican la persistencia tras reemplazar la APK por ADB. El permiso por origen se comprueba en el recorrido de API 36. Cada ejecución registra la API efectiva y el proveedor de WebView.

Android 14 completó la cancelación y la verificación de la APK desde Descargas. El reemplazo 0.13.0 → 0.14.0 por ADB conservó el perfil de Ana, la semana y sus conteos. [Resultado de API 34](https://github.com/rseguranot/HomeGym/actions/runs/50160886564/job/154683194026).

Android 14 y Android 16 completaron después la actualización 0.14.0 → 0.15.0 con las APK efímeras firmadas. Cada emulador comprobó que la versión anterior siguiera instalada hasta el permiso explícito en Ajustes y la confirmación en el instalador del sistema. Al abrir HomeGym se conservaron el perfil ficticio de Ana, la semana y sus conteos de Progreso. [Android 14, API 34](https://github.com/rseguranot/HomeGym/actions/runs/50299868551/job/155150888745) · [Android 16, API 36](https://github.com/rseguranot/HomeGym/actions/runs/50299196747/job/155148603987).

Android 7 confirmó el modo avión sin red predeterminada con Chrome 69.0.3497.100 como proveedor. Con los recursos compilados para ese motor, el ensayo verificó las dos APK Release firmadas, instaló 0.13.0 y completó el cuestionario y la aceptación del plan de tres sesiones. Se detuvo al esperar el anuncio de actualización. El script ficticio que ofrece ese anuncio se inserta después de compilar los recursos y contenía sintaxis posterior a Chrome 69. Ahora la prueba comprueba su compatibilidad antes de abrir el emulador. Falta repetir la verificación desde el selector y comprobar los datos tras actualizar. [Proveedor de API 24](https://github.com/rseguranot/HomeGym/actions/runs/50165795450/job/154700527092). [Recorrido hasta el anuncio](https://github.com/rseguranot/HomeGym/actions/runs/50168756820/job/154710862984). [Soporte de Android en Capacitor 8](https://capacitorjs.com/docs/v8/android#android-support).

Una repetición encontró que UI Automator reportaba Sábado como desmarcado aunque el pie del cuestionario cubría el centro de la casilla. El guion acepta la lectura del estado y exige un centro despejado cuando necesita pulsarla. La propuesta todavía debe contener exactamente las tres sesiones previstas. [Captura de estados en CI](https://github.com/rseguranot/HomeGym/actions/runs/50170427956/job/154716693248).

Con ese ajuste el emulador mostró el anuncio de 0.14.0 y confirmó los tres días elegidos. El guion se detuvo al pasar de los días a la hora de entrenamiento. Ahora consulta la pantalla tras cada intento y exige que aparezca el campo de hora antes de continuar con el selector. [Ensayo hasta la transición de horario](https://github.com/rseguranot/HomeGym/actions/runs/50171721319/job/154721222219).

En otra ejecución, UI Automator siguió mostrando «Continuar» habilitado después de los toques. En API 24 el guion primero intenta tocar y después puede recorrer el formulario con el teclado. Solo pulsa Enter si la captura confirma que «Continuar» tiene el foco en la pregunta de días. El campo de hora sigue siendo la evidencia de avance. [Ensayo con toques](https://github.com/rseguranot/HomeGym/actions/runs/50173616226/job/154727861362).

El recorrido con el teclado confirmó la transición al horario tras tres tabulaciones y un Enter. Llegó a «Tu primera semana» y mostró el anuncio de la APK 0.14.0. El guion se detuvo en la propuesta porque WebView no expuso el resumen de Sofía con la cantidad y duración de las sesiones. El selector y la persistencia tras la actualización siguen pendientes en API 24. [Recorrido con teclado](https://github.com/rseguranot/HomeGym/actions/runs/50175478770/job/154734348881).

En API 24 el ensayo ahora comprueba las siete tarjetas de la propuesta, con entrenamiento el lunes, miércoles y viernes. Después de aceptar, abre esos tres días en Inicio y exige que las rutinas duren 20 minutos. La comprobación del resumen de Sofía se conserva para API 36.

La primera ejecución con las tarjetas confirmó de nuevo el horario. Se detuvo al tratar de asociar la tarjeta del sábado con su estado de descanso en una captura parcial de WebView. [Captura de tarjetas en API 24](https://github.com/rseguranot/HomeGym/actions/runs/50177470854/job/154741281568).

El recorrido revisado selecciona las siete fechas desde el calendario de Inicio después de aceptar la propuesta. Comprueba la fecha seleccionada, el título y la duración de cada rutina o el estado de descanso del día. Las comprobaciones de Progreso se mantienen antes y después de la actualización.

El emulador confirmó las rutinas de 20 minutos del lunes, miércoles y viernes. También confirmó el descanso del martes y jueves. El selector de fecha confirmó el sábado, pero su rótulo de descanso no apareció en la captura. El ensayo revisado combina la comprobación de las tres rutinas en Inicio con el total exacto de tres sesiones previstas en Progreso, antes y después de actualizar. [Rutinas de Android 7](https://github.com/rseguranot/HomeGym/actions/runs/50179172792/job/154747224732).

La siguiente ejecución confirmó de nuevo las tres rutinas de 20 minutos, abrió el selector de documentos y comprobó que cancelar conservaba la versión instalada. Después de copiar la APK a Descargas, el ensayo se detuvo porque Android 7 carece del comando `sha256sum`. Falta seleccionar la APK copiada y comprobar la persistencia tras actualizar. [Selector en Android 7](https://github.com/rseguranot/HomeGym/actions/runs/50180714991/job/154752552430).

El ensayo recupera la copia exacta de Descargas mediante `adb pull` y compara su SHA-256 en el equipo que ejecuta CI. Las pruebas locales comprobaron copias idénticas, alteradas y parciales.

En la primera ejecución con `adb pull`, la comparación SHA-256 pasó y el selector se abrió. El explorador de Android 7 no mostró la APK copiada en la vista de Descargas. Quedan la selección del archivo, la verificación en la app y la persistencia tras actualizar. [Explorador de Android 7](https://github.com/rseguranot/HomeGym/actions/runs/50182264071/job/154757973736).

En API 24, el ensayo busca el archivo desde la raíz de almacenamiento interno y su carpeta `Download`. La vista de Descargas del proveedor antiguo puede omitir archivos copiados directamente por ADB. El nombre, la suma de la copia y la verificación de la APK por HomeGym siguen siendo obligatorios. [Proveedor de Descargas de Android 7](https://raw.githubusercontent.com/aosp-mirror/platform_packages_providers_downloadprovider/android-7.0.0_r1/src/com/android/providers/downloads/DownloadStorageProvider.java).

La captura de Android 7 mostró «Más opciones» junto al árbol de ubicaciones. El árbol seguía presente aunque la acción Atrás cerró el selector. El ensayo abre «Más opciones» cuando su botón está visible y solo cierra el panel de ubicaciones mediante su control de cierre. [Navegación del selector](https://github.com/rseguranot/HomeGym/actions/runs/50184051571/job/154764096396).

La siguiente captura muestra que después del primer toque de «Más opciones» desapareció el árbol de ubicaciones y Documentos siguió abierto. El guion permite un segundo toque cuando dos capturas confirman el mismo botón y la ausencia del árbol y del menú emergente. El ensayo sigue usando la APK de prueba identificada por nombre y suma SHA-256. [Captura del selector en Android 7](https://github.com/rseguranot/HomeGym/actions/runs/50185577694/job/154769330954).

El ensayo siguiente abrió el menú, activó «Mostrar almacenamiento interno» y observó la raíz en el árbol de Documentos. El guion no llegó a seleccionarla y se detuvo antes de verificar el archivo en HomeGym. [Resultado del selector en Android 7](https://github.com/rseguranot/HomeGym/actions/runs/50187247703/job/154775082276).

El guion identifica ahora la fila visible de la raíz dentro del árbol por el nombre exacto. Admite que Android 7 delegue el toque a la lista, aunque el título y su fila no aparezcan como pulsables en el XML. La secuencia se comprobó con capturas sintéticas y se vuelve a ensayar en el emulador. [Diseño de la fila en Android 7](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-7.0.0_r1/packages/DocumentsUI/res/layout/item_root.xml).

El emulador confirmó que el guion abrió la raíz interna y vio la carpeta `Download`. El ensayo se detuvo al buscar la APK. Las capturas disponibles muestran el contenido de la raíz y no permiten confirmar que el toque abrió `Download`. [Ensayo de almacenamiento interno](https://github.com/rseguranot/HomeGym/actions/runs/50188747344/job/154780280874).

El guion toca el título exacto de `Download` en su fila y comprueba que la ruta del selector incluya esa carpeta antes de buscar la APK. El diagnóstico distingue esos dos pasos. El archivo todavía debe coincidir por nombre y pasar la verificación del hash. La secuencia pasó con XML sintético y se vuelve a comprobar en el emulador. [Fila de Documentos en Android 7](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-7.0.0_r1/packages/DocumentsUI/res/layout/item_doc_grid.xml).

El siguiente emulador encontró `Download` en `dir_list`, pero el toque no dejó un cambio de ruta observable. El guion navega ahora con flechas y confirma con Enter únicamente si el foco comprobado corresponde a la fila exacta. Si el selector omite la ruta, exige dos capturas concordantes que muestren el mismo listado, sin la fila anterior y con la APK exacta recién visible. Verificado con XML sintético. [Resultado del toque](https://github.com/rseguranot/HomeGym/actions/runs/50190472780/job/154786215874). [Activación por teclado en Android 7](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-7.0.0_r1/packages/DocumentsUI/src/com/android/documentsui/dirlist/DirectoryFragment.java#L1365).

El ensayo de 0.15.0 encontró la APK exacta dentro de `Download`; Documentos siguió abierto al tocarla. El guion emplea ahora el foco verificado y Enter también para esa fila. Antes de enviar Enter comprueba de nuevo el directorio y el archivo, y se detiene si cambia la ruta, el foco sale de Documentos o la APK es ambigua. La validación del hash y el retorno a HomeGym siguen siendo obligatorios. [Selector de Android 7 en 0.15.0](https://github.com/rseguranot/HomeGym/actions/runs/50192788850/job/154794158942).

Android 7 devolvió la selección a HomeGym y validó la APK 0.15.0 mientras seguía instalada la 0.14.0. El ensayo se detuvo antes del reemplazo porque Progreso mostró cuatro sesiones previstas y el cuestionario de prueba debía dejar tres. El selector queda verificado en el emulador. Sigue pendiente completar la migración con el plan de tres sesiones. [Resultado de selección y validación](https://github.com/rseguranot/HomeGym/actions/runs/50194671274/job/154800510096).

En la pregunta de días de Android 7, el ensayo avanza usando Tab y un único Enter con el foco confirmado en «Continuar». Antes de aceptar, exige que el selector «Día» de «Hacer ajustes» muestre exactamente lunes, miércoles y viernes, y cierra sin guardar. Se conserva la comprobación del total de Progreso antes y después de actualizar. El paso nuevo se verificó con capturas sintéticas y queda pendiente en el emulador.

La primera ejecución con este cambio llegó a «Hacer ajustes» tras avanzar por teclado. Encontró más de un control candidato para «Día» y se detuvo antes de aceptar el plan. El guion revisado exige que el control esté identificado por el rótulo «Día» o por una fecha de la propuesta. Distingue el campo «Nueva hora» y conserva la comprobación exacta de los tres días. Se probaron 11 casos con capturas sintéticas. [Resultado de la propuesta en Android 7](https://github.com/rseguranot/HomeGym/actions/runs/50197001495/job/154808502217).

El emulador Android 7 completó el recorrido en modo avión y sin red predeterminada. Confirmó en el selector de Día lunes, miércoles y viernes y comprobó tres rutinas de 20 minutos. El selector de documentos de Android permitió cancelar y después elegir la APK 0.15.0, que HomeGym validó mientras seguía instalada la 0.14.0. El reemplazo por ADB conservó el perfil de Ana, la semana y sus conteos de Progreso. La confirmación mediante el instalador del sistema en este Android y la prueba física quedan pendientes. [Migración en Android 7](https://github.com/rseguranot/HomeGym/actions/runs/50199076051/job/154815522771).

La matriz de emuladores comprueba el instalador del sistema en API 24, 34 y 36. En API 24 el arnés exige modo avión sin red predeterminada y que «Orígenes desconocidos» parta apagado. Lo habilita mediante el aviso de confirmación de Ajustes, usa el archivo que HomeGym ya verificó, exige la confirmación del instalador y vuelve a apagar el ajuste. API 34 usa el permiso por fuente que se verificó en API 36. Los recorridos exigen la misma continuidad del perfil y del plan después de instalar. [Opciones de instalación de Android](https://developer.android.com/distribute/marketing-tools/alternative-distribution).

El primer ensayo del instalador en API 24 llegó a Seguridad tras verificar la APK y se detuvo esperando el diálogo de «Orígenes desconocidos». La repetición encontró el control pulsable exacto. Después del toque, Ajustes siguió en primer plano con esa fila visible, sin diálogo y con el permiso apagado. El guion pasa ahora a navegar con flechas y activa únicamente la fila exacta cuando dos lecturas consecutivas confirman el foco. Diez escenarios sintéticos cubrieron la navegación, el foco perdido, los candidatos ambiguos y los diálogos inesperados. Queda pendiente comprobar la confirmación en el emulador. [Primera ejecución](https://github.com/rseguranot/HomeGym/actions/runs/50299868550/job/155150888915) · [Repetición con diagnóstico](https://github.com/rseguranot/HomeGym/actions/runs/50301458141/job/155156232044) · [Ajustes de Android 7](https://raw.githubusercontent.com/aosp-mirror/platform_packages_apps_settings/android-7.0.0_r1/src/com/android/settings/SecuritySettings.java).

El ensayo por teclado verificó el foco y envió la activación. Ajustes mantuvo la fila visible, sin aviso de confirmación y con el permiso apagado. La siguiente ejecución corroboró que el interruptor seguía apagado y que no había diálogo. El diagnóstico de la imagen Google APIs reportó `no_install_unknown_sources` en `dumpsys user`. Ajustes de Android 7 comprueba esa restricción para la instalación desde orígenes desconocidos. La instalación por interfaz queda pendiente en un entorno de prueba que permita el flujo desde Ajustes. En la imagen actual se conservan la verificación del selector y el resultado previo de migración por ADB. [Activación por teclado](https://github.com/rseguranot/HomeGym/actions/runs/50303254982/job/155162380153) · [Diagnóstico de la restricción](https://github.com/rseguranot/HomeGym/actions/runs/50304877038/job/155167943159) · [Control de la restricción en Ajustes](https://raw.githubusercontent.com/aosp-mirror/platform_packages_apps_settings/android-7.0.0_r1/src/com/android/settings/SecuritySettings.java).

La rama separada `codex/verificacion-android-api24-aosp` selecciona la imagen oficial `system-images;android-24;default;x86_64`. El ensayo conserva el modo avión, las dos APK efímeras, la confirmación de Ajustes y la verificación del perfil tras instalar. La rama API 24 original sigue usando la imagen Google APIs para poder comparar sus resultados. [Ejecución con AOSP](https://github.com/rseguranot/HomeGym/actions/runs/50308234013/job/155179466895) · [Imágenes de emulador](https://developer.android.com/studio/run/managing-avds#system-images).

En AOSP se instaló la APK de distribución 0.14.0 en modo avión y HomeGym cargó `com.android.webview` 52.0.2743.100. El formulario inicial no apareció y el flujo quedó antes del selector. La prueba carece de un error de consola que identifique el punto exacto del arranque. La imagen Google APIs ejecutó la app con Chrome 69 y verificó el archivo. Su diagnóstico informó la restricción de instalación. La aceptación completa requiere un Android 7 con WebView compatible donde Ajustes permita autorizar la instalación. [Diagnóstico de arranque AOSP](https://github.com/rseguranot/HomeGym/actions/runs/50308234013/job/155179466895) · [Diagnóstico de Google APIs](https://github.com/rseguranot/HomeGym/actions/runs/50304877038/job/155167943159).

El trabajo web de CI comprueba el arranque y el cuestionario a partir de `dist` generado por `android:sync`. Antes de cargar la app, la prueba retira las API que faltan en Chrome 69. Comprueba la clonación de datos, las operaciones de listas y la generación de UUID. El recorrido nativo sigue en el emulador. [Prueba de compatibilidad](../scripts/check-android-compat.mjs).

Para compilar los recursos de una APK Release, `npm run android:sync:release` usa el modo `android-release`. El canal de actualizaciones queda apagado cuando falta `VITE_ANDROID_UPDATE_URL`. El ensayo verifica que una URL de prueba explícita llegue a la APK y que el canal de depuración quede fuera de los recursos Release. [Validación de compilaciones](../scripts/check-build-isolation.mjs).

### Recuperar un entrenamiento sin red en Android 16

El trabajo `release-fixture` de Android 16 incluye `-ProbarEntrenamientoSinRed` después de instalar la APK de ensayo, comprobar la conservación del perfil ficticio y verificar la programación y retirada de avisos. La rama `codex/verificacion-android-entrenamiento` permite repetir la recuperación sin ejecutar la parte de avisos. El AVD debe estar sin red predeterminada. El recorrido corrige a ocho repeticiones la primera serie, guarda la segunda en la tercera repetición y detiene el proceso de HomeGym. Tras reabrir la app, comprueba la pausa, cancela un intento de cierre, reanuda y vuelve a iniciar solo la segunda serie. El resumen debe mostrar 11 repeticiones guiadas y nueve registradas. Usa pulsaciones en la WebView de la APK efímera y el reloj del emulador. La depuración de la WebView queda limitada al paquete de ensayo firmado en CI.

La secuencia de pulsaciones y lectura se comprobó en Chromium local con la demo instalable, red desactivada y reloj controlado. La comprobación de la APK en el AVD se ejecuta por separado.

Tras recuperar la sesión y reanudar, el ensayo ampliado pulsa Inicio de Android mientras avanza la segunda serie. Comprueba que el lanzador esté en primer plano durante seis segundos y vuelve a HomeGym sin detener el proceso. Exige el mismo proceso y la misma página, la opción «Reanudar» y que el conteo quede estable al volver. Después reinicia la serie y verifica el resumen original. La variante comprueba la pausa al cambiar de app. La aceptación del audio, el micrófono y el teléfono físico conserva sus pruebas propias.

Android 16 completó esta variante sin red en `ec2aec8`. El registro confirma el cotejo de ambas APK instaladas, la pausa al volver del lanzador y el cierre con el total corregido. [Ejecución aprobada](https://github.com/rseguranot/HomeGym/actions/runs/50815552111/job/156824489000).

La primera ejecución en Android 16 actualizó la APK y guardó la segunda serie en la tercera repetición. Tras relanzar HomeGym, la prueba agotó la espera de «Abrir sesión». La sonda ampliada comprueba que el lunes quede seleccionado y registra, por separado, los controles visibles y el estado de la sesión en IndexedDB, sin imprimir identificadores. [Primera ejecución del entrenamiento sin red](https://github.com/rseguranot/HomeGym/actions/runs/50205416711/job/154836595160).

La segunda ejecución encontró una fila de entrenamiento en IndexedDB antes y después del reinicio. El lunes seguía seleccionado, pero faltaban los tres controles de sesión. El ensayo pasó a comprobar que Entrenamiento estuviera activa antes de buscar «Abrir sesión» y a identificar la pausa en la tercera repetición por el estado guardado. [Diagnóstico de la segunda ejecución](https://github.com/rseguranot/HomeGym/actions/runs/50207205537/job/154842530126).

El ensayo completo pasó en el emulador Android 16 sin red con APK de distribución efímeras. Después de detener y relanzar HomeGym, abrió la sesión guardada en la tercera repetición, reanudó y reinició solo la segunda serie. El resultado conservó 11 repeticiones guiadas y nueve registradas. Queda pendiente repetir el recorrido en un teléfono. [Ensayo aprobado](https://github.com/rseguranot/HomeGym/actions/runs/50209088515/job/154848840570).

La primera ejecución habitual combinada también pasó en Android 16. El mismo emulador instaló 0.15.0 sobre 0.14.0 y conservó la semana de Ana. Programó un aviso, lo retiró y mantuvo la preferencia apagada tras relanzar. Luego guardó la segunda serie sin red, detuvo el proceso y recuperó la pausa y la corrección de repeticiones. [Ensayo combinado](https://github.com/rseguranot/HomeGym/actions/runs/50287786180/job/155110002253).

Una ejecución en domingo de descanso completó la instalación y los avisos y se detuvo al buscar el lunes. El calendario y la lista de próximas sesiones ofrecían sendos botones que comenzaban por «lunes». Chromium reprodujo la ambigüedad y comprobó que la sonda corregida selecciona únicamente el lunes con sesión del calendario semanal. [Registro del emulador](https://github.com/rseguranot/HomeGym/actions/runs/50686883142/job/156404887811) · [Prueba de regresión](../tests/simulator/android-workout.spec.mjs).

El ensayo corregido en `870f706` volvió a ejecutarse en domingo sin red en Android 16. La actualización de 0.14.0 a 0.15.0 conservó el plan de Ana, y el emulador verificó la retirada de avisos al reabrir. El guion seleccionó el lunes, guardó la segunda serie en la tercera repetición, reabrió la sesión tras detener el proceso y verificó el cierre con 11 repeticiones guiadas y nueve registradas. Chromium completó el mismo guion en la demo instalable de CloudFront con una recarga sin conexión. Queda pendiente repetirlo en un teléfono físico. [Ejecución aprobada](https://github.com/rseguranot/HomeGym/actions/runs/50688778559/job/156410925215) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

### Programar y retirar avisos en Android 16

El ensayo opcional `-ProbarAvisos` usa el mismo emulador desechable y empieza después de comprobar que la actualización conservó el plan ficticio. HomeGym solicita el permiso al guardar los avisos con la app cerrada. Para aprobar, el ensayo debe conceder el permiso mediante el diálogo del sistema, observar las alarmas pendientes de HomeGym y comprobar que desaparecen al desactivar la opción. CI arranca el emulador en una zona horaria que deja el cierre semanal pendiente. La entrega y el contenido de una notificación en la pantalla bloqueada se comprueban por separado. [Permiso de notificaciones de Android](https://developer.android.com/develop/ui/compose/notifications/notification-permission). [Alarmas inexactas](https://developer.android.com/develop/background-work/services/alarms).

La primera ejecución de avisos confirmó que HomeGym conservó el plan tras instalar la actualización. El guion se detuvo al identificar la casilla «Entrenamiento» en el panel, antes de solicitar el permiso. La navegación principal también tiene un control con ese nombre. El guion ahora comprueba la casilla «Avisos con la app cerrada», el aviso dominical futuro y las alarmas del paquete de HomeGym. [Primera ejecución de avisos](https://github.com/rseguranot/HomeGym/actions/runs/50171822054/job/154721577930).

La siguiente ejecución volvió a completar el selector y la instalación mediante el instalador de Android. Conservó el perfil de Ana, la semana y los conteos de Progreso. UI Automator no identificó la casilla «Avisos con la app cerrada» en la captura del panel. El permiso, la programación y el retiro de alarmas siguen pendientes de verificación en el emulador. [Instalación y ensayo de avisos](https://github.com/rseguranot/HomeGym/actions/runs/50173961015/job/154729053921).

Una captura posterior encontró la casilla habilitada, con su rótulo y coordenadas. UI Automator informó `checkable=false` incluso para «Cierre semanal», que en el ejemplo comienza activo. El ensayo debe verificar el resultado mediante el permiso del sistema y el estado de AlarmManager cuando WebView omite el estado marcado. [Captura del panel de avisos](https://github.com/rseguranot/HomeGym/actions/runs/50176752974/job/154738780125).

El siguiente ensayo conservó el plan durante la actualización y se detuvo en el panel de avisos al intentar tocar un control que UI Automator reportó sin área visible. Todavía falta comprobar el permiso de notificaciones y la programación y cancelación de alarmas. [Ensayo del panel](https://github.com/rseguranot/HomeGym/actions/runs/50179151909/job/154747151487).

El guion acotado llegó a «Guardar avisos» y no encontró un área alcanzable en la captura. El nuevo recorrido busca el botón hacia el final del formulario. Si WebView sigue omitiendo el área, solo confirma con Enter cuando el foco corresponde al botón exacto del diálogo de avisos. [Ensayo al guardar](https://github.com/rseguranot/HomeGym/actions/runs/50181731190/job/154756102550).

La búsqueda por teclado tampoco confirmó el foco en «Guardar avisos». El ensayo ahora compara la posición de controles conocidos antes y después de desplazamientos breves en tres franjas del diálogo. Cuando aparece un botón único y habilitado, usa el área que se puede pulsar dentro del panel. [Captura de foco en Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50184032414/job/154764031737).

El ensayo de Android 16 del 18 de diciembre UTC volvió a validar el selector, el permiso de instalación por origen, el instalador y la conservación del plan al pasar de 0.13.0 a 0.14.0. Los gestos movieron el formulario de avisos hasta «Próximos avisos», pero el árbol de UI Automator siguió sin exponer «Guardar avisos» al final del desplazamiento. El ensayo se detuvo antes de solicitar el permiso de notificaciones. [Migración y diagnóstico de avisos](https://github.com/rseguranot/HomeGym/actions/runs/50187227786/job/154775015430).

Si UI Automator omite el botón, `verificar-release-ci.ps1 -ProbarAvisos` prepara una APK efímera cuya WebView permite inspección local. El guion exige un emulador Android 16, comprueba que HomeGym está en primer plano, localiza el botón único y visible dentro de «Mis recordatorios» y envía el toque a ese punto. El permiso, la programación y el retiro siguen comprobándose en Android. El ensayo restaura la configuración habitual, comprueba ambas APK y cierra el túnel de inspección al terminar. La APK de distribución normal no habilita la inspección.

Con el toque de respaldo, el emulador concedió `POST_NOTIFICATIONS` por el diálogo del sistema y registró una alarma activa de HomeGym vinculada a `TimedNotificationPublisher`. Tras guardar la desactivación, la primera comprobación observó cero alarmas. Después de relanzar la app, el guion detectó una alarma y detuvo el ensayo. Falta identificar si la nueva alarma sigue activa y qué preferencia recuperó la app. [Resultado de permiso y programación](https://github.com/rseguranot/HomeGym/actions/runs/50190781395/job/154787256299).

El ensayo comprueba ahora la casilla de la WebView y el estado guardado antes y después de relanzar. Para confirmar que una alarma pertenece a los avisos, cruza la cola activa con el UID, el `PendingIntent`, el código de solicitud y el receptor. Un registro de otro receptor identificado se cuenta por separado. Si falta evidencia para atribuir una alarma, el ensayo queda inconcluso. [Formato de AlarmManager en Android 16](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-16.0.0_r1/apex/jobscheduler/service/java/com/android/server/alarm/Alarm.java#L231).

La comprobación posterior reprodujo un problema de persistencia. La casilla cambió a apagada, la WebView confirmó el valor guardado como apagado y AlarmManager mostró cero avisos. Tras reiniciar el proceso, la preferencia volvió a aparecer encendida. El caso se detuvo en esa comprobación. La verificación debe conservar el reinicio y exigir que el valor apagado se mantenga. [Evidencia de persistencia](https://github.com/rseguranot/HomeGym/actions/runs/50193425989/job/154796271232).

En la compilación de prueba con el puente nuevo, Android guarda las preferencias de avisos de cada perfil de demo en `SharedPreferences` privadas. La primera lectura importa la preferencia anterior únicamente si el perfil aún no tiene un registro nativo. HomeGym espera la confirmación del guardado antes de cerrar el panel y programar o retirar avisos.

Android 16 completó el reemplazo de 0.14.0 a 0.15.0 y conservó el plan de Ana. El emulador concedió `POST_NOTIFICATIONS` y registró una alarma de HomeGym. Tras desactivar, se comprobó la retirada de la alarma. Al reiniciar, la preferencia nativa y la casilla seguían apagadas, el permiso seguía concedido y las lecturas de AlarmManager confirmaron cero avisos del publicador durante la ventana de observación. Siguen pendientes la entrega y la pantalla bloqueada en un teléfono físico. [Migración y persistencia de avisos en Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50195944379/job/154804876011).

El ensayo opcional `-ProbarAvisos -ProbarEntregaAviso` usa un AVD Android 16 desechable, sin red predeterminada. Tras comprobar que el aviso dominical está pendiente, va a Inicio de Android, adelanta el reloj del emulador y espera que NotificationManager muestre el aviso activo con el mismo identificador. Comprueba el título y el mensaje genéricos y que Android retire la notificación al desactivar los avisos. Restaura el reloj y la configuración de hora automática. El ensayo verifica la entrega tras un salto de reloj. La cadencia normal, el sonido y la presentación en pantalla bloqueada siguen pendientes en un teléfono físico. [Alarmas inexactas en Android](https://developer.android.com/develop/background-work/services/alarms).

Si el plan tiene otras alarmas, el ensayo de salto identifica el único aviso de domingo a las 17:00 comparando las horas en la zona del propio Android. Después de observar la entrega verifica que esa alarma salió de la cola. La desactivación posterior vuelve a exigir que se retiren todos los avisos de HomeGym. Un horario ausente o ambiguo detiene la prueba. [Conversión de fecha en Android](https://android.googlesource.com/platform/external/toybox/%2B/refs/heads/main/toys/posix/date.c).

La rama `codex/verificacion-android-entrega-aviso` ejecuta `-ProbarAvisos -ProbarEntregaNormal`. Después de retirar los avisos habituales, la WebView de prueba prepara un aviso sintético con el plugin nativo, para dentro de 90 segundos, y comprueba su entrada en AlarmManager. Luego deja el lanzador en primer plano y espera hasta cinco minutos. El ensayo exige un reloj de Android que avance al ritmo del tiempo transcurrido, el aviso activo con el ID y el contenido genérico previstos, y la retirada de la alarma pendiente. Cinco minutos es el plazo del AVD interactivo para esta prueba. La entrega con el sistema dormido, el sonido y la pantalla bloqueada requieren el teléfono. [Alarmas inexactas en Android](https://developer.android.com/develop/background-work/services/alarms#set-inexact).

La ejecución de `382bf71` pasó en Android 16 sin red. Después de la actualización firmada y la retirada de tres alarmas habituales, AlarmManager registró un aviso sintético pendiente. NotificationManager confirmó el aviso activo con el contenido genérico esperado y AlarmManager volvió a mostrar cero avisos. Entre las dos muestras transcurrieron unos 2 min 37 s con el reloj normal y el lanzador en primer plano. La entrega con el teléfono dormido o bloqueado y el sonido siguen pendientes. [Ejecución aprobada con reloj normal](https://github.com/rseguranot/HomeGym/actions/runs/50823852474/job/156853116190).

Tras retirar ese aviso, el mismo ensayo programa dos alarmas ficticias para la misma hora. Ambas pasan por AlarmManager. Adelanta el reloj hasta dentro del silencio del segundo aviso y comprueba que el primero aparece en NotificationManager. El receptor debe registrar que suprimió el segundo y su identificador no debe aparecer entre las notificaciones activas. Al volver a HomeGym se comprueba la retirada de la notificación de control. Este tramo depende del receptor preparado al sincronizar la APK de ensayo.

El ensayo del 18 de diciembre sí observó la entrega del aviso dominical. El diálogo siguió abierto tras el toque de guardado al desactivar, antes de iniciar el tramo de silencio. Cuando UI Automator no expone el botón, el arnés ahora verifica su foco y pulsa Enter. La prueba aún exige que cierre el diálogo y que el puente nativo confirme el guardado. [Registro del ensayo](https://github.com/rseguranot/HomeGym/actions/runs/50290230080/job/155118243846).

La repetición con `bf5099a` pasó en Android 16. Tras actualizar de 0.14.0 a 0.15.0, se conservó el plan ficticio. Android entregó el aviso dominical con contenido genérico. Al desactivar los avisos, la notificación desapareció y la preferencia siguió apagada tras relanzar, con el permiso intacto. En el tramo de silencio, AlarmManager despachó ambas alarmas preparadas para la misma hora. HomeGym publicó la de control y suprimió la que llegó durante el intervalo de silencio. Al volver a HomeGym también se retiró la notificación de control. Se usó el reloj adelantado del emulador. Quedan la entrega con reloj normal, la pantalla bloqueada y el sonido en un teléfono físico. [Ensayo completo en GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50294118516/job/155131380433).

La primera ejecución confirmó el permiso y la programación, pero agotó la espera de la notificación. El lector esperaba una sangría distinta de la que AOSP usa para los elementos de la lista activa. La corrección actualiza la muestra de regresión y, si se agota la espera, registra si la alarma original sigue pendiente y si existe una clave activa del mismo usuario, paquete e identificador. [Primera ejecución](https://github.com/rseguranot/HomeGym/actions/runs/50202716326/job/154827696856). [Formato de la lista activa en Android 16](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-16.0.0_r1/services/core/java/com/android/server/notification/NotificationManagerService.java#L7300).

Con el lector corregido, Android 16 publicó el aviso dominical en segundo plano tras adelantar el reloj del AVD. NotificationManager confirmó el identificador, el título «Nueva semana disponible» y el mensaje «Abre HomeGym para revisar el plan semanal.». Al desactivar los avisos, desapareció esa notificación, se conservó el permiso y no reaparecieron las alarmas al relanzar HomeGym. Queda verificar la entrega con el reloj normal, el sonido y la pantalla bloqueada en un teléfono físico. [Ensayo aprobado en GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50204445743/job/154833370234).

```powershell
git push origin HEAD:refs/heads/codex/verificacion-android-api34
git push origin HEAD:refs/heads/codex/verificacion-android-api24
```
