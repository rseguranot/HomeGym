# Cuentas e invitaciones · E2

Las cuentas se integraron inicialmente en `codex/e2-cuentas`. La rama `codex/e4-alimentacion` añade la [autorización de cocina por hogar](alimentacion-e4.md) al laboratorio. Hay tres formas de probar HomeGym.

| Entorno | Identidad y persistencia |
| --- | --- |
| APK y web predeterminadas | Demostración E1. Perfiles ficticios en IndexedDB, independientes del laboratorio. |
| Laboratorio E2 | Identidades ficticias predefinidas. El servidor conserva los datos en memoria hasta que se detiene. Accesible solo desde esta computadora. |
| Web con Google | Requiere [configurar el entorno](infra-e2.md). El servidor valida la identidad y procesa cambios en DynamoDB. Activación y prueba con el proveedor pendientes. |

## Repetir la prueba en Windows

Con Node 26, ejecutar `npm.cmd ci` y `npm.cmd run lab`. Abrir http://127.0.0.1:4185 en el navegador. Si ese puerto está ocupado, elegir otro antes de iniciar el proceso con `$env:HG_LAB_PORT='4186'`.

1. Entrar como Alex. Crear una familia y el primer hogar. En Mi perfil, invitar a `ana@example.test` y copiar el enlace. Abrirlo en una ventana privada del mismo equipo.
2. Intentar aceptar como Juan. Debe fallar sin consumir la invitación. Cambiar a Ana y aceptar con 16 años ficticios. Elegir el perfil femenino y comprobar la bienvenida de Sofía sin meta de adelgazamiento.
3. Volver a entrar como Ana desde un contexto nuevo. Debe conservar el avance y mostrar dos de cinco cupos. Ana no puede invitar. Al volver a Alex, su cuestionario sigue separado.
4. Verificar salida y nueva invitación, recuperación, exportación y borrado con los casos de `tests/accounts`. Evitar pegar invitaciones, credenciales o exportaciones en el repositorio.

El ensayo con OAuth simulado guarda el peso y la estatura de una persona adulta ficticia mediante el cuestionario en Chromium y WebKit. Retira el peso con el campo vacío y comprueba la respuesta de la API. Al entrar desde un contexto limpio con la misma identidad de prueba, la estatura sigue disponible y el campo de peso queda vacío. [Recorrido del navegador](../scripts/check-oauth.mjs).

```powershell
npm.cmd test
npx.cmd playwright install chromium webkit
npm.cmd run test:accounts
node --import tsx scripts/check-oauth.mjs
npm.cmd run api:build
npm.cmd --prefix infra ci
npm.cmd --prefix infra run typecheck
npm.cmd --prefix infra test
npm.cmd --prefix infra run synth
```

El ensayo OAuth usa el piloto web con un proveedor simulado, firmas efímeras, la API de cuentas y almacenamiento en memoria. Verifica PKCE y el estado del retorno, rechaza la cuenta de otro correo, comprueba la aceptación y el uso único de la invitación y recupera el borrador después de recargar y al iniciar sesión en otro contexto. También comprueba la salida al vencer la sesión. Las pruebas de servidor cubren firmas incorrectas, otro emisor o cliente, credenciales vencidas, tokens de acceso y cuentas sin correo verificado o sin Google. Quedan pendientes el recorrido con Google y Cognito reales y las operaciones simultáneas contra una tabla de prueba.

El piloto conserva el ingreso con la misma cuenta de Google. La transferencia de perfil a otro correo permanece desactivada mientras se define cómo verificar la identidad fuera de HomeGym. El laboratorio local habilita la transferencia con cuentas ficticias. Con la opción apagada, la API rechaza las solicitudes y aprobaciones de transferencia, y la vista omite esos controles. Las invitaciones y el reingreso con la misma cuenta conservan sus recorridos.

## Baja de la identidad federada

Salir de la familia conserva la cuenta y su historial. Eliminar la cuenta borra los datos de HomeGym y encola el retiro de las fotos. El ensayo interno de baja federada agrega en la misma transacción un trabajo privado para la identidad de Cognito y una marca para impedir el uso posterior del token de ese perfil. Un trabajo pendiente impide aceptar una invitación con la misma identidad federada bajo otra generación.

La API de ensayo obtiene el usuario de Cognito del JWT de ID verificado. El comando HTTP no puede elegir otro usuario ni enviar un pool. La cola conserva la referencia necesaria para ejecutar la baja sin almacenar el correo ni el token. El módulo de guardia de alta rechaza un nombre bloqueado y falla de forma cerrada si la consulta no se puede completar. [Atributos e identidad de Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-attributes.html).

El ejecutor se probó con un transporte simulado. Verifica que el usuario de Cognito siga siendo el de la generación solicitada, reclama cada trabajo una sola vez y conserva el bloqueo si se pierde la respuesta. En la función desplegable de cuentas sigue apagada la conexión de esta cola. Faltan conectar la guardia de altas al pool de ensayo y el transporte con permisos de ese pool, además de verificar la conciliación de respuestas inciertas en AWS. [Operación administrativa de Cognito](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminDeleteUser.html).

Los paquetes de ensayo se construyen con `node scripts/build-api.mjs --cognito-signup-guard` y `node scripts/build-api.mjs --cognito-erasure-worker`. Se guardan en `private` y quedan fuera del simulador. El ejecutor queda apagado si falta `COGNITO_ERASURE_WORKER=enabled`. La guardia rechaza una invocación sin `COGNITO_SIGNUP_GUARD=enabled` y usa lecturas consistentes del registro de bloqueo con la configuración de ensayo. Los dobles de transporte verifican que el SDK emita como máximo un borrado por llamada, incluso ante errores temporales de Cognito.

