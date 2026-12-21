# Nova 2 Lite · piloto privado

[createNovaLite](nova-lite.ts) está deshabilitado por defecto. No hay transporte real, ruta HTTP, acceso desde la demo pública ni dependencia del SDK de Bedrock. Las pruebas usan un doble de Converse, imágenes sintéticas y el presupuesto de HomeGym en memoria.

El empaquetador de cuentas y de los procesos auxiliares comprueba el grafo de importaciones antes de escribir cada paquete. Rechaza el adaptador de Nova y los clientes de Bedrock cubiertos por el control. El laboratorio de pruebas se ejecuta por separado.

## Contrato del servidor

El integrador resuelve la identidad, la membresía y el permiso para la consulta. Entrega un `CoachAccount` del servidor y un [coachBudget](../../src/coach/README.md) que compruebe la vigencia de la membresía al reservar. Ejecutar `ask` fuera de `Store.run` porque una transacción puede repetirse. Antes de entregar una respuesta privada, el servidor debe comprobar que el acceso sigue vigente.

```ts
const provider = createNovaLite({ enabled, budget, converse, inputTokenBound, microsPerMillion, timeoutMs })
const result = await provider.ask(account, question)
```

- Solo `enabled === true` habilita las consultas. El servidor suministra los parámetros. El transporte `converse(input, { abortSignal })` debe respetar la señal y realizar un solo intento. El perfil estadounidense `us.amazon.nova-2-lite-v1:0` sigue la [prueba de texto anterior](../../docs/prueba-coach.md). Confirmar la región del piloto antes de conectarlo. Ver [perfiles del modelo](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html) y [Converse](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html).
- La pregunta de texto acepta el comando existente `{ type: 'ask', id, text }`. La foto usa una variante interna `{ type: 'photo', id, photo: { format, bytes }, text? }`. No se amplía el contrato del laboratorio. Usar el mismo identificador de 8 a 96 caracteres al reintentar la misma consulta. Se admiten letras ASCII, números, guion y guion bajo.
- `inputTokenBound` debe justificar localmente un límite superior para la solicitud completa. Recibe una copia con el modelo, las instrucciones, el mensaje y, cuando corresponda, la foto validada. Antes de reservar, el adaptador rechaza un resultado ausente, inválido o superior a 4096. El comprobador aún es ficticio en las pruebas y no hay uno confirmado para el piloto.
- El resultado contiene `{ reply, usage, costMicros }`. El consumo y costo se quedan en el servidor. El texto es una propuesta para revisión. No registra comidas, modifica planes ni escribe recuerdos. Antes de mostrarlo faltan los controles de negocio del piloto, incluidas las restricciones del perfil. El modelo recibe únicamente instrucciones fijas, la consulta y, si corresponde, una foto de comida.

## Límites propuestos para las pruebas

| Dato | Validación |
| --- | --- |
| Consulta | Hasta 1280 bytes UTF-8 antes de normalizar y 320 puntos de código después. |
| Foto de comida | Una imagen JPEG o PNG estática en `Uint8Array`, hasta 2 MiB y 2048 px por lado. Se revisan estructura, dimensiones y formato, sin decodificar los píxeles. Se rechazan EXIF, comentarios y bloques desconocidos. Normalizar y quitar metadatos antes de enviar. |
| Transporte | 15 segundos por defecto, configurable entre 1 y 30 000 ms. Sin reintentos automáticos. |
| Respuesta | Hasta 384 tokens de salida. Solo se acepta `end_turn` del asistente con texto no vacío de hasta 4096 bytes y un máximo de ocho bloques de texto. |

## Presupuesto y fallos

El servidor configura `microsPerMillion` con tarifas `input` y `output` en microdólares enteros positivos por millón de tokens. No hay tarifas predeterminadas. El cálculo redondea el importe combinado hacia arriba al microdólar. Se reserva el equivalente de 4096 tokens de entrada y 384 de salida en los dos ámbitos. Si el consumo válido cabe en la reserva pero supera el límite certificado para esa entrada, se liquida el gasto y se descarta la respuesta.

Texto y foto usan provisionalmente el canal `text` y comparten la pausa por presupuesto. La política definitiva de fotos sigue pendiente. La reserva usa SHA-256 de `JSON.stringify(['nova-2-lite', profileId, familyId, id])`. Solo una reserva nueva con `start === true` y estado `held` permite invocar el transporte.

Se liquida el [uso de tokens](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_TokenUsage.html) válido incluso si se descarta una respuesta filtrada o incompleta. Con tiempo agotado, fallo de transporte, consumo inesperado o cierre incierto hay que conciliar el comprobante. El adaptador nunca libera automáticamente el saldo. La reserva conserva el identificador de intento y la versión de la tarifa. Una respuesta del transporte con uso válido genera un comprobante interno que se guarda junto con la liquidación. Repetir el mismo comprobante conserva el resultado y uno contradictorio se rechaza. Ante un fallo sin respuesta válida se conserva la reserva hasta verificar un comprobante por una fuente independiente. Sigue pendiente validar esa fuente y su vínculo con la facturación externa. Los registros de diagnóstico excluyen preguntas, respuestas e imágenes.

Cuando la respuesta del transporte devuelve contadores coherentes por encima del límite previo de entrada o de los topes reservados, se registra una pausa persistente por modelo antes de admitir nuevas reservas de ese modelo. Afecta a todas las familias, incluso tras reiniciar, cambiar la tarifa o avanzar de mes. Las consultas ya reservadas pueden seguir en curso y sus comprobantes se pueden conciliar. Si el consumo excede el límite previo pero cabe en la reserva, se liquida y se descarta el texto. Si supera un tope reservado, la retención queda pendiente de evidencia. La pausa conserva solo la referencia del intento que la originó. Los valores de consumo que no se puedan interpretar mantienen la reserva en revisión. No se habilitó una reactivación automática ni un control público para quitar la pausa.

