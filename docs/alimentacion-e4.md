# Alimentación y compras · E4

La rama `codex/e4-alimentacion` parte de la [demo E3](https://github.com/rseguranot/HomeGym/commit/24e8e348db53a4ecbaf97478dd4ec91b0e8fa66c). Los paquetes locales 0.3.0 se conservan para comparar. El inventario de [pantallas](pantallas.md) enumera la lámina de tres propuestas. No incluir imágenes privadas en el repositorio.

## Recorrido de la demo 0.4.0

1. Acepta una semana ficticia y entra a **Alimentación**. La opción A destaca el primer turno pendiente de la fecha seleccionada. Confirma la cantidad inicial antes de registrar o cambiar comidas.
2. Toca un plato para consultar ingredientes, preparación, dificultad y tiempo. Puedes cambiarlo, ajustar solo su porción o excluir un plato o ingrediente por esta semana o hasta volver a incluirlo. Inicio refleja el menú del día.
3. En **Agregar comida** revisa las cantidades e ingresa las kcal estimadas de la comida completa. Consultar no registra consumo. Revisa y confirma antes de guardar. Para corregir o eliminar abre el registro en el diario. El total refleja únicamente las comidas registradas. El cálculo es ilustrativo y la demo no analiza fotos ni voz.
4. Elige 7 días, 14 días o un mes en el selector debajo del menú. En **Compras** abre un ingrediente, indica lo comprado y lo que ya tienes, guarda y revisa el faltante. Los frescos semanales forman parte del total.
5. En el laboratorio de cuentas abre la cocina compartida desde Compras. Cada persona autoriza su propia propuesta. La demo de perfiles locales conserva las compras individuales en el dispositivo.

Al confirmar porciones, el botón muestra «Guardando porciones…». Las tarjetas y los accesos a registro y compras vuelven a habilitarse al terminar. Si falla el guardado, puedes reintentar sin perder el acceso a la pantalla. [Prueba con guardado demorado](../tests/food/preferences.test.tsx).

Las imágenes son ilustrativas. El catálogo y los ingredientes escritos determinan las restricciones de la simulación. Sin las láminas privadas la compilación conserva títulos e íconos. Para repetir las pruebas de interfaz, compila con `npm.cmd run build` y ejecuta `npm.cmd run test:e2e -- meal-ui.spec.ts --workers=2`.

La revisión de la demo comprobó las cantidades de las 37 recetas vigentes para media porción, una y media y dos porciones. También decodificó sus 37 imágenes WebP en CloudFront. Ambas meriendas de piña y sandía contienen solo la fruta indicada en la receta. [Correspondencia de imágenes](../src/ui/DishPhoto.tsx).

#### Revisión visual del catálogo vigente

El 18 de diciembre de 2026 se cotejaron las 37 láminas de la [demo pública](https://d21tf1ky39nnuh.cloudfront.net/simulador/) con el título y los ingredientes escritos. Se enumeraron los cinco turnos de `dailyMeals` y sus `mealAlternatives` con dieta variada y sin exclusiones, se eliminaron títulos repetidos y se leyó la imagen que corresponde a cada título en `dishPhotos`. Los 37 WebP descargados de CloudFront coincidieron byte a byte con la compilación pública `305c94a`. La huella SHA-256 del inventario, ordenado por el número de `plato-N.webp`, es `a45f517be74b7850105a8ebf2d7a606d7b6e7f735d4efa9e924fe0426ccbd395`. Cada línea del inventario contiene el SHA-256 del archivo, dos espacios y `media/plato-N.webp`, con final de línea LF.

- En las 37 láminas se reconoce el plato o la fruta del título. La revisión encontró hojas decorativas en las dos fotos de fruta que usaba esa compilación. Las recetas vigentes de piña y sandía ahora usan los índices `61` y `62`. Los planes de Piña con hierbabuena y Sandía con menta conservan `11` y `19`. Las versiones sin hojas se editaron con ImageGen a partir de las fotos anteriores, manteniendo el plato, la vista cenital y el fondo. Los originales `rd-pina-v1.png` y `rd-sandia-v1.png` están en S3 privado bajo `diseno/pantallas/`. [Inventario y huellas](medios-e1.sha256) · [Recuperación](pantallas.md#identidad-visual-de-homegym--e1).
- En arroz con habichuelas (`47`) se distinguen arroz, habichuelas y aguacate. La preparación incorpora auyama majada en el guiso, donde la imagen no permite identificarla por separado. En otras preparaciones tampoco se distinguen siempre condimentos o ingredientes integrados en la mezcla.
- La revisión comprueba la correspondencia visual del plato. Para confirmar cantidades y aplicar exclusiones se consultan siempre los ingredientes escritos. La validación del registro por foto y voz con el titular queda para el piloto privado.

Con la compilación `5871037` en CloudFront se verificaron byte a byte las 37 fotos vigentes y las dos históricas de estas frutas. Chromium y WebKit decodificaron las fotos nuevas en las tarjetas de la semana de Ana. El inventario vigente tiene huella SHA-256 `4f5d0bfebafae27a52f158e8749b6c04725eb06bc0c8d1d0cc2449770053095e`, con el mismo formato y orden. La verificación de instalación revisó 171 recursos. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/5871037) · [Verificador HTTPS](../scripts/verificar-simulador.mjs).

Los planes guardados pueden tener una versión anterior de un plato con el mismo título. La preparación de chía con mango usa bebida de arroz cuando figura entre los ingredientes del plan guardado. La receta vigente usa chía y mango. Se verificaron el panel del plato, las cantidades y la respuesta del coach local. [Prueba del plan aceptado](../tests/food/accepted.test.ts) · [Prueba de la interfaz](../tests/food/preferences.test.tsx).

La compilación `965c952` pasó en CloudFront con ambos planes ficticios en Chromium y WebKit. Con una porción y media, la receta anterior muestra 225 ml de bebida de arroz en el panel y el coach local. La variante actual conserva sus dos ingredientes. La verificación de la demo instalable cotejó los 169 recursos de su inventario. [Demo pública](https://d21tf1ky39nnuh.cloudfront.net/simulador/) · [Cambio publicado](https://github.com/rseguranot/HomeGym/commit/965c952326a760aacf74be784229946e7b7f929a).

## Contratos de integración

- `loadFood` en [src/integration/food.ts](../src/integration/food.ts) recibe la instantánea de demo o la vista de la cuenta activa. El ámbito se deriva de la semana aceptada y la pertenencia al hogar. La semana tiene 35 turnos. No reconstruirla a partir del cuestionario después de cambiar un desayuno.
- `review` en la apertura del menú significa que falta la porción base. Mostrar los platos sin cantidades de compra hasta que la persona confirme una cantidad. `change({ type: 'portions', portions })` fija la base. `portion` modifica un turno concreto. Los componentes reciben el nuevo estado después de cada operación.
- `period` admite la semana del plan, 14 días desde el mismo lunes o un mes calendario tocado por la semana. Si la semana cruza el cambio de mes se puede elegir cualquiera de los dos. Los ajustes se conservan al regresar al período anterior. La ampliación del menú no cambia el calendario de entrenamiento.
- `replace` exige una alternativa compatible. `exclude` aplica a partir de la fecha seleccionada, hasta el domingo o en forma permanente. `allow` retira esa preferencia. Las restricciones por dieta y alergias se siguen validando. Las preferencias pertenecen a la persona, las porciones y cambios al perfil, hogar, lunes y revisión del plan.
- `draft` crea un borrador del menú. `review` verifica los datos de la ingesta, calcula el total proyectado y entrega la revisión para mostrarla. Solo `confirm` con esa revisión y confirmación explícita cambia el diario. Una corrección requiere el identificador original, el modo `edit` y otra revisión. Un reintento idéntico no suma calorías. Al eliminar se vuelve a calcular el día.
- `saveStock` recibe existencias y compras ya hechas. Cada cantidad se descuenta una vez en el período. Los frescos semanales son el desglose del total general. Si se sustituye un plato, lo comprado sigue disponible y el excedente queda en `leftovers`. Un cambio de hogar mantiene el diario de la persona y utiliza una despensa distinta.
- Al cambiar de hogar se invalida la revisión anterior del menú y la despensa. Una edición preparada antes de la mudanza devuelve `409`, incluso si el titular vuelve a su hogar original y todavía tenía la misma semana. La misma asignación conserva su revisión. [Pruebas de menú y despensa](../tests/accounts/food.test.ts).
- `deleteFoodProfile` limpia en el dispositivo el diario, las preferencias, los cambios por semana y la despensa vinculada al perfil eliminado. Salir del grupo conserva el historial. El borrado remoto de otras copias desconectadas queda pendiente.
- Si una corrección mueve la ingesta a otro turno, el turno libre admite un nuevo registro. Un segundo intento conserva el mismo identificador. Cambiar el período conserva el plato al que se ajustó cada porción.
- `FoodSource.restrictions` admite ingredientes de intolerancias e indicaciones adicionales del perfil, sin anular la dieta ni las alergias. Los datos deben venir de una fuente de confianza. La captura en el cuestionario sigue pendiente.

## Confirmar una comida sin conexión

En el laboratorio, abrir el menú del perfil activo y confirmar las porciones con conexión. Una vez cargado, desconectar la red, tocar «Agregar comida», revisar el plato y confirmarlo. La copia pendiente cuenta en el total de este dispositivo. El resto de los dispositivos la verá cuando se sincronice. Los borradores y las consultas al coach quedan fuera del diario.

Al volver la red, regresar a la aplicación o volver a abrir el menú, HomeGym comprueba la sesión, las restricciones y las revisiones del plan, del menú y del diario. Si el registro ya existe con los mismos datos, retira el pendiente. Si los datos difieren, «Revisar pendiente» permite consultar la copia local antes de volver a registrar la comida. La copia en conflicto y los cambios posteriores de la misma secuencia quedan fuera del total. Para retirar una copia, abrir «Descartar copia pendiente» y pulsar «Confirmar descarte local». El registro guardado en la cuenta se conserva.

La [cola privada](../src/integration/pending-meals.ts) comparte con el menú la fila de IndexedDB de cada titular. Al eliminar el perfil en el dispositivo se retira la fila con sus pendientes y se invalidan las vistas anteriores. Antes del primer intento de envío se puede abrir una comida nueva marcada como «Pendiente», corregir los datos y confirmar los cambios o elegir «Eliminar comida» y confirmar la eliminación. La corrección actualiza la copia local. Si se elimina, desaparece del total y del siguiente envío. Una vez iniciado el envío, HomeGym vuelve a comprobar la cuenta antes de permitir cambios, incluso si se perdió el acuse. Los cambios de menú y despensa siguen requiriendo conexión.

### Corregir una comida sincronizada

1. En el laboratorio, confirmar un desayuno con conexión. Abrir el mismo perfil en otro navegador y comprobar que allí aparece una sola vez.
2. Desconectar el primer navegador. Abrir el desayuno en el diario, ajustar la porción o los ingredientes, revisar y confirmar. El total local sustituye la estimación anterior. La otra sesión conserva la versión guardada en la cuenta hasta la sincronización.
3. Recuperar la red sin hacer otros cambios. El desayuno conserva su identificador y pierde la marca «Pendiente». Varias correcciones sin enviar del mismo plato producen una sola escritura. Si se vuelve a los datos originales antes del primer envío, se retira la corrección.
4. Repetir, esta vez guardando una corrección distinta en el segundo navegador antes de reconectar el primero. Al volver la red debe figurar el valor del segundo navegador. En «Revisar pendiente» comprobar la copia local y descartarla. El descarte conserva la comida de la cuenta.

La aplicación compara la versión original que se revisó con el registro de la cuenta, además de verificar las revisiones del diario, el menú y el plan. Una corrección nunca da de alta una comida eliminada desde otro equipo.

### Eliminar una comida sincronizada

1. En el laboratorio, abrir el diario de una cuenta ficticia y registrar una comida con conexión. Cortar la red. Abrir la comida, elegir «Eliminar comida» y revisar el aviso antes de confirmar la eliminación. El total del día se recalcula en este dispositivo.
2. Abrir «Eliminación pendiente» y pulsar «Deshacer eliminación». Debe volver la comida con su porción y su estimación. Si ya había una corrección sin enviar, también se recupera.
3. Repetir la eliminación y, antes de reconectar, corregir ese mismo registro desde otro navegador. Al volver la red, el diario debe mostrar el valor de la segunda sesión. Abrir «Revisar pendiente» y descartar la copia local conserva el registro de la cuenta.
4. Probar otra eliminación, esta vez sin cambios en la segunda sesión. Al volver la red se retira de la cuenta. Si la respuesta se pierde, la aplicación consulta el diario antes de decidir si todavía debe enviar el cambio. Deshacer está disponible hasta el primer intento de envío.

El cliente vuelve a comprobar el plato original y la revisión del diario. El servidor verifica además el hogar, la semana y las revisiones de plan y menú. Una nueva comida en el mismo turno recibe otro identificador mientras haya una eliminación pendiente.

### Recuperar el diario tras cambiar de hogar

El diario confirmado acompaña al titular. Una comida pendiente se revisa contra el hogar y la versión del menú en que se preparó. Si la persona cambia de hogar mientras un equipo está sin conexión, al volver y confirmar las porciones del nuevo menú aparece «Revisar pendiente». La copia queda fuera de los totales. Descartarla solo retira esa copia del equipo.

El [recorrido de traslado y reingreso](../tests/accounts-mobile/membership-refresh.spec.ts) cubre la reconexión con el diario vacío y una actualización posterior desde otro equipo. También comprueba que el nuevo perfil creado tras una baja no herede una corrección sin enviar del perfil anterior, aunque use el mismo correo de laboratorio.

### Recuperar un pendiente tras vencer la sesión

1. En el laboratorio, confirmar una comida sin red, comprobar que figura como «Pendiente» y dejar la aplicación en segundo plano. Recuperar la conexión. El diario espera a que la pantalla vuelva a estar visible.
2. Al reanudar, simular el vencimiento de la sesión durante el primer envío. Debe aparecer el acceso al laboratorio. La copia sigue en este dispositivo, fuera de la pantalla de acceso.
3. Entrar con otro perfil en el mismo navegador. Verificar que conserva su propio diario y que la comida pendiente del primer perfil sigue sin enviarse.
4. Cerrar la sesión y volver a entrar con el perfil original. Si el plan, el menú y el diario siguen siendo compatibles, debe aparecer una sola comida y desaparecer la marca «Pendiente».

El [ensayo automático](../tests/accounts-mobile/family-week.spec.ts) simula la suspensión con eventos de página y el vencimiento con una respuesta HTTP 401. Si una escritura ya salió al ocultar la pantalla, HomeGym comprueba su resultado al volver antes de continuar con otras comidas. Las [pruebas de integración](../tests/integration/diary-resume.test.ts) también interrumpen la recarga posterior al guardado.

### Revisar cambios de una semana anterior

1. En el laboratorio, abrir el mismo perfil ficticio en dos navegadores. Registrar un desayuno. Desconectar el primero, ajustar la porción de ese desayuno y confirmar la corrección.
2. En el segundo navegador, ir a Progreso y activar la semana siguiente. Dejar las porciones de la nueva semana sin confirmar.
3. Reconectar el primer navegador y entrar a Alimentación. Abrir «Revisar pendiente» para comprobar la fecha, el plato y las cantidades anteriores. El diario de la cuenta conserva el desayuno original. La corrección queda fuera del total de la nueva semana y sigue en la descarga privada del primer navegador.
4. Se puede conservar la copia y seguir registrando comidas una vez confirmadas las nuevas porciones. Para retirarla, elegir «Descartar copia pendiente» y «Confirmar descarte local». El descarte no cambia los registros de la cuenta.

Las copias de una semana anterior se revisan por separado en el diario privado del titular, incluso si se trasladó de hogar antes o después de activar la nueva semana. No bloquean los registros nuevos ni se envían con el menú actual. Un traslado de ida y vuelta dentro de la misma semana sigue invalidando la revisión anterior. Si la cuenta ya refleja el mismo cambio, HomeGym retira el pendiente al verificarlo. Si los dos planes incluyen el mismo turno en un menú de catorce días, una comida nueva recibe un identificador distinto al de la copia pendiente. [Pruebas del cambio de semana](../tests/integration/diary-rollover.test.ts).

### Conexión simultánea en dos pestañas

En dos pestañas del mismo navegador con el mismo perfil, una consulta la cuenta y procesa los cambios mientras la otra espera. Si la primera se cierra durante el envío, la segunda consulta qué recibió la cuenta. Si la solicitud se quedó en el dispositivo, la segunda pestaña la envía. Si ya se guardó y se perdió el acuse, continúa con la siguiente. Se comprobó este comportamiento con altas, correcciones y eliminaciones combinadas en la [prueba de cierre con cambios pendientes](plan-desarrollo.md#cierre-antes-o-después-de-guardar-el-primer-cambio).

Si otro equipo corrige el plato durante la espera, la versión de la cuenta se conserva. Las copias que difieren quedan en «Revisar pendiente» y las siguientes operaciones de esa secuencia también se detienen. Descartar una copia no envía las demás. Si el otro equipo ya confirmó exactamente la misma corrección o eliminación, la segunda pestaña reconoce el resultado y continúa con los cambios compatibles. Ver el [ensayo con un segundo equipo simulado](plan-desarrollo.md#cambios-desde-otro-equipo-durante-el-relevo).

La reserva se guarda junto a la cola de ese perfil en IndexedDB y se renueva mientras la pestaña trabaja. Si la pestaña desaparece, la reserva vence cinco segundos después de la última renovación. Cuando hay Web Locks, el navegador también organiza el orden de espera. Si ese permiso se deniega o la espera supera los 15 segundos, la reserva de IndexedDB sigue protegiendo la cola. Los demás dispositivos comprueban la versión del diario y del menú en el servidor. [Pruebas en navegadores](../tests/accounts-mobile/diary-tabs.spec.ts) · [Aislamiento y caducidad de las reservas](../tests/integration/diary-turn.test.ts).

## Sesión y privacidad

Al salir, cambiar de hogar o eliminar una cuenta en una pestaña, se invalida el acceso anterior del perfil afectado en otras pestañas del mismo origen. Al cerrar la sesión general se invalidan todas. La comprobación local complementa los permisos del servidor. Los dispositivos distintos y los cambios realizados sin conexión necesitan revalidación remota.

En el laboratorio, la descarga del historial agrega `localMeals` para registros locales anteriores y `pendingMeals` para comidas pendientes, incluidas las que requieren revisión. Requiere que la cuenta activa y la exportación identifiquen al mismo titular. Omite las copias idénticas ya presentes en `diary`. La descarga marca las correcciones con `mode` igual a `edit` y conserva el identificador del plato. Para una eliminación pendiente conserva solo `id` y `mode` igual a `remove` mientras el registro siga en la cuenta. La copia original usada para comprobar el cambio permanece en el dispositivo y la descarga deja intacta la cola. No incorpora despensa, consultas, fotos ni grabaciones. Una cuenta sin membresía activa solo recibe la exportación del servidor. Para recuperar los registros del dispositivo hace falta reingresar con una invitación nueva y la misma cuenta.

Una revisión abierta se vuelve a comprobar al confirmar. Si cambió el menú en otra pestaña se pide una nueva revisión. El diario solo registra lo que se comió. Se puede declarar un plato legítimo aunque esté pausado por gusto. Una alergia o incompatibilidad de dieta sí bloquea el registro incompatible.

## Consultas, avisos y resumen

- `consult(draft, context)` comprueba restricciones, porción, ingredientes y estimación antes de comparar. Solo calcula el margen para adultos con una referencia diaria aportada. Si faltan turnos anteriores, pide aclararlos. El contexto `previousSlotsConfirmed` permite informar que no falta ningún registro. La consulta no guarda comida ni inventa una meta. Para registrarla se muestra la revisión recibida y se confirma de manera explícita.
- `foodReminderInput` conecta las reglas de avisos con los platos vigentes y los turnos registrados. La corrección o el borrado se reflejan al volver a calcular. No pide permisos ni envía notificaciones.
- `weeklyFood` resume en privado los datos confirmados hasta la fecha de corte. Si faltan días se limita a las fechas con datos. No compara platos que quedaron fuera de la vista mensual ni asigna una meta calórica.
- `nextWeek()` prepara una vista previa de Alimentación desde el lunes siguiente al plan aceptado. Mantiene los platos y las porciones ya elegidos en el menú extendido. Para calcular la compra solo lleva el excedente tras reservar lo previsto para las fechas anteriores del período visible. No altera las existencias, el consumo ni la semana activa.
- Al preparar y activar la siguiente semana en Progreso, se conservan los cambios explícitos de plato y porción de los turnos futuros del mismo perfil y hogar. Las restricciones vigentes se revisan al mostrar y al confirmar las porciones. El nuevo plan vuelve a pedir la porción general y sigue separando los platos previstos del diario de consumo. [Prueba de la demo](../tests/integration/food.test.ts) · [Prueba de cuentas](../tests/integration/account-food.test.ts).
- La prueba de compras previstas resta las cantidades de la receta anterior y suma las del desayuno elegido, calculadas para su porción individual. La consulta conserva el menú activo y el diario. El recorrido del desayuno al activar la semana pasó en Chromium y WebKit en CI. [Prueba de cantidades al cambiar de semana](../tests/integration/food.test.ts) · [Verificación del simulador](https://github.com/rseguranot/HomeGym/actions/runs/50686883142).

## Cocina del hogar

El [contrato de cocina](../src/contracts/kitchen.ts) usa los comandos de cuenta del laboratorio. La aplicación debe pedir confirmación antes de compartir. El acceso a un grupo familiar por sí solo no activa la cocina conjunta.

1. Consultar `kitchen` para obtener la revisión y la autorización propias. Se parte de `share: null`. Usar siempre la revisión devuelta, incluso si nunca se compartió el menú, porque una mudanza invalida los envíos anteriores. Construir una propuesta mediante `kitchenShare(food, choices)` con la semana aceptada y sus ajustes. Omitir `choices.period` conserva ese alcance de siete días aunque la persona esté mirando otro período. Para autorizar una quincena o un mes completo se debe indicar expresamente el período visible.
2. Tras la confirmación personal, enviar `shareKitchen` con `revision` y `share`. Incluye el hogar, los participantes elegidos, los cinco turnos de cada fecha con sus porciones, los turnos a compartir, ausencias y restricciones necesarias para cocinar. No incluye ingestas ni fotografías. Cada integrante confirma por sí mismo. Un reintento idéntico conserva la revisión. Un cambio concurrente incompatible requiere volver a leer.
3. El [servidor](../server/accounts/kitchen.ts) comprueba la sesión, la familia y el hogar, contrasta los turnos con el plan aceptado y reconstruye los ingredientes desde el catálogo. Solo devuelve `combined` al consultar `kitchen` si todos autorizaron el mismo conjunto de personas, el mismo lunes de referencia y el mismo período. No revela quién falta por confirmar. El orden interno es estable para que todos reciban las mismas cantidades.
4. Cada persona participa en los turnos que eligió, descontando sus ausencias. Si no hay un plato compatible se preparan alternativas separadas. La respuesta contiene el menú del titular, sus preparaciones y los ingredientes agregados. Otras personas no reciben su diario ni sus restricciones individuales. El total de ingredientes puede permitir inferir preferencias en hogares pequeños.
5. La consulta opcional con `pantry` y `purchased` descuenta cada existencia una vez. El servidor no guarda esas cantidades. Para retirar el permiso enviar `shareKitchen` con la revisión vigente y `share: null`. Al cambiar de hogar, salir o eliminar el perfil se invalidan las autorizaciones afectadas. Regresar al hogar no las reactiva.

**Alcance de prueba.** Se conserva la última propuesta por titular para el período elegido en el servidor local efímero. La descarga individual incluye la propuesta propia si existe. Al sustituir platos localmente hay que volver a confirmar la propuesta para compartir los cambios. Los períodos posibles son la semana aceptada, 14 días desde su lunes o un mes calendario que toque esa semana. Una ausencia o una comida compartida se identifican por fecha y turno, sin extenderlas a otros días. La compra general ya incluye los frescos semanales. El envío desde dispositivos reales y la sincronización automática entre equipos siguen pendientes.

El laboratorio acepta grupos de dos a cinco perfiles. Para evitar pérdidas de precisión, las porciones compartidas admiten hasta tres decimales y un máximo técnico de 100. Los comandos admiten hasta 16 KiB. Solo el envío de una quincena o un mes mediante `shareKitchen` admite hasta 64 KiB por la cantidad de platos. Se rechazan las cantidades fuera de rango sin modificar el acuerdo vigente.

## Comprobación local

Desde la raíz con Node y las dependencias instaladas, ejecutar lo siguiente en PowerShell.

```powershell
npm.cmd run typecheck
.\node_modules\.bin\vitest.cmd run tests/food tests/integration/food tests/accounts/household-food.test.ts --no-cache
npm.cmd run build
npm.cmd run test:e2e -- food.spec.ts
npm.cmd run test:accounts -- kitchen.spec.ts
```

Los ensayos de navegador usan datos ficticios y un módulo temporal de pruebas. Verifican los adaptadores con IndexedDB y recarga sin conexión, sin abrir el micrófono ni enviar fotos. El ensayo de cocina emplea dos contextos independientes contra el servidor de laboratorio en Chromium y WebKit. Mantener separadas estas pruebas de los recorridos de interfaz.

## Límites de la demostración

Las cantidades del catálogo son ficticias. El tiempo y la dificultad de las recetas son orientativos. Las calorías se introducen como estimaciones revisadas para el registro, sin generar metas de adelgazamiento. No usar con información personal real. Las cuentas del laboratorio permiten ensayar la sincronización entre navegadores con un servidor local. En la demo pública, el diario y las existencias se quedan en el dispositivo. El ensayo en teléfonos, el análisis de fotos y la conversación por voz siguen pendientes. Ver [motor de menús](../src/food/README.md) para los límites de la cocina compartida y del catálogo.
