# HomeGym E2 · Cuentas en AWS

**Estado.** La infraestructura está preparada para síntesis local. Sigue pendiente el despliegue y el inicio de sesión con Google real. El frontend HTTPS y la API de cuentas se sintetizan en pilas independientes. La síntesis no crea recursos de IA.

## Reproducir la síntesis sin credenciales

Usar Node 26 y npm desde la raíz de HomeGym. En un clon nuevo instalar primero las dependencias de la raíz con `npm.cmd ci`. El paquete [infra](../infra/package.json) tiene su propio archivo de bloqueo. La instalación necesita el registro npm o una caché completa. Las pruebas y la síntesis se ejecutan localmente sin AWS CLI, consultas a la cuenta ni credenciales.

```powershell
npm.cmd --prefix infra ci
npm.cmd --prefix infra run typecheck
npm.cmd --prefix infra test
npm.cmd run api:build
npm.cmd --prefix infra run synth
```

Las [pruebas](../infra/test/stack.test.ts) usan una función ficticia y comprueban la plantilla y los archivos que CDK empaquetaría. Para la síntesis normal, [esbuild](../scripts/build-api.mjs) compila [server/lambda.ts](../server/lambda.ts) como CommonJS en `private/backend/index.js`. El [stack](../infra/stack.ts) incluye únicamente ese archivo en el paquete de Lambda. Si falta o está vacío, se interrumpe la síntesis. Repetir la compilación después de cada cambio del servidor.

La plantilla se genera en `infra/cdk.out/HomeGymAccounts.template.json`. El directorio también contiene el código preparado para cargar. Tanto `infra/cdk.out/` como `private/` quedan fuera de Git. El comando de síntesis utiliza directamente la biblioteca CDK y no publica los archivos.

## Contrato de la aplicación

| Componente | Configuración |
| --- | --- |
| API Gateway HTTP | Única ruta `POST /account`, etapa `$default`, integración Lambda con evento 2.0. [CORS](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html) admite únicamente el origen configurado, POST y las cabeceras `authorization` y `content-type`. API Gateway atiende la comprobación previa del navegador. |
| Lambda | Node.js 24, `index.handler`, 256 MiB, 25 segundos. Recibe exactamente `TABLE_NAME`, `USER_POOL_ID`, `CLIENT_ID`, `OWNER_SUB`, `APP_ORIGIN` y `ALLOW_TEENS=false`. Registros de siete días, con permisos de escritura limitados al grupo de la función. |
| DynamoDB | Tabla bajo demanda con clave de partición de texto `pk`. Lectura mediante `GetItem`. Las acciones `PutItem`, `UpdateItem`, `DeleteItem` y `ConditionCheckItem` se permiten solo dentro de `TransactWriteItems` mediante [dynamodb:EnclosingOperation](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html). La función no tiene acceso a otras tablas ni a Secrets Manager. |
| Cognito | Pool Lite, dominio de Cognito e interfaz clásica. Alta nativa desactivada, Google como único proveedor del cliente público. El flujo OAuth usa código con ámbitos `openid email profile`. El cliente no tiene secreto ni flujos de contraseña. |

La ruta no lleva un segundo autorizador. [El servidor](../server/api.ts) valida el origen exacto, el tipo de contenido y el token de identidad de Cognito enviado como `Authorization: Bearer`. [La función](../server/lambda.ts) comprueba firma, emisor, cliente, caducidad y tipo de token. [La validación de identidad](../server/identity.ts) exige un UUID de Cognito, Google como único proveedor y correo verificado. CORS por sí solo no concede ni protege el acceso. Las solicitudes rechazadas también pueden generar invocaciones.