Para verificar localmente, ejecutar `npm.cmd test -- tests/providers tests/coach --no-cache` y `npm.cmd run typecheck`.

### Verificación de tarifa y reserva

El 18 de diciembre de 2026, el catálogo público de Virginia del Norte indicaba USD 0,33 por millón de tokens de entrada y USD 2,75 de salida para Nova 2 Lite estándar (SKU `FY8T82UUN7VZR55K` y `DY69Q8C3F88CHA2Q`). El perfil geográfico de EE. UU. parte de la tarifa de la región de origen. Para 4.096 tokens de entrada y 384 de salida, HomeGym redondea USD 0,00240768 a una reserva de 2.408 microdólares. La prueba local acepta ese importe exacto y deniega la consulta antes de invocar el transporte si falta un microdólar en cualquiera de los dos saldos. [Catálogo regional de AWS](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current/us-east-1/index.json) · [Tarifas por región de origen](https://docs.aws.amazon.com/bedrock/latest/userguide/cross-region-inference.html).

AWS indica que una foto aporta 230 tokens facturables al total de entrada y que el razonamiento extendido viene desactivado. La ficha del modelo marca `CountTokens` como incompatible. Antes de activar el proveedor, confirmar un método que justifique el límite previo a la consulta completa, la región y la tarifa elegidas, los límites monetarios global y familiar y la fuente de comprobantes para respuestas perdidas. El precedente de texto está documentado en [Prueba del coach](../../docs/prueba-coach.md). [Imagen y facturación](https://docs.aws.amazon.com/nova/latest/nova2-userguide/using-multimodal-models.html) · [Ficha de Nova 2 Lite](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html) · [Razonamiento extendido](https://docs.aws.amazon.com/nova/latest/nova2-userguide/reasoning-capabilities.html).

### Conciliación tras perder la respuesta

El adaptador envía en `requestMetadata.hgAttempt` el identificador opaco que ya guardó en la reserva. Un registro de invocación autenticado puede vincular ese valor con una solicitud de Bedrock y sus contadores de tokens. Con la tarifa de esa reserva se calcula un costo interno estimado. Los informes de costos de AWS sirven para comparar totales por modelo y período porque carecen del identificador de solicitud. Si falta un registro, la reserva sigue abierta. [Metadatos por solicitud](https://docs.aws.amazon.com/bedrock/latest/userguide/cost-mgmt-request-metadata.html). [Granularidad de los informes de costos](https://docs.aws.amazon.com/bedrock/latest/userguide/cost-mgmt-understanding-cur-data.html#cost-mgmt-cur-key-things).

HomeGym todavía carece de integración con el registro de invocaciones. Antes de conectarlo se debe verificar en un ensayo aislado que los destinos entreguen los identificadores y contadores esperados sin guardar preguntas, respuestas ni fotos. Los registros de Bedrock pueden incluir cuerpos JSON o remitir imágenes a S3 según la configuración. [Registro de invocaciones de Bedrock](https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html).

El extractor interno de uso comprueba el esquema de Converse y coteja la invocación con el intento esperado. Recibe un evento de un origen que el futuro adaptador deberá autenticar. Compara cuenta, región, modelo, sesión, identificador de intento y ventana temporal. Devuelve una referencia y contadores acotados. Los cuerpos, las referencias a archivos y los contadores con formato desconocido dejan la reserva en revisión. Las pruebas usan registros ficticios. [Esquema del registro de invocación](https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html).

Antes del envío, la reserva de Nova guarda el modelo, los importes de entrada y salida y los topes de tokens. Un índice interno permite recuperar estos valores con `providerReservation(hgAttempt)` incluso al cambiar el mes o la configuración de tarifas. El índice y los saldos se confirman en la misma transacción. Un intento ocupado por otra solicitud, un índice incoherente o un máximo incompatible con la tarifa se rechazan. Las reservas denegadas y las antiguas sin tarifa quedan sin entrada en el índice. Para estas últimas se necesita evidencia de su tarifa original antes de conciliarlas. El índice permite recuperar la tarifa y el período, pero la liquidación aún exige un comprobante de consumo verificado.

`estimateNovaUsage` usa la tarifa y los topes guardados para evaluar un registro con el ámbito esperado que aporta el servidor. La hora UTC registrada al reservar acota el inicio de esa ventana y determina el mes de la reserva. El cálculo es de solo lectura y devuelve los contadores y el importe estimado en microdólares junto con el período original. Si una reserva antigua carece de hora, el registro independiente requiere revisión y la vía del comprobante directo sigue disponible.

`reconcileNovaUsageLog` puede cerrar la reserva si recibe un registro previamente autenticado. La respuesta directa y el registro tardío producen el mismo comprobante si coinciden el identificador de invocación y los contadores de tokens, con la tarifa y el intento originales. `nova-converse-response` identifica el formato existente de la huella del recibo. La huella conserva compatibilidad con las liquidaciones anteriores. Un registro ausente o inválido deja los saldos como estaban. Si el primer comprobante carece del identificador de invocación o discrepa en los contadores, la conciliación requiere revisión. El nuevo método solo se ejercita con datos ficticios. Sigue pendiente autenticar el origen en el adaptador real y verificar que el destino entregue solo metadatos y contadores.

Los registros de invocación pueden incluir entradas, salidas e imágenes. Reservar la prueba para una cuenta y región con datos enteramente ficticios. Antes de usar datos familiares se requiere otra validación de privacidad y retención. El adaptador actual conserva su comprobante interno y el proveedor sigue apagado. [Contenido de los registros de invocación](https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html).
