# HomeGym · Actualizaciones privadas de Android

E1 consulta el canal de prueba `updates/android-debug.json` en la rama `codex/e1-homegym` mediante HTTPS de GitHub al abrir Android y recuperar el foco. El objeto vacío indica que aún no hay una versión posterior anunciada. Mantener esta rama mientras se use ese canal. Solo se consulta un archivo público de metadatos sin credenciales, con un tiempo de espera de ocho segundos. El acceso a las imágenes y a la APK con fotos sigue siendo privado. La URL de consulta se puede sustituir al compilar con `VITE_ANDROID_UPDATE_URL` o desactivar asignando una cadena vacía. Para distribuir la aplicación familiar usar un canal HTTPS propio con descarga autenticada y firma de distribución.

En la web, servir `dist/` por HTTPS en un origen dedicado. Publicar los recursos con hash antes del HTML y al final `sw.js`, con revalidación para ambos archivos. El navegador prepara la copia local, verifica cambios al volver a la ventana y cada hora, y ofrece «Actualizar ahora» cuando la versión siguiente está lista. La aceptación conserva IndexedDB. Esta ruta solo se activa en la web de producción. La APK mantiene su contenido empacado y requiere confirmar la instalación en Android.

Las direcciones y la suma de este ejemplo son ficticias.

## Contrato del manifiesto

La aplicación consulta por HTTPS un endpoint configurable, por ejemplo `https://actualizaciones.example.test/android/version.json`. El servidor responde a `GET` con un estado de éxito y un objeto JSON.

```json
{
  "version": "0.2.0",
  "url": "https://actualizaciones.example.test/android/0.2.0/descargar",
  "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
}
```

| Campo | Regla |
| --- | --- |
| `version` | Tres enteros separados por puntos, sin ceros iniciales, sufijos ni prefijos. Debe superar a la versión instalada. Por ejemplo, `0.10.0` supera a `0.9.9`. |
| `url` | Página HTTPS de descarga con el mismo origen que el manifiesto, incluido el puerto efectivo. La página controla el acceso al APK. El verificador descarta rutas que terminan en `.apk`. |
| `sha256` | 64 dígitos hexadecimales del APK final firmado. Se admiten mayúsculas y minúsculas. |

Usar rutas absolutas sin usuario, contraseña, parámetros de consulta ni fragmentos en ambas direcciones. Para separar canales se pueden usar rutas diferentes. Mantener tokens, enlaces firmados, claves y contraseñas fuera del código, del manifiesto, de las variables públicas de Vite y del repositorio.

## Integración desde React

Importar `checkAndroidUpdate` desde [src/updates/android.ts](../src/updates/android.ts). Invocar `await checkAndroidUpdate(endpoint, __VERSION__)` únicamente en la variante Android correspondiente, con el endpoint configurado. El módulo no consulta la red al importarlo.

La consulta omite credenciales, evita la caché HTTP y rechaza redirecciones sin seguirlas. El plazo de ocho segundos incluye la lectura del JSON. Si la WebView y el manifiesto tienen orígenes distintos, configurar el servidor para permitir la lectura del manifiesto desde el origen de la app. Excluir esta ruta de cualquier caché de la aplicación.

- Con un resultado válido, ofrecer la versión y el SHA-256. Abrir la página únicamente si la persona lo solicita.
- Con `null`, conservar la pantalla y el plan actuales. Puede tratarse de una versión igual o anterior, una configuración inválida, una respuesta incorrecta o una consulta fallida. Evitar afirmar que la versión instalada es la última.

En Android, `Updates` distingue un fallo temporal de la retirada del anuncio. Si se corta la red al volver de Ajustes, una APK ya verificada sigue disponible mientras dure la misma sesión de la app y el permiso del comprobante nativo siga vigente. La persona debe pulsar de nuevo **Instalar actualización**. Una respuesta sin versión posterior, un 404 o un manifiesto inválido retiran la oferta.

