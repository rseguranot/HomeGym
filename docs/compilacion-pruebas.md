# HomeGym · Compilación y pruebas

## Demo de Alimentación 0.4.0

Usar `codex/e4-alimentacion`, `versionCode 4` y `versionName 0.4.0`. Compilar con `npm.cmd run android:sync` después de recuperar los [medios privados](pantallas.md). Para empaquetar las imágenes en Windows usar el artefacto verificado de esta versión, con su propio `SHA256SUMS`, y seguir el procedimiento local de firma de depuración. Guardar por separado las copias 0.3.0. Probar el [recorrido de comidas](alimentacion-e4.md) tras actualizar con la misma firma y sin desinstalar. El paquete de CI usa iconos cuando faltan fotos. No se activa un canal de distribución ni se envía automáticamente esta APK.

El [flujo de 0.4.0](https://github.com/rseguranot/HomeGym/actions/runs/50023461645) generó la APK base para `48f033b`. Localmente pasaron 765 pruebas de la aplicación, 48 recorridos móviles y 6 pruebas de cuentas. Además, en dos ensayos locales con Chromium y WebKit se abrió Compra conjunta, se canceló la edición y se retiró el permiso. Se comprobó desde la segunda cuenta que desaparecía la proyección compartida.

Se verificaron las sumas del artefacto de GitHub y de la APK base. El paquete local con fotos conserva 411 entradas y agrega los 59 archivos web, incluidas 33 fotos de platos. El ZIP se comparó archivo por archivo con `dist`. Las APK locales 0.3.0 y 0.4.0 verificaron las firmas v2 y v3 y comparten certificado. Queda pendiente la instalación sobre un teléfono físico. Estas sumas corresponden a las copias locales, que pueden diferir al recompilar en otra computadora.

```text
D874404C95AC17EC2A1107CBBD0B1C4B41D851DE4B37B3F91994BE603347072F  HomeGym-0.4.0-debug.apk
CA19DF746873B7DD9D122CE79F38F197791EE458DEC72722391DDB1BDB38D0B0  HomeGym-web-0.4.0.zip
```

## Demo de entrenamiento 0.3.0

Usar la rama `codex/e3-entrenamiento`. El manifiesto nativo cambia a `versionCode 3` y `versionName 0.3.0`. El archivo local `private/HomeGym-debug.apk` se vuelve a generar con el artefacto de la compilación de esta versión y la clave de prueba local. Los hashes de la versión 0.1.0 son históricos. No reutilizar el APK base anterior. El botón de actualización Android solo se ofrece si el canal tiene publicada una versión superior compatible. No se publicó una actualización remota para esta demo.

Antes de distribuir, comprobar en Android real la instalación sobre la copia previa de la misma firma, persistencia del perfil y recuperación en modo avión. No desinstalar para resolver firmas diferentes. La demo local no sustituye el paquete familiar firmado.

Se verificó el [flujo de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/49960456598) para el commit `24e8e34`. Pasaron 493 pruebas de la aplicación, 38 recorridos móviles, 4 de cuentas y 9 comprobaciones de infraestructura en local. Tras integrar las imágenes privadas se verificaron las firmas v2 y v3, 411 entradas preservadas, 26 archivos web y la igualdad de cada archivo del ZIP con la compilación. Los hashes corresponden a estas copias locales de prueba.

```text
046A4AE751621789B95EF6C4E365F0D74F3D7594A724CAADF00B7C67B1CB83ED  HomeGym-0.3.0-debug.apk
7E5F5B5DFED0F4A37BA159668CAAA8CDB604212BFE5F90C971C0613DB4EEC82B  HomeGym-web-0.3.0.zip
```


## Copias locales con medios privados · 1f8122e

Se recompiló la web predeterminada de demostración con los cambios de [integración](https://github.com/rseguranot/HomeGym/commit/1f8122e618a7ef7b05222f43aecebf334daf40ab). Se usó la misma base nativa de E1 y la misma clave local de depuración. La comprobación verificó las firmas v2 y v3, 411 entradas nativas preservadas y 22 archivos web. También se comparó cada archivo del ZIP local con `dist/`. Los módulos de servidor y el laboratorio de cuentas se ejecutan por separado. Estas copias mantienen la versión 0.1.0 y no se anunciaron como actualización remota.

```text
27064BF077CA904242C15835F021CA473D90F877F2F15809EE9DAB111241DCBA  HomeGym-debug.apk
4AE92732B344FEA04C934493E7BC65B211F6615819D0A211E9A91E40CE6D12C5  HomeGym-web-1f8122e.zip
```

## Resultado de la demostración 0.1.0

El código de [5949c5f](https://github.com/rseguranot/HomeGym/commit/5949c5f27f87f99ff40e1b25b6987bf7db642c44) pasó localmente 118 pruebas de Vitest y 32 casos de Playwright en Chromium y WebKit. La [ejecución en GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/49944938713) produjo el artefacto Android de depuración. Se comprobaron el hash del ZIP publicado por Actions y el SHA-256 de la APK de origen. Si el artefacto expira, repetir el flujo en la misma revisión de código.

La copia de prueba con medios privados se reconstruyó en Windows con JDK 21 y las bibliotecas de Android. Pasó la verificación de firmas v2 y v3, conservación de las 411 entradas ajenas a la web, alineación y comparación de los 20 archivos de `dist/`. Las sumas siguientes identifican estas copias locales. Al volver a generar la clave o los paquetes, las sumas pueden cambiar.

```text
25CFDFD0D9341391B158AF505FE035637D46FCA75F973F736FE922A41268B136  HomeGym-debug.apk
E32F01E15A704588A6C878F85D781287B7B758DE606C603007E371F95C3660E7  HomeGym-web-0.1.0.zip
```

WebKit y Chromium comprobaron la apertura sin red después de la primera carga, la actualización confirmada y la conservación del cuestionario. En una simulación del puente Android en Chromium se comprobó la consulta vacía, la oferta de una versión posterior y el rechazo de una página de otro origen. El canal HTTPS de prueba respondió con el manifiesto vacío. Quedan pendientes las pruebas en hardware, la instalación sobre una versión anterior y la distribución privada para familias.

Las capturas ficticias `e1-acceso-v1.png`, `e1-semana-v1.png` y `e1-inicio-v1.png` están en el [inventario privado de la entrega](medios-e1.sha256). Recuperarlas con `.\scripts\recuperar-medios.ps1` desde la raíz.

## Preparación inicial

La primera entrega usa perfiles ficticios y datos locales. El identificador de producción reservado es `com.rseguranot.homegym`. La variante `debug` se instala por separado como `com.rseguranot.homegym.debug`.

**Verificación inicial en Windows, 16 de diciembre de 2026.** Se verificaron el JDK y el Wrapper con PowerShell y Git Bash. Gradle reconoció `assembleDebug` y `connectedDebugAndroidTest`. La sincronización de Capacitor pasó con el contenido local y también en una copia de los archivos visibles para Git, sin fotografías privadas y usando las dependencias ya instaladas. El intento de compilación del APK se detuvo con `SDK location not found`. En ese equipo queda pendiente la revisión de la licencia del SDK, la instalación de los paquetes y la prueba del APK.

## APK local con fotografías para pruebas privadas

El flujo [HomeGym E1](../.github/workflows/e1.yml) de GitHub Actions genera un APK de verificación sin fotos privadas. En Windows se puede combinar ese APK con la web local sin instalar el SDK. La salida `private/HomeGym-debug.apk` contiene imágenes privadas y usa una clave de depuración. **Solo para pruebas locales. No compartir, publicar ni usar para distribución.**

1. Obtener el artefacto `HomeGym-demo-debug` de la ejecución de confianza correspondiente a la versión nativa. Colocar juntos `app-debug.apk` y `SHA256SUMS` en `private/ci/`. Conservar ambos originales. El hash detecta errores de copia, pero por sí solo no acredita el origen del artefacto.
2. Preparar el JDK 21 en `%LOCALAPPDATA%\HomeGym\jdk-21`. Usar PowerShell 7.2 o superior y una compilación web local completa. Si hay cambios web, ejecutar `npm.cmd run build -- --mode android` con las imágenes de prueba disponibles. El script exige `dist/media/desayunos.webp`, los cuatro WebP de personajes y ejercicios, los dos íconos web y el resto de la compilación. Rechaza el antiguo `bowl.webp`.
3. Desde la raíz ejecutar el primer comando para crear el APK y el segundo para volver a verificarlo sin sobrescribirlo. Repetir ambos tras cambiar la base de CI o recompilar la web.

```powershell
pwsh.exe -NoProfile -File .\scripts\apk-local.ps1
pwsh.exe -NoProfile -File .\scripts\apk-local.ps1 -Verificar
```

[El script](../scripts/apk-local.ps1) usa `apksig` y `zipflinger` 8.13.0 junto con `annotations` 31.13.0. Primero busca los JAR en la caché de Gradle. Si faltan, los obtiene del repositorio Maven de Google en `%LOCALAPPDATA%\HomeGym\apk-tools` y comprueba sus SHA-256 antes de ejecutarlos. No modifica Gradle ni el SDK.

[El empaquetador](../scripts/ApkLocal.java) comprueba el SHA-256 de CI, la firma, el identificador `com.rseguranot.homegym.debug` y que el manifiesto habilite la depuración. Sustituye el contenido de `assets/public/` por `dist/`, sin incorporar archivos externos. Comprueba la versión de la caché de `sw.js`, compara las entradas web y conserva los bytes comprimidos de todas las demás entradas. Antes de firmar aplica la [alineación de Android](https://developer.android.com/tools/zipalign) a los archivos sin comprimir, 4 bytes en general y 16 KiB para bibliotecas compartidas. Después comprueba la alineación, las firmas v2 y v3 y el certificado local. Solo entonces reemplaza la salida anterior. Si falla una comprobación, una copia anterior puede seguir presente.

La primera ejecución crea una identidad de depuración estable fuera del repositorio en `%LOCALAPPDATA%\HomeGym\apk-debug`. La carpeta está restringida al usuario de Windows y la contraseña del almacén se protege con DPAPI. Conservar esa identidad para las actualizaciones locales. La firma de CI es distinta y una instalación de CI puede impedir actualizar directamente con la copia local. Para comparar ambas, usar dispositivos de prueba distintos. Los comandos imprimen las huellas SHA-256 del certificado y del APK. La prueba de instalación y apertura en Android se hace por separado.

## Entorno local en Windows x64

| Herramienta | Versión o ajuste |
| --- | --- |
| Node.js y npm | Node 22.12 o superior para cubrir [Capacitor 8](https://capacitorjs.com/docs/v8/updating/8-0) y Vite según `package-lock.json`. Se usó Node 26 con npm 11 para generar `android/`. |
| Capacitor | CLI, Core y Android 8.7.1 fijados en el proyecto. |
| JDK | 21, con `java` y `javac`. Se comprobó [Eclipse Temurin](https://adoptium.net/temurin/releases/?version=21&os=windows&arch=x64&package=jdk) 21.0.13.1+2 para Windows x64. |
| Android SDK | Command-line Tools, Platform-Tools, plataforma 36 y [Build Tools 35.0.0 para AGP 8.13.0](https://developer.android.com/build/releases/agp-8-13-0-release-notes). Android mínimo API 24, compilación y destino API 36. |
| Gradle | [Wrapper](https://docs.gradle.org/current/userguide/gradle_wrapper.html) 8.14.3 con SHA-256 de la distribución en `android/gradle/wrapper/gradle-wrapper.properties`. No se necesita Gradle global. |

En una máquina nueva, descargar el ZIP del JDK y comparar `Get-FileHash -Algorithm SHA256` con la suma publicada para ese archivo. Extraer el directorio que contiene `bin` en `%LOCALAPPDATA%\HomeGym\jdk-21`. Si ya existe un JDK 21, ajustar la ruta. En PowerShell configurar solo la sesión actual.

```powershell
$env:JAVA_HOME = Join-Path $env:LOCALAPPDATA 'HomeGym\jdk-21'
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\cmdline-tools\latest\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
java.exe -version
javac.exe -version
```

### Preparar el SDK sin instalar un IDE

1. Si faltan las herramientas, abrir [Command line tools only para Windows](https://developer.android.com/studio#command-tools). Google solicita revisar y aceptar su licencia antes de descargar. Esa decisión corresponde a la persona responsable. Si queda pendiente, continuar con las pruebas web.
2. Verificar el SHA-256 del ZIP y colocar el contenido de su carpeta `cmdline-tools` en `$env:ANDROID_HOME\cmdline-tools\latest`. Comprobar que existe `latest\bin\sdkmanager.bat`, sin una segunda carpeta `cmdline-tools` debajo de `latest`.
3. Con [sdkmanager](https://developer.android.com/tools/sdkmanager), instalar los paquetes requeridos. Revisar de forma interactiva cualquier licencia adicional. Si ya están instalados, basta con comprobar las versiones.

```powershell
sdkmanager.bat "--sdk_root=$env:ANDROID_HOME" "platform-tools" "platforms;android-36" "build-tools;35.0.0"
sdkmanager.bat "--sdk_root=$env:ANDROID_HOME" --list_installed
```

## Generar el APK de depuración

Desde la raíz del repositorio, usar `npm.cmd ci` en un clon limpio para reproducir el archivo de bloqueo. Con las dependencias instaladas, repetir la sincronización después de cada cambio web. `android/` ya está creado. El comando `android:sync` compila la web y copia `dist/` al proyecto nativo.

```powershell
npm.cmd run android:sync
if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación o la sincronización web' }
if (!(Test-Path -LiteralPath 'android\app\src\main\assets\public\index.html')) {
    throw 'Falta el contenido web para el APK'
}
Push-Location -LiteralPath android
try {
    .\gradlew.bat assembleDebug
    if ($LASTEXITCODE -ne 0) { throw 'Falló assembleDebug' }
    Get-FileHash -LiteralPath 'app\build\outputs\apk\debug\app-debug.apk' -Algorithm SHA256
} finally {
    Pop-Location
}
```

La primera compilación necesita conexión para resolver Gradle y las dependencias. El resultado esperado es `android/app/build/outputs/apk/debug/app-debug.apk`. Mantener fuera de Git los APK, las firmas, la configuración local, las copias web y las capturas. El JAR del Wrapper forma parte del proyecto. Su hash puede contrastarse con el [SHA-256 oficial](https://services.gradle.org/distributions/gradle-8.14.3-wrapper.jar.sha256).

## GitHub Actions con el SDK preinstalado

En la revisión inicial, [`ubuntu-latest` x64](https://github.com/actions/runner-images#available-images) apunta a [Ubuntu 26.04](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2604-Readme.md). La imagen publica JDK 21, Android 36, Platform-Tools y Build Tools 35.0.0. La etiqueta puede cambiar. Verificar esos archivos en cada ejecución y dejar que falle la comprobación si falta alguno. El flujo no necesita ejecutar `sdkmanager` ni aceptar licencias.

Tras descargar el repositorio y seleccionar Node 26, usar Bash desde la raíz. El siguiente bloque permite repetir la compilación con comprobaciones adicionales. La invocación con `sh` evita depender del permiso de ejecución de un archivo creado en Windows.

```bash
set -euo pipefail
export JAVA_HOME="$JAVA_HOME_21_X64"
export PATH="$JAVA_HOME/bin:$PATH"
tools="$ANDROID_HOME/build-tools/35.0.0"
test -x "$JAVA_HOME/bin/javac"
test -s "$ANDROID_HOME/platforms/android-36/android.jar"
test -x "$ANDROID_HOME/platform-tools/adb"
test -x "$tools/aapt2"
test -x "$tools/apksigner"

npm ci --include=dev --include=optional
npm run android:sync
test -s android/app/src/main/assets/public/index.html
test -s android/capacitor-cordova-android-plugins/cordova.variables.gradle
sh android/gradlew -p android :app:assembleDebug --no-daemon -Pandroid.builder.sdkDownload=false

apk=android/app/build/outputs/apk/debug/app-debug.apk
test -s "$apk"
"$tools/apksigner" verify "$apk"
"$tools/aapt2" dump badging "$apk" | grep -F "package: name='com.rseguranot.homegym.debug'"
unzip -t "$apk" assets/public/index.html
sha256sum "$apk"
```

Actions ya produjo un APK de verificación sin fotos y comprobó su firma con [`apksigner`](https://developer.android.com/tools/apksigner). El bloque anterior añade una comprobación del identificador con [`aapt2`](https://developer.android.com/tools/aapt2) y de la presencia de la web en el APK. Una clave de depuración nueva en cada máquina puede impedir actualizar una instalación anterior con `adb install -r`.

### Archivos necesarios en un clon limpio

- Conservar en Git el Wrapper completo, incluido el JAR, `android/.gitattributes`, los archivos Gradle, el manifiesto, las clases Java, los recursos XML de HG y [`public/hg.svg`](../public/hg.svg). El script POSIX debe conservar saltos de línea LF.
- `npm run android:sync` genera `dist/`, la copia en `android/app/src/main/assets/`, `res/xml/config.xml` y `android/capacitor-cordova-android-plugins/`. Son archivos locales ignorados. Si falta `cordova.variables.gradle`, revisar primero la sincronización de Capacitor.
- `scripts/media.mjs` genera los PNG de la web desde el SVG. Las fotografías privadas y las imágenes derivadas de `public/media/` no se incluyen en Git. Un clon sin originales privados compila la variante web sin esas fotografías.

## Ícono y arranque de Android

Los trazados de [`hg_paths.xml`](../android/app/src/main/res/values/hg_paths.xml) proceden de `public/hg.svg` y conservan su paleta, inclinación y recorte. Para actualizar el arte, partir del SVG aprobado. El trazado actual aplica a cada punto y control de curva la transformación `x' = 15 + x − tan(17°) × y`, `y' = 29 + y`. Conservar la regla `evenOdd` de la G.

- En API 24 y 25 se usa el vector clásico de `mipmap-anydpi/ic_launcher.xml`, con fondo grafito y esquinas redondeadas.
- Desde API 26, `mipmap-anydpi-v26/ic_launcher.xml` combina el fondo grafito con `drawable/hg_foreground.xml`. El área original de 100 × 100 se centra en un lienzo de 180 × 180 para mantener las letras dentro de la [zona segura del ícono adaptativo](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive). La [pantalla de arranque](https://developer.android.com/develop/ui/views/launch/splash-screen) reutiliza el vector.

En Windows, el compilador de recursos de AGP 8.13.0 procesó los XML y los trazados del vector clásico coincidieron con el SVG al compararlos a 1000 × 1000. Estas pruebas no cubren el enlazado de recursos ni el renderizado en el dispositivo.

## Comprobaciones

**Android.** Usar un emulador o un teléfono de pruebas autorizado, con WebView actualizado. Con un solo dispositivo conectado, ejecutar desde la raíz del repositorio.

```powershell
adb.exe devices
adb.exe install -r android\app\build\outputs\apk\debug\app-debug.apk
.\android\gradlew.bat -p android :app:connectedDebugAndroidTest
```

La prueba instrumentada comprueba el sufijo del paquete, el contenido de `public/index.html` y la carga de los recursos de ícono y arranque. Comprobar visualmente las dos letras en el lanzador y durante el arranque en frío en API 24 o 25 y en API 36. Después abrir HomeGym, verificar que carga la interfaz y realizar el recorrido de E1.

**Web e iPhone.** Se puede avanzar con la compilación web y las pruebas de navegador sin el SDK de Android. [Playwright WebKit](https://playwright.dev/docs/browsers#webkit) permite detectar regresiones. Completar la prueba en Safari de un iPhone real con una URL HTTPS accesible. Para probar el modo instalado, [añadir a pantalla de inicio](https://support.apple.com/es-es/guide/iphone/iphea86e5236/ios) antes de empezar el cuestionario. Safari y la app instalada mantienen [almacenamientos separados](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/). Comprobar la reanudación dentro de cada modo.

**Salida de E1.** Repetir la [prueba de salida](plan-desarrollo.md#primera-entrega-para-mostrar-en-el-teléfono) en cada destino. Verificar el rechazo de una invitación con otro correo sin consumirla, el límite de 15 años, la reanudación del cuestionario, tres días sin equipo, un ajuste de horario y otro de desayuno, la activación única del plan y el aislamiento de dos perfiles ficticios. Registrar por separado qué se comprobó en navegador, en APK y en iPhone.
