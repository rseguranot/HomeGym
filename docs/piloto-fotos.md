# Fotos privadas de progreso en el piloto

**Estado de la entrega.** El adaptador autenticado y la normalización están disponibles para pruebas locales con transporte en memoria. [AccountStack](../infra/stack.ts) prepara un bucket privado y su política deniega el acceso a objetos por defecto. La [Lambda de cuentas](../server/lambda.ts) y el simulador público siguen sin ruta de fotos.

**Alcance confirmado.** Solo la persona que guardó la foto puede consultarla o compararla. El administrador familiar y el propietario de HomeGym tampoco pueden consultar fotos ajenas. La foto de perfil, las consultas sobre comidas, el coach y el simulador público quedan fuera de este almacenamiento. Ver [casos de aceptación](alcance-funcional.md).

## Almacenamiento y conservación

- CDK asigna el nombre de un bucket exclusivo del piloto. Tiene bloqueo total de acceso público, ACL deshabilitadas, cifrado SSE-S3 y una política que exige HTTPS. No tiene CORS, sitio web, distribución CloudFront ni salidas para el cliente. Ver [seguridad de S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html).
- El bucket y su política se conservan al eliminar o reemplazar el recurso. La regla de [limpieza de cargas incompletas](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html) permite abortar cargas por partes al cabo de un día. Es una protección adicional. El piloto usa una sola escritura por foto.
- Las fotos completas no caducan automáticamente. Salir del grupo suspende el acceso y conserva el historial. Se eligió un bucket nuevo sin versionado para que [borrar un objeto](https://docs.aws.amazon.com/AmazonS3/latest/userguide/DeletingObjects.html) no deje versiones recuperables. Una eliminación accidental también sería definitiva. Para retirar el piloto habrá que gestionar expresamente esos datos y la política retenida.

## Contrato para el servidor

La integración es opcional. Solo el contexto CDK `progressPhotoAccess` con el valor exacto `enabled` crea el rol `ProgressPhotoAccess` y añade `PROGRESS_PHOTOS_BUCKET` y `PROGRESS_PHOTOS_ROLE_ARN` al entorno privado de la Lambda. No cambia las rutas HTTP. Mantener el acceso cerrado hasta implementar y verificar el flujo siguiente.

1. Verificar el token, la identidad y la membresía activa en el servidor en cada operación. Resolver `snapshot.profile.id` desde la [cuenta vinculada](../server/accounts/model.ts) y verificar el grupo correspondiente. El perfil conserva su identificador al recuperar la cuenta. Nunca usar un correo, el `sub` ni un identificador de titular suministrado por el cliente para construir la clave.
2. Generar un `photoId` aleatorio por foto y validar ambos identificadores como UUID v4 canónicos en minúsculas. La clave interna es `progress/v1/<profileId>/<photoId>`. El registro privado de [Progreso](../src/progress/types.ts) usa `familyId`, `profileId`, `kind: 'photo'`, `date` y `photoId`. Para leer o borrar, verificar la referencia en el índice del titular antes de acceder a S3. Al comparar, comprobar ambas referencias por separado.
3. El rol de ejecución de cuentas solicita [AssumeRole](https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html) en la misma cuenta con tres [etiquetas de sesión](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_session-tags.html) obligatorias y no transitivas. Usar `hgProfileId`, `hgPhotoId` y `hgAction`. Usar un nombre de sesión opaco. IAM limita la forma de los identificadores y bloquea separadores de ruta. **La Lambda es responsable de verificar la titularidad** porque puede elegir las etiquetas. S3 limita cada sesión a una clave exacta y una acción mediante [variables de IAM](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_variables.html).
4. Firmar la solicitud a S3 en la cabecera de autorización desde el servidor. El bucket debe pertenecer a la misma cuenta de AWS. El rol carece de permisos para listar el bucket, modificar ACL o administrar recursos. No entregar credenciales, claves S3 ni enlaces firmados. Servir los bytes con `Cache-Control: private, no-store`. Excluir fotos, identificadores, tokens y cuerpos de los registros de la aplicación.

| Valor de `hgAction` | Uso |
| --- | --- |
| `PutObject` | Validar formato real, tamaño y dimensiones, quitar metadatos y escribir con `ServerSideEncryption: 'AES256'` e `IfNoneMatch: '*'`. Esta [escritura condicional](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) evita sobrescribir. Para sustituir una foto, usar un ID nuevo. |
| `GetObject` | Entregar al titular la foto de su índice privado. Usar la misma autorización para la exportación personal. |
| `DeleteObject` | Eliminar la clave comprobada al borrar una foto, sustituirla o completar el borrado de la cuenta. |

## Índice privado del servidor

Crear `progressPhotos(store, transport)` sobre el [Store](../server/port.ts) principal. Cada operación del titular recibe un `Access` construido por el servidor tras autenticar la solicitud. El [índice](../server/photos/records.ts) verifica la cuenta, el perfil y su membresía activa en cada transacción. El piloto requiere una edad registrada entre 18 y 110 años, incluso si `allowTeens` habilita otros módulos. Una cuenta sin edad registrada tampoco puede acceder a fotos.

| Operación interna | Resultado |
| --- | --- |
| `reserve(access, date, timeZone)` | Reserva una referencia de Progreso. La fecha civil se contrasta con el reloj del servidor. La zona predeterminada es `America/Santo_Domingo`. Una reserva repetida para el mismo día devuelve el mismo ID mientras siga vigente. |
| `confirm(access, photoId, file)` | Recibe `{ format, bytes }`, reclama la reserva y llama a `put`. Verifica de nuevo al titular antes de publicar la referencia. Repetir la confirmación con los mismos bytes devuelve la referencia sin otra escritura. Al reemplazar una foto, la anterior sigue disponible hasta confirmar la nueva. |
| `list(access)` y `read(access, photoId)` | La lista contiene una referencia confirmada por fecha. La lectura devuelve `{ entry, file }` tras comprobar la huella SHA-256 y volver a verificar el acceso y la vigencia de la foto. |
| `exportPhotos(access)` | Iterador asíncrono que entrega una foto propia por vez, en orden de fecha. Si se revoca el acceso durante la descarga, se interrumpe. |
| `remove(access, photoId)` y `eraseAll(access, true)` | Ocultan las referencias antes de borrar los objetos. Si devuelven `{ pending: true }`, quedan borrados por confirmar. El borrado completo bloquea nuevas reservas mientras tenga trabajo pendiente. |
| `retryPending({ maxProfiles, maxDeletes, deadline })` | Operación exclusiva del servidor. Revisa reservas vencidas, cargas interrumpidas y borrados. Usa por defecto hasta 8 perfiles y 8 intentos en 45 segundos. Rota por perfil y procesa hasta un borrado por perfil en cada pasada. Devuelve cuántos perfiles siguen en la cola, incluidas las reservas vigentes. |

El índice `photos:<profileId>` guarda referencias, estado, plazos y huellas. Los bytes solo pasan por el transporte. Se reutiliza el [validador local de contenedores](../server/providers/meal-photo.ts) para JPEG y PNG estáticos de hasta 2 MiB y 2048 píxeles por lado. Rechaza EXIF, comentarios y contenido adicional. No decodifica píxeles ni llama a un proveedor de IA. El [normalizador](../server/photos/normalize.ts) decodifica JPEG y PNG estáticos de hasta 2 MiB con Sharp, aplica la orientación, reduce dimensiones a un máximo de 2048 píxeles por lado y recodifica sin metadatos del usuario. El validador de contenedores comprueba la salida antes de guardarla.

**Límites técnicos iniciales.** Cada índice admite 1000 filas, incluidas las pendientes. Las reservas duran 15 minutos. Una escritura dispone de 60 segundos desde que se reclama la reserva. El transporte debe respetar `deadline` en milisegundos Unix, confirmar `put` solo tras guardar, limitar el tamaño de `get` y tratar como éxito un `delete` de un objeto ya ausente. Una respuesta incierta conserva el trabajo hasta que se pueda descartar una escritura en curso. Una confirmación tardía vuelve a encolar la limpieza. Estos límites son decisiones del piloto.

Si la reserva vence o su fila ya está en retirada, Confirmar devuelve HTTP 410. Si la referencia ya desapareció, devuelve 404. En ambos casos, el formulario conserva la fecha y el archivo mientras permanezca abierto. Solo vuelve a reservar cuando el titular pulsa Guardar foto de nuevo. Ante un fallo de red o una confirmación aún en curso, el siguiente intento usa la misma referencia para evitar otra escritura si la primera confirmación llegó al servidor.

### Integración de la baja y los reintentos

[execute](../server/accounts.ts) registra la eliminación de las fotos en la misma transacción que la baja autorizada. Una salida del grupo conserva el índice.

La cola privada `photos:pending` conserva los identificadores con trabajo incluso después de eliminar la cuenta. Programar `retryPending()` fuera de la transacción y repetirlo periódicamente. Los reintentos de `Store.run` nunca ejecutan el transporte. El índice conserva los registros de borrado hasta que el transporte confirme cada eliminación. La regla de ciclo de vida del bucket no cubre fotos completas sin referencia.

Si el servidor pierde la respuesta de una carga, el índice mantiene la referencia en retiro aunque el primer barrido encuentre la clave vacía. Al reiniciar, sigue comprobándola y conserva los intentos fallidos. El transporte solo puede cerrar ese caso cuando confirma que borró el objeto que existía y garantiza un único PUT remoto para esa clave. El transporte admite `If-Match: *` solo cuando el cliente garantiza un único intento de PUT y conserva la respuesta original de S3. El cliente de AWS usa sesiones etiquetadas y una política temporal para un único objeto. Sus pruebas pasan por la serialización del SDK con un transporte HTTP simulado. El limpiador se empaqueta por separado con `node scripts/build-api.mjs --photo-worker` y limita su rol a borrar objetos. El contexto CDK `progressPhotoCleanup=prepare` añade una función separada y un horario desactivado. La función se sintetiza con la limpieza desactivada, y el bucket conserva su denegación original. Sigue pendiente validar IAM y el ciclo con S3 en un entorno aislado. No se desplegaron recursos del piloto. [Comportamiento de reintentos del SDK](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html). [Eliminaciones condicionales de S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-deletes.html).

## Adaptador HTTP privado

[El adaptador](../server/photos/api.ts) reutiliza la autenticación, el origen exacto y la respuesta sin caché de cuentas. Acepta comandos POST con un cuerpo JSON estricto. Para confirmar una carga, comprueba al titular y su reserva antes de decodificar Base64 y normalizar la imagen. El índice vuelve a comprobar la reserva antes de escribir. Las lecturas entregan la referencia confirmada y el archivo al titular. La exportación personal de fotos sigue siendo una operación interna del índice.

La [función HTTP](../server/photo-lambda.ts) vigila la ruta exacta y la envoltura v2 de API Gateway. Se inicializa únicamente con `PROGRESS_PHOTOS_API=enabled`. Usa un paquete separado para Node 24 Linux x64 con Sharp y libvips de las versiones fijadas en el proyecto. El trabajo `photo-package` comprobó la carga del paquete, la normalización de JPEG y PNG y el rechazo sin sesión en un contenedor de Lambda Node 24 sin red. El paquete ocupa 23 314 825 bytes sin comprimir. [Resultado de CI](https://github.com/rseguranot/HomeGym/actions/runs/50133444553/job/154586603061). [Instalación de Sharp en Lambda](https://sharp.pixelplumbing.com/install/#aws-lambda).

El contexto CDK `progressPhotoApi=prepare` añade la función HTTP desactivada, con un rol limitado a escribir sus propios registros. Conserva el bloqueo del bucket y las rutas vigentes. La preparación puede combinarse con `progressPhotoCleanup=prepare` para sintetizar ambos componentes, todavía apagados. El cliente de cuentas comprueba la sesión y el ámbito del titular antes de entregar la respuesta a la interfaz.

**Pendiente para activar el piloto.** Integrar el endpoint privado con API Gateway e IAM, conectar la exportación y verificar el borrado programado con S3. Probar que el transporte conserve el trabajo pendiente y que el limpiador borre una escritura que termine después del plazo si el servidor se interrumpe. Verificar el aislamiento y la eliminación en el piloto con imágenes ficticias antes de habilitar el contexto CDK.

## Descarga de fotos del titular

En el piloto, Mi cuenta ofrece «Descargar mis fotos» a adultos con una cuenta vinculada. Si el titular sale de la familia conserva esta descarga, mientras su galería queda cerrada. La exportación del historial en JSON sigue disponible en su propio botón.

La exportación de fotos consulta hasta 25 fechas por página y descarga un archivo por solicitud. El cursor solo indica el orden de fecha e identificador. El servidor resuelve la identidad y revisa la titularidad antes y después de leer cada archivo. Si cambia la cuenta, la membresía o la foto durante la lectura, la solicitud se interrumpe. Las páginas consultan el estado vigente. Tras borrar o reemplazar una foto, vuelve a la página inicial para actualizar la lista.

## Verificación

Desde la raíz, con las dependencias del proyecto y de `infra` instaladas, ejecutar las pruebas locales.

```powershell
npm.cmd run typecheck
npm.cmd test -- tests/photos tests/accounts tests/progress tests/providers/meal-photo.test.ts
npm.cmd --prefix infra run typecheck
npm.cmd --prefix infra test
node --import tsx scripts/check-oauth.mjs
```

[Las pruebas del índice](../tests/photos/index.test.ts) usan cuentas ficticias, un PNG sintético y transporte en memoria. Cubren aislamiento entre perfiles, cambios de cuenta, integridad, concurrencia, exportación y reintentos tras fallos parciales. [Las pruebas de infraestructura](../infra/test/photos.test.ts) sintetizan ambas configuraciones con una función ficticia. Verifican las políticas, el alcance de las sesiones, el ciclo de vida y la separación del cliente público. El ensayo OAuth en Chromium y WebKit usa la ruta de prueba `/account/progress-photos`, interceptada en el navegador. Autentica dos integrantes adultos del mismo hogar, normaliza fotos ficticias y verifica que ambos puedan ver sus propias fotos, que se deniegue la lectura o el borrado cruzado y que eliminar una foto conserve la del otro titular.

El recorrido ampliado también inicia sesión como propietario adulto del mismo grupo. Su galería aparece vacía y el servidor devuelve 404 al intentar leer, exportar o borrar una foto conocida de otra persona. En la pantalla de la titular, cancelar tras seleccionar un JPEG deja intactas las reservas y confirmaciones. Al guardarlo, el navegador muestra la orientación correcta y la copia que recibe la titular para verla omite EXIF. Se usan bytes de un JPEG sintético, con etiqueta de orientación, a través del selector de archivos del navegador. Este tramo pasó en Chromium y WebKit en CI. Quedan por probar el selector del sistema y la cámara en equipos físicos. [Ensayo de navegador](../scripts/check-oauth.mjs). [Resultado de CI](https://github.com/rseguranot/HomeGym/actions/runs/50200939579/job/154821823054).

Otra administradora del ensayo acepta su invitación y crea una familia independiente. El navegador verifica que pueda guardar y consultar su propia foto en la misma fecha que Ana. Ambas cuentas reciben 404 al intentar leer, exportar o borrar la foto de la otra. El limpiador de prueba retira la foto que su titular eliminó y conserva intacta la otra. Este tramo pasó en Chromium con identidad firmada de prueba y almacenamiento en memoria. Falta repetirlo con los permisos de S3 y Cognito del piloto aislado.

Al retomar la galería o recuperar la conexión, el panel oculta las imágenes y libera sus URLs temporales mientras vuelve a comprobar las fechas. Si la persona eliminó una foto desde otra sesión, esa fecha sale de la comparación. Las fechas disponibles siguen seleccionadas y se vuelven a cargar desde la API. El ensayo de dos navegadores con el mismo titular comprueba que el segundo panel puede permanecer abierto y perder el acceso a la imagen eliminada sin reenviar el borrado. [Recorrido de cuentas y fotos ficticias](../scripts/check-oauth.mjs).

Chromium y WebKit también comprobaron la salida, el reingreso por invitación y la baja definitiva de un mismo titular. Tras salir, la galería queda cerrada y la exportación permite descargar solo su foto. Desde un contexto nuevo, el mismo Google simulado acepta otra invitación a la misma familia y recupera su perfil, su galería y los mismos bytes. La baja requiere confirmación explícita, solicita el cierre de sesión y corta la exportación aunque se use el token de prueba anterior. El limpiador retira el archivo pendiente y la foto de Ana sigue disponible. [Recorrido de navegador](../scripts/check-oauth.mjs).

Antes de admitir fotos reales, probar en el piloto con material ficticio el acceso de dos titulares del mismo grupo y de otro grupo, el administrador, la salida, la recuperación, la exportación y el borrado. Verificar que fallen una sesión sin etiquetas, el cruce de perfiles o fotos, una acción distinta, el acceso directo desde la Lambda, una URL firmada y la sobrescritura. Revisar el borrado con una carga en curso y la recuperación tras un fallo parcial.

Para la operación se recomienda habilitar [registros de acceso, eventos de datos de CloudTrail y métricas de CloudWatch](https://docs.aws.amazon.com/AmazonS3/latest/userguide/monitoring-overview.html). Proteger los destinos de auditoría con acceso restringido, cifrado y retención limitada, ya que pueden contener claves y etiquetas. Limitar los permisos de los servicios al origen y la cuenta autorizados. Presupuestar almacenamiento, solicitudes, transferencia y auditoría según la región y el uso. Consultar [tarifas de S3](https://aws.amazon.com/s3/pricing/).

El [transporte con cliente inyectado](../server/photos/transport.ts) valida rol, etiquetas por operación, propietario, cifrado, clave y plazo. Las [pruebas sintéticas](../tests/photos/transport.test.ts) no crean sesiones reales. La verificación pendiente en AWS debe cubrir interrupción del proceso, finalización tardía del PUT y borrado posterior por el limpiador.

El ensayo de [DynamoDB Local](cuentas.md#verificación-con-dynamodb-local) comprueba la persistencia de esa recuperación con el adaptador de transacciones y un almacén ficticio de objetos. La confirmación queda sin recibo. Una nueva instancia del limpiador conserva el trabajo si la clave sigue ausente. El ensayo hace aparecer la única escritura con retraso y vuelve a abrir el almacén de cuentas. La galería y la exportación siguen excluyendo esa foto. El siguiente borrado condicional retira el objeto y vacía la cola. La foto de otro titular del mismo grupo conserva sus bytes. La prueba de IAM, los plazos y las respuestas de S3 administrado siguen pendientes en el laboratorio aislado.

## Pantalla privada y prueba de navegador

La comparación C del simulador usa un recurso ficticio. En la compilación del piloto, `VITE_PROGRESS_PHOTOS=enabled` es el interruptor de la interfaz privada. Su valor ausente o `disabled` conserva la interfaz apagada. El interruptor de la interfaz se usa en pruebas aisladas. La publicación de la ruta, los permisos y la habilitación de la función requieren su propia configuración.

La pantalla privada solo se ofrece a un perfil adulto con plan aceptado y acceso verificado. Las fotos se recuperan únicamente para las fechas seleccionadas. Las URLs de los archivos en memoria se liberan al cambiar fechas, cerrar la pantalla o perder acceso a la cuenta.

La función tiene un límite de 28 segundos y el navegador espera hasta 32 segundos en las solicitudes de fotos. Esto deja margen al límite de 30 segundos de la integración HTTP de API Gateway. La operación de STS y S3 conserva un máximo de 15 segundos. La API guarda los retiros y reemplazos en la cola antes de responder. El rol HTTP permite leer y cargar. El rol del limpiador ejecuta el borrado. En el ensayo de producción quedan pendientes la ruta, los permisos del bucket y la ejecución programada. [Cuotas de API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-quotas.html).

## Laboratorio de permisos de fotos

La entrada de CDK del laboratorio sintetiza `HomeGymPhotoIamLab` con tabla y bucket nuevos. Las funciones se invocan por IAM con autorización sobre sus dos ARN. El horario de limpieza queda desactivado y la pila carece de un punto de entrada web. Las sesiones de lectura y carga pertenecen al rol de la API. Las sesiones de borrado pertenecen al rol del limpiador. [Entornos de CDK](https://docs.aws.amazon.com/cdk/v2/guide/environments.html). [Permiso de invocación de Lambda](https://docs.aws.amazon.com/lambda/latest/api/API_Invoke.html).

Para sintetizar localmente en Linux x64 con Node.js 24, instala las dependencias de la raíz y de `infra` y genera `private/photo-api` con `node scripts/build-photo-api.mjs` y `private/photo-worker` con `node scripts/build-api.mjs --photo-worker`. Guarda la configuración de ensayo en un JSON local dentro de `private` y apunta `HOMEGYM_PHOTO_LAB_CONFIG` a su ruta absoluta. Ejecuta `npm --prefix infra run synth:photo-lab`. La salida predeterminada es `infra/cdk.out-photo-lab` y se puede cambiar con `HOMEGYM_PHOTO_LAB_OUTDIR`.

La configuración de síntesis de CI usa valores ficticios.

```json
{
  "mode": "manual-synthetic",
  "account": "000000000000",
  "region": "us-east-1",
  "userPoolId": "us-east-1_Ficticio",
  "clientId": "clienteficticio",
  "appOrigin": "https://fotos.example.test",
  "ownerSub": "00000000-0000-4000-8000-000000000001"
}
```

El ensayo real todavía requiere una cuenta autorizada de laboratorio, un pool y un cliente de Cognito dedicados y adultos ficticios. Antes de escribir en AWS, compara la cuenta y la región de la síntesis con la identidad de `aws sts get-caller-identity --profile personal` y el destino del ensayo. Comprueba lectura propia y rechazo de la ajena, retiro de la galería, exportación tras salir y borrado al invocar el limpiador. Para una carga incierta, verifica que el primer borrado conserve el trabajo si el objeto aún no existe y que solo se cierre tras confirmar el borrado posterior. Una llegada simulada del objeto permite verificar la recuperación y los permisos. La temporización del servicio requiere un ensayo separado. [Borrado condicional en S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-deletes.html).