La consulta valida los metadatos. En los paquetes Android con el complemento instalado, la pantalla ofrece **Verificar APK descargada** después de anunciar una versión. Descarga el archivo desde el portal autorizado y elígelo en el [selector de documentos de Android](https://developer.android.com/guide/topics/providers/document-provider). La aplicación compara el SHA-256, el paquete, la versión y los firmantes actuales con los de la app instalada. La comparación de firmas usa la información del [administrador de paquetes de Android](https://developer.android.com/reference/android/content/pm/PackageManager#GET_SIGNING_CERTIFICATES).

Solo después de verificar, **Instalar actualización** abre el instalador del sistema para que la persona confirme. Si Android requiere permiso para instalar desde HomeGym, la app indica cómo habilitarlo desde Ajustes y espera un nuevo toque. La copia de trabajo queda en almacenamiento privado. El instalador recibe acceso temporal únicamente a esa copia. Las APK se entregan como archivos únicos firmados y con la misma clave que la instalación anterior.

## Portal de descarga del piloto

El anuncio apunta a la raíz del piloto por HTTPS. Después de entrar con Google y completar la invitación, abre **Mi perfil**. El botón **Preparar APK de Android** aparece cuando el servidor confirma que la entrega está habilitada para la cuenta. El modo de preparación del bucket y las familias fuera de la entrega dejan ese botón oculto. La consulta de la cuenta indica solo la disponibilidad. Al pulsar el botón, la API vuelve a comprobar la membresía en una de las familias habilitadas. El enlace permite descargar una versión exacta del objeto durante dos minutos. La baja de una cuenta impide emitir enlaces nuevos. Un enlace ya emitido sigue funcionando hasta vencer si se comparte. [Vigencia y acceso mediante enlaces prefirmados de S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)

La API comprueba el permiso antes de firmar y otra vez antes de responder. Si el integrante sale de la familia durante la firma, recibe un rechazo sin enlace. El laboratorio verifica la firma de una versión exacta con el SDK y credenciales ficticias, e intercepta la descarga en el navegador. [Prueba de salida durante la firma](../tests/accounts/android-release.test.ts) · [Ensayo del portal](../scripts/check-oauth.mjs).

Para preparar el bucket sin abrir la ruta de descarga, indica a CDK un archivo JSON local mediante `HOMEGYM_ANDROID_RELEASE_CONFIG` con el contenido `"prepare"`. El bucket privado aparece como `AndroidReleaseBucketName`. Al configurar la entrega, sustituye el contenido por este formato con los datos de la APK firmada y las familias autorizadas.

```json
{
  "key": "releases/HomeGym-0.15.0.apk",
  "objectVersion": "VersionIdFicticio",
  "version": "0.15.0",
  "versionCode": 15,
  "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "families": ["00000000-0000-4000-8000-000000000001"]
}
```

Guarda el archivo de configuración fuera del repositorio. La función del piloto puede leer solo ese objeto con ese ID de versión. Para retirar la entrega, vuelve a `"prepare"` y retira el anuncio. El bucket y sus archivos se conservan. [Permisos para leer una versión concreta de un objeto de S3](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)

## Publicación privada

1. Coordinar `version` en `package.json` con `versionName` en `android/app/build.gradle`. Incrementar `versionCode` respecto de la entrega instalada y sincronizar el contenido web según la [guía de compilación](compilacion-pruebas.md).
2. Generar la variante de distribución con el mismo identificador `com.rseguranot.homegym` y la misma clave de firma de la entrega privada anterior. Mantener la clave y su respaldo fuera del repositorio. Reservar `com.rseguranot.homegym.debug` para las pruebas independientes.
3. Verificar la firma del APK final y comparar la huella del certificado con la registrada para la entrega anterior. Guardar el APK en el bucket privado y registrar el ID de la versión exacta que devuelve S3.
4. Generar ambos archivos JSON a partir del APK firmado con `preparar-publicacion-android.ps1`. Habilitar primero el portal y comprobar la descarga. El manifiesto solo contiene metadatos que se pueden consultar sin credenciales.
5. Probar que una persona sin permiso no obtiene el APK. Con una cuenta de prueba autorizada, comprobar la suma del archivo descargado y la actualización manual sobre la versión anterior. Verificar que se conservan los perfiles ficticios y sus planes.
6. Publicar al final el manifiesto con los tres campos de esa misma entrega. Ante un problema, retirar el anuncio y preparar una versión corregida superior. El cliente descarta las versiones anteriores.

### Preparar los metadatos de una entrega

Ejecuta el comando desde la raíz del repositorio. El ejemplo usa valores ficticios y presupone que `dist` coincide con la APK nueva.

```powershell
$release = @{
    Apk = 'private/HomeGym-0.15.0-release.apk'
    Anterior = 'private/HomeGym-0.14.0-release.apk'
    CertificadoSHA256 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    Portal = 'https://piloto.example.test/'
    EndpointManifiesto = 'https://piloto.example.test/updates/android.json'
    ClaveObjeto = 'releases/HomeGym-0.15.0.apk'
    VersionId = 'VersionIdFicticio'
    Familias = @('00000000-0000-4000-8000-000000000001')
}
./scripts/preparar-publicacion-android.ps1 @release
```

El script escribe `manifest.json` y `release-config.json` en una carpeta nueva bajo `private`. Usa el segundo como entrada de `HOMEGYM_ANDROID_RELEASE_CONFIG` y reserva el primero hasta que la descarga autorizada funcione. Si es la primera APK de distribución, sustituye `Anterior` por `PrimeraDistribucion = $true`. Esta opción sigue exigiendo una firma válida con el certificado esperado.

Después de comprobar la descarga autorizada y rechazar la descarga de una cuenta ajena, sintetiza `HomeGymPilotWeb` con `HOMEGYM_PILOT_ANDROID_MANIFEST` apuntando al `manifest.json` de esa misma entrega. Usa la salida `PilotOrigin` con la barra final como `Portal` y ese mismo origen con `/updates/android.json` como `EndpointManifiesto`. La función del sitio devuelve únicamente el anuncio desde la ruta exacta y desde el dominio configurado, con `Cache-Control: no-store` y permiso de lectura para el origen `https://localhost` de la APK. Las solicitudes del anuncio se resuelven en CloudFront. [Respuestas desde una función de CloudFront](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/function-code-choose-purpose.html).

Revisa el diff de esa pila antes de publicar. Solo debe cambiar el código de su función. Tras la publicación comprueba el JSON sin credenciales y desde la APK de prueba. Para retirar el anuncio, quita `HOMEGYM_PILOT_ANDROID_MANIFEST` y vuelve a aplicar la plantilla del sitio. Sin ese parámetro la ruta responde 404. El publicador del frontend excluye el manifiesto y la APK.

Una vez habilitada la descarga privada, verifica el entorno antes y después de publicar el anuncio. Usa el JSON de salidas de `HomeGymAccounts` y los orígenes de las dos distribuciones. La primera comprobación exige que el anuncio aún no esté publicado. La segunda coteja la versión, la URL y el SHA-256, además del permiso de lectura de la WebView de Android. Ambas verifican que la ruta de descarga rechace accesos sin sesión y desde la demo, y que la demo carezca de anuncio. Después de la primera comprobación, la prueba con una cuenta ficticia invitada sigue siendo necesaria para confirmar los bytes y la firma de la APK.

```powershell
npm.cmd run pilot:check -- $salidas $origenPiloto $origenDemo --en-vivo --android apagado
npm.cmd run pilot:check -- $salidas $origenPiloto $origenDemo --en-vivo --android $rutaManifiesto
```

Durante la publicación privada, añade los tres parámetros del bucket preparado. Usa `AndroidReleaseBucketName` de la pila aislada y su cuenta y región. Con estos parámetros el script comprueba la cuenta del perfil `personal`, descarga la versión exacta bajo el propietario indicado y compara su longitud y SHA-256 con la APK local ya verificada. Solo genera los JSON si coincide y retira el archivo temporal al terminar. Sin estos parámetros, el mismo comando sirve para preparar metadatos sin conexión a AWS.

```powershell
./scripts/preparar-publicacion-android.ps1 @release `
    -BucketPrivado 'homegym-release-ficticio' -CuentaAws '000000000001' -RegionAws 'us-east-1'
```

La prueba hace un GET de S3, sujeto a los cargos de solicitud y transferencia aplicables. La verificación del enlace desde el portal sigue usando una cuenta ficticia invitada. [Lectura de una versión exacta en S3](https://docs.aws.amazon.com/cli/latest/reference/s3api/get-object.html) · [Tarifas de S3](https://aws.amazon.com/s3/pricing/).

El ensayo de CI compila dos APK de prueba y las firma con una identidad efímera. Comprueba que el reporte de la APK final coincida con los JSON y que CDK acepte ese contexto. El trabajo descarta la clave efímera. [Referencia de las opciones de firma de Android](https://developer.android.com/tools/apksigner)

## Prueba local

`npm.cmd test -- tests/domain/android-update.test.ts tests/ui/native-update-ui.test.tsx` comprueba los metadatos, la selección y la confirmación por separado, el permiso requerido y las guardas durante el guardado o entrenamiento. El puente y el instalador se simulan en estas pruebas.

La instalación física requiere dos APK de la misma identidad, un manifiesto temporal con acceso a su portal de prueba y un dispositivo Android autorizado. Probar archivo correcto, otro paquete, una copia alterada, versión anterior, cancelación y permiso de fuentes externas desactivado. Verificar que el plan siga disponible al abrir la nueva versión.

### Prueba del manifiesto

`npx.cmd vitest run tests/domain/android-update.test.ts` usa HTTP simulado y un reloj de prueba. No requiere un servidor de actualizaciones, una clave de firma ni un teléfono.