Para sintetizar el ensayo local, guarda un JSON en `private/cognito-lab.json` con `mode` igual a `manual-synthetic` y con `account` y `region` explícitos. En CI se usa la cuenta ficticia `000000000000`. Construye ambos paquetes privados y ejecuta lo siguiente desde la raíz.

```powershell
$env:HOMEGYM_COGNITO_LAB_CONFIG = (Resolve-Path private/cognito-lab.json).Path
npm.cmd --prefix infra run synth:cognito-lab
```

La síntesis imprime el directorio temporal que contiene `HomeGymCognitoErasureLab.template.json`. Para usar otro directorio, indica una ruta fuera de carpetas sincronizadas en `HOMEGYM_COGNITO_LAB_OUTDIR`. La primera fase prepara el pool, la tabla y las dos funciones con el ejecutor apagado. La variante con `attachGuard` igual a `true` conecta el trigger `PreSignUp` a la función ya preparada y habilita el ejecutor para invocación manual. En AWS la preparación del pool y la conexión del trigger son dos cambios consecutivos. El ensayo de CI sintetiza ambas variantes con los paquetes reales y una cuenta ficticia. El ensayo carece de aplicación pública, proveedor Google y programación automática. Sigue pendiente validar los permisos y la baja en AWS con identidades de ensayo. [Documentación del trigger de alta de Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-lambda-pre-sign-up.html).

## Verificación con DynamoDB Local

Con Java 21 y el paquete de DynamoDB Local extraído en una carpeta de prueba, indica esa ruta en el último argumento. Verifica el SHA-256 de la descarga con el publicado por AWS. El ZIP empleado localmente contiene DynamoDB Local 3.3.2 y su suma es `667CDE09F96F4785CEDE4D107D8066011E5EECEB5DD4566EA8C74C0D378FE919`. CI usa la distribución oficial `.tar.gz` y verifica la suma fijada antes de extraerla. Si AWS cambia el paquete, verifica la nueva suma y repite el ensayo antes de actualizarla. [Descarga oficial y sumas de DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.DownloadingAndRunning.html).

```powershell
./node_modules/.bin/tsx.cmd scripts/test-local-db.ts 'C:\ruta\DynamoDBLocal'
```

El ensayo arranca un proceso temporal en memoria con telemetría desactivada, usa un puerto libre en 127.0.0.1 y detiene el proceso al finalizar. Los datos se pierden al cerrarlo. Cubre dos hogares, competencia por el último cupo y el cierre simultáneo de una sesión. En otra tabla, comprueba que la baja del perfil guarde las dos colas y la revocación. Dos trabajadores compiten por el mismo registro y el transporte ficticio de Cognito recibe un solo intento de borrado. Después del cierre, la guardia acepta el alta nueva, el token anterior sigue revocado y la cola de fotos conserva su trabajo pendiente. Queda repetir el recorrido en AWS para comprobar Cognito, los permisos y el servicio administrado. [Alcance de DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.UsageNotes.html).

El mismo ensayo comprueba una lectura concurrente del tablón en una tabla ficticia separada. El titular adulto y una integrante adolescente pertenecen a hogares distintos del mismo grupo. Una cuenta de otra familia sirve como control. Después de calcular el peso adulto y antes de confirmar la lectura, otra sesión confirma la salida del titular. DynamoDB Local obliga a reintentar la transacción. El tablón devuelto ya omite al titular y sus cifras. La exportación privada conserva los dos registros del titular. El peso adolescente y las medidas permanecen fuera del tablón. [Prueba reproducible](../scripts/test-local-db.ts).

Otra tabla del ensayo comprueba la descarga de Android. Mientras la ruta prepara el enlace ficticio, una segunda instancia de almacenamiento confirma la salida del integrante. La primera petición devuelve 403 sin enlace y la siguiente devuelve 403 antes de volver a firmar. Tras aceptar una invitación nueva, el mismo integrante obtiene el enlace de prueba. La ruta usa el emisor del piloto con un firmante inyectado. Queda probar las credenciales y el objeto versionado de S3 en el piloto aislado. [Prueba reproducible](../scripts/test-local-db.ts).

## Controles y límites

- Solo el propietario autoriza nuevos administradores. Cada administrador invita a su propia familia, con cinco lugares en total entre todos sus hogares. Los miembros no pueden crear otras familias. Al salir se libera el lugar y para regresar se necesita una nueva invitación.
- La cuenta se recupera desde una identidad nueva, con revisión del propietario. La solicitud vence a los siete días. Definir la verificación de identidad fuera de la app antes de habilitarla en producción.
- Un administrador familiar puede transferir su función a otro adulto activo de su grupo. Debe confirmar el destinatario en Familia. El cambio convierte al anterior en miembro y anula sus invitaciones pendientes en una sola operación. Si desea salir, lo hace por separado. Se bloquea toda salida que deje a familiares sin administrador. La cuenta raíz conserva sus permisos y requiere un procedimiento de sucesión. El borrado de datos de la aplicación debe complementarse con la baja de la identidad en Cognito antes de abrir el servicio.
- La demostración contempla adolescentes de 15 a 17 años. El entorno en nube los mantiene deshabilitados por defecto hasta revisar sus protecciones.
- En Android falta completar el retorno seguro al dispositivo después de entrar con Google. Probar instalación y actualización con la misma firma en un teléfono real antes de distribuir.

Tras una transferencia, las otras ventanas abiertas del mismo navegador revalidan los permisos del administrador saliente y del entrante. Sus paneles de cuenta se cierran si cambió el rol. Al abrirlos de nuevo, solo la nueva administración puede invitar. Una ventana en segundo plano o en otro dispositivo revalida al recuperar el foco. [Recorrido con dos roles y varias ventanas](../tests/accounts-mobile/family.spec.ts).
