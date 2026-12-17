# Fotos privadas de progreso en el piloto

**Estado de la entrega.** [AccountStack](../infra/stack.ts) prepara el almacenamiento. Por defecto, la política de S3 deniega todas las operaciones sobre los objetos. La [Lambda de cuentas](../server/lambda.ts) conserva las seis variables de [E2](infra-e2.md) y todavía no procesa fotos. La entrega se verificó con síntesis local y una función ficticia, sin despliegue.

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

**Pendiente en el backend.** Reservar la referencia en el índice privado antes de subir y marcarla como disponible al terminar. Registrar y reintentar la limpieza de cargas huérfanas y sustituciones. Al eliminar una cuenta, bloquear nuevas escrituras, resolver las pendientes y conservar el índice de borrado hasta confirmar todas las eliminaciones. S3 y DynamoDB requieren pasos separados. La regla de ciclo de vida no elimina una foto completa que haya quedado sin referencia.

## Verificación

Desde la raíz, con las dependencias de `infra` instaladas, ejecutar ambas suites de forma local. El script de prueba por sí solo incluye únicamente `stack.test.ts`.

```powershell
npm.cmd --prefix infra run typecheck
npm.cmd --prefix infra test -- test/photos.test.ts
```

[Las pruebas de fotos](../infra/test/photos.test.ts) sintetizan las dos configuraciones con una función ficticia. Verifican políticas, alcance de las sesiones, ciclo de vida y separación del cliente público. No invocan AWS.

Antes de admitir fotos reales, probar en el piloto con material ficticio el acceso de dos titulares del mismo grupo y de otro grupo, el administrador, la salida, la recuperación, la exportación y el borrado. Verificar que fallen una sesión sin etiquetas, el cruce de perfiles o fotos, una acción distinta, el acceso directo desde la Lambda, una URL firmada y la sobrescritura. Revisar el borrado con una carga en curso y la recuperación tras un fallo parcial.

Para la operación se recomienda habilitar [registros de acceso, eventos de datos de CloudTrail y métricas de CloudWatch](https://docs.aws.amazon.com/AmazonS3/latest/userguide/monitoring-overview.html). Proteger los destinos de auditoría con acceso restringido, cifrado y retención limitada, ya que pueden contener claves y etiquetas. Limitar los permisos de los servicios al origen y la cuenta autorizados. Presupuestar almacenamiento, solicitudes, transferencia y auditoría según la región y el uso. Consultar [tarifas de S3](https://aws.amazon.com/s3/pricing/).