[El cliente web](../src/data/accountClient.ts) activa [PKCE con S256](https://docs.aws.amazon.com/cognito/latest/developerguide/using-pkce-in-authorization-code.html). La plantilla limita OAuth al flujo de código. La generación del desafío y el envío del verificador ocurren en el navegador. La síntesis no comprueba ese intercambio. Google aporta `email`, `email_verified` y `name` mediante [mapeo de atributos](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-specifying-attribute-mapping.html). El cliente puede leer los tres y solo escribir `email` y `name`.

## Antes de activar el entorno

1. Confirmar la cuenta personal, la región, presupuesto, alertas de consumo y autorización de despliegue. En la fase de activación comprobar la identidad con `aws sts get-caller-identity --profile personal`. Si falta el perfil o la identidad no coincide, detener la operación. No usar perfiles de trabajo ni el predeterminado.
2. Verificar que la cuenta y región estén preparadas para [CDK v2](https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping.html), incluido el almacenamiento privado de artefactos. Revisar los permisos del rol de despliegue y la protección contra eliminación. Los comandos futuros de CDK que accedan a AWS deben usar `--profile personal`. Revisar los cambios de CloudFormation antes de aplicarlos. La pila lleva protección de terminación y conserva el pool y la tabla, ambos protegidos contra borrado.
3. Disponer del frontend en la raíz de un origen HTTPS controlado. Comparar su `location.origin` con `AppOrigin`. El frontend debe poder atender la devolución del código y limpiar los parámetros de la URL. Evitar registrar tokens, invitaciones, cuerpos de solicitudes, identificadores personales o códigos OAuth.
4. Crear previamente el cliente OAuth web de Google, configurar su pantalla de consentimiento y limitar la prueba a las cuentas previstas. Registrar como [retorno en Google](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-social-idp-google.html) la URL `https://<prefijo>.auth.<region>.amazoncognito.com/oauth2/idpresponse`. Verificar después que coincida con `GoogleCallback`.
5. Preparar un secreto externo de Secrets Manager en la cuenta y región elegidas con la propiedad JSON `client_secret`. El rol de CloudFormation necesita leer ese secreto y poder descifrarlo si se usa una clave administrada por el cliente. La plantilla contiene una [referencia dinámica](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/dynamic-references-secretsmanager.html), nunca el valor. Restringir también quién puede consultar el proveedor en Cognito. Tras una rotación, actualizar el recurso proveedor y probar de nuevo el acceso. Cambiar únicamente el secreto no fuerza su relectura por CloudFormation.

### Origen HTTPS independiente del piloto

`HomeGymPilotWeb` prepara un bucket propio con bloqueo público, cifrado, versionado y acceso directo reservado a los operadores autorizados. La distribución usa [OAC](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html) para leer solo `site/*` y sirve la raíz y los recursos estáticos del frontend. La función del borde elimina el código de retorno, el estado y las credenciales antes de la lectura de S3, mientras la aplicación sigue leyendo la URL original del navegador. La política [desactiva la caché en CloudFront](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html#managed-cache-policy-caching-disabled) y el frontend no registra un service worker. El punto de entrada de Google es directamente accesible por HTTPS y las operaciones de cuenta requieren autenticación en la API. La pila carece de rutas de cuentas, APK, fotos privadas, laboratorio o demo. El versionado conserva copias anteriores de los archivos y afecta al [costo de almacenamiento](https://aws.amazon.com/s3/pricing/). Las solicitudes y transferencias del sitio se contabilizan según las [tarifas de CloudFront](https://aws.amazon.com/cloudfront/pricing/).

Para comprobar la plantilla sin credenciales, usa una cuenta ficticia y una región comercial.

```powershell
$env:HOMEGYM_PILOT_AWS_ACCOUNT = '000000000000'
$env:HOMEGYM_PILOT_AWS_REGION = 'us-east-1'
npm.cmd --prefix infra run synth:pilot-web
```

La síntesis genera `infra/cdk.out-pilot-web/HomeGymPilotWeb.template.json` y no depende del bootstrap de CDK. Cuando se autorice la activación, vuelve a sintetizar con la cuenta verificada del perfil `personal` y la región elegida. Revisa la creación de `HomeGymPilotWeb` en CloudFormation. Usa `PilotOrigin` como `AppOrigin` en `HomeGymAccounts` y conserva separado ese despliegue del simulador. CI ejecuta el recorrido OAuth sintético a través de la función sintetizada.

### Preparar y publicar el frontend del piloto

Con ambas pilas desplegadas y las variables de Vite del piloto configuradas, vuelve a establecer `HOMEGYM_PILOT_AWS_ACCOUNT` y `HOMEGYM_PILOT_AWS_REGION` con los valores de ese entorno. Ejecuta primero la comprobación sin escritura, pasando el origen de la demo pública. El comando verifica la identidad del perfil `personal`, las salidas de las dos pilas, el bucket privado, el origen de CloudFront y el contrato de la API sin sesión. Luego construye el frontend en una carpeta temporal y comprueba cada archivo con el mismo filtro de rutas de la distribución.

También coteja la función de la propia pila asociada a `viewer-request` y su publicación en `LIVE`, la caché desactivada y la ausencia de una política adicional de envío al origen. Revisa el acceso firmado a S3 y la política de cabeceras, incluido `no-referrer`. El chequeo de configuración rechaza los registros estándar o en tiempo real configurados en la distribución y los redireccionamientos de errores personalizados. La comprobación usa lecturas de CloudFront. El código del filtro se prueba por separado a partir de la plantilla sintetizada. [Caché administrada](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html) · [Metadatos de la función](https://docs.aws.amazon.com/cloudfront/latest/APIReference/API_DescribeFunction.html).

```powershell
npm.cmd run pilot:publish -- https://d21tf1ky39nnuh.cloudfront.net
```

Añade `--publicar` solo para escribir en la distribución comprobada. El publicador exige el propietario esperado y el SHA-256 de cada objeto. Sube los recursos primero y deja `index.html` para el final. Tras subirlo, compara la página y el módulo de entrada servidos por `PilotOrigin` con el build local. Las escrituras se limitan a `site/` y el versionado del bucket conserva la copia previa. [Verificación de propietario y checksum en S3](https://docs.aws.amazon.com/cli/latest/reference/s3api/put-object.html).

Antes de subir archivos, el publicador también comprueba el dominio activo, el pool de la cuenta prevista y el cliente público de Cognito. Verifica que el alta local quede reservada a administradores, Google sea el único proveedor configurado y el cliente permita únicamente el flujo OAuth de código, con los permisos previstos y el regreso y la salida exactos del piloto. La CLI filtra el resultado para informar únicamente si el cliente tiene secreto. La lista de proveedores devuelve nombres y tipos sin consultar los detalles de Google. El inicio real todavía debe verificar el consentimiento y el canje con PKCE. [Dominio de Cognito](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DomainDescriptionType.html) · [Cliente OAuth](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_UserPoolClientType.html) · [Lista de proveedores](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_ListIdentityProviders.html).

El endpoint de cuentas debe pertenecer a `HomeGymAccounts`. El publicador confirma el CORS del piloto, las rutas esperadas y la única etapa `$default` con despliegue automático y sin registros de acceso configurados. `POST /account` y la descarga opcional de Android van a la misma integración Lambda con formato 2.0. La lectura de Lambda coteja su estado, origen, pool, cliente y tabla con la pila, y exige el acceso adolescente y la recuperación cruzada desactivados. La consulta devuelve solo esos campos de configuración y omite la identidad del propietario. La comprobación sin sesión se ejecuta después. [API HTTP](https://docs.aws.amazon.com/apigatewayv2/latest/api-reference/apis-apiid.html) · [Integración](https://docs.aws.amazon.com/apigatewayv2/latest/api-reference/apis-apiid-integrations.html) · [Configuración de Lambda](https://docs.aws.amazon.com/lambda/latest/api/API_GetFunctionConfiguration.html).

## Parámetros de activación

| Parámetro | Valor que debe proporcionar el responsable |
| --- | --- |
| `AppOrigin` | Origen HTTPS exacto en minúsculas, sin ruta, barra final, consulta, fragmento ni comodines. Por ejemplo `https://e2.example.test`. |
| `CognitoDomainPrefix` | Prefijo disponible para el dominio en la región elegida. |
| `GoogleClientId` | Identificador del cliente web registrado en Google con sufijo `.apps.googleusercontent.com`. |
| `GoogleSecretName` | Solo el nombre del secreto externo. No introducir el valor ni un enlace en los parámetros. |
| `OwnerSub` | Mantener `UNASSIGNED` en la primera activación. El valor definitivo es el UUID de Cognito del propietario. |

### Asignación inicial del propietario

1. Conservar `UNASSIGNED` hasta verificar al titular. Es un valor no vacío que permite iniciar la función y nunca coincide con el UUID exigido por el servidor. El primer usuario que entra no recibe privilegios.
2. Hacer que la persona designada entre con Google en el entorno restringido. La [federación puede crear un perfil de Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/how-to-create-user-accounts.html) aunque esté desactivado el registro nativo. Ese perfil no da acceso al grupo familiar.
3. Con acceso administrativo autorizado, comprobar en el pool indicado por `UserPoolId` que se trata del perfil federado de Google correcto y que su correo está verificado. Confirmar la identidad por un canal independiente y obtener el atributo `sub` de Cognito en ese pool. Descartar el identificador de Google, la dirección de correo, valores suministrados por el navegador y tokens sin validar.
4. Actualizar exclusivamente `OwnerSub` mediante el canal privado de parámetros de despliegue. Evitar el historial del terminal, documentos y repositorio. `NoEcho` oculta el parámetro en CloudFormation, pero el valor llega a Lambda. Restringir quién puede consultar o cambiar su configuración.
5. Comprobar con una sesión nueva que solo la cuenta verificada puede inicializar el rol propietario. La [lógica de cuentas](../server/accounts/model.ts) compara el UUID con el rol guardado. Cambiarlo después exige revisar la vinculación existente y el procedimiento de recuperación.

## Conexión del frontend

Configura estas salidas públicas en el ambiente de compilación o en `.env.pilot.local` y ejecuta `npm run pilot:build`. El resultado queda en `private/pilot`, con la aplicación en la raíz de su origen privado HTTPS. Conserva `dist` para la demo de Android y publica la demo web con el modo simulator.

| Salida del stack | Variable del frontend |
| --- | --- |
| `AccountEndpoint` | `VITE_ACCOUNT_API` con la ruta completa `/account` |
| `CognitoDomain` | `VITE_COGNITO_DOMAIN` con HTTPS y sin barra final |
| `CognitoIssuer` | `VITE_COGNITO_ISSUER` con la URL del emisor del pool |
| `ClientId` | `VITE_COGNITO_CLIENT_ID` del cliente público de Cognito |

Las demás salidas permiten comprobar el origen, el pool y los retornos. `RedirectUri` es `AppOrigin` seguido de una única barra y se usa tanto para volver desde Cognito como para salir. `GoogleCallback` es el retorno de Google a Cognito. Ninguna variable pública debe contener el secreto de Google, el identificador del propietario o credenciales de AWS.

La compilación del piloto comprueba que el endpoint HTTPS termine en la ruta exacta `/account` y que el dominio, el emisor y el identificador del pool correspondan a la misma región de Cognito. También valida el formato del identificador público del cliente. Una configuración incoherente detiene la compilación e identifica las variables por nombre. Las compilaciones de la demo, Android y el laboratorio excluyen esas variables. [Identificador del cliente de Cognito](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_UserPoolClientType.html) · [Dominio y emisor del pool](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-assign-domain.html).

### Contrastar las salidas antes de publicar el frontend

Cuando exista la pila aislada, exporta la lista `Stacks[0].Outputs` de `HomeGymAccounts` con el perfil `personal`, en la región autorizada y después de comprobar la cuenta. Guarda ese JSON en `private/pilot-outputs.json`. Con las cuatro variables del piloto configuradas para Vite, ejecuta desde la raíz el siguiente comando, sustituyendo el origen de ejemplo del piloto por el HTTPS previsto.

```powershell
npm.cmd run pilot:check -- private/pilot-outputs.json https://piloto.example.test https://d21tf1ky39nnuh.cloudfront.net
```

La comprobación usa las mismas variables que `pilot:build`. Contrasta las cuatro con las salidas de la pila, valida que el API Gateway y Cognito estén en la región del pool y exige un origen del piloto distinto del público. También coteja el retorno a la raíz y el retorno de Google a Cognito. Se ejecuta sin red ni AWS CLI y los errores muestran los nombres de las salidas o variables. La prueba en vivo todavía debe verificar el propietario, los permisos y los retornos efectivos. [Endpoint de API Gateway](https://docs.aws.amazon.com/apigatewayv2/latest/api-reference/apis.html) · [Emisor de Cognito](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_IssuerConfigurationType.html).

El [ensayo de aislamiento](../scripts/check-build-isolation.mjs) contrasta la configuración resuelta por Vite con salidas ficticias y verifica que el JavaScript privado contenga los cuatro valores completos. También comprueba que la demo, Android y el laboratorio queden libres de esos valores. Se ejecuta en CI. La compilación local hecha con `pilot:check` seguido de `pilot:build` produjo una sola entrada web y conservó los cuatro valores cotejados.

### Comprobar el entorno desplegado antes de iniciar sesión

Una vez desplegada la pila aislada, ejecuta la misma comprobación con `--en-vivo` y las salidas del entorno de ensayo.

```powershell
npm.cmd run pilot:check -- private/pilot-outputs.json https://piloto.example.test https://d21tf1ky39nnuh.cloudfront.net --en-vivo
```

Primero coteja todas las salidas locales. Luego verifica los metadatos públicos del emisor Cognito, que la solicitud previa de CORS admita el origen del piloto y que la demo quede excluida. Envía una consulta `view` sin sesión desde cada origen y exige `401` desde el piloto y `403` desde la demo. Las solicitudes se limitan al emisor y a la API cotejados, sin seguir redirecciones ni enviar tokens o cookies. [CORS en API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html) · [Metadatos OIDC de Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/federation-endpoints.html).

La comprobación se probó con respuestas sintéticas. Al consultar `HomeGymAccounts` con el perfil `personal` en `us-east-1`, la pila todavía no existía. Quedan la ejecución contra la pila aislada y las pruebas autenticadas de Google, del propietario y de invitaciones.

## Pruebas pendientes en el entorno activado

- Verificar el retorno HTTPS, el desafío S256 y el canje con el verificador correspondiente. Comprobar que fallan un verificador incorrecto, un origen ajeno y un token ausente, vencido o emitido para otro cliente. Confirmar que un token de acceso no se admite en lugar del token de identidad.
- Probar cuenta verificada sin invitación, correo equivocado, invitación de un solo uso, solicitudes simultáneas al último cupo, aislamiento entre familias y restricción de roles. Confirmar que un fallo de condición no deja escrituras parciales.
- Comprobar el cierre de sesión, la recuperación y las reglas de exportación y eliminación antes de incorporar datos reales. Revisar la conservación en Cognito, DynamoDB y registros. Mantener el acceso adolescente desactivado hasta completar la validación de acompañamiento y privacidad.
