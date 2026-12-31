# HomeGym

**[Versión familiar en desarrollo](docs/plan-desarrollo.md#versión-familiar--codexversion-familiar)** · Rama `codex/version-familiar`. [Simulador público](https://d21tf1ky39nnuh.cloudfront.net/simulador/) con datos ficticios. Prueba Mi perfil, Entrenamiento → Biblioteca de ejercicios y Progreso → Preparar próxima semana. En Progreso puedes abrir la línea de tiempo. APK local de pruebas 0.15.0, código 15. Confirma porciones en Alimentación y prueba «¿Cómo preparo el desayuno del lunes?». Pregúntale al coach «¿Cómo me fue el lunes?», «¿Cómo voy esta semana?» o «¿Qué hay de merienda el martes por la tarde?». El simulador usa datos ficticios locales. La instalación en un teléfono sigue pendiente. [Verificación de la actualización](docs/android-operacion.md#verificar-la-migración-a-0150). La web puede recibir mejoras entre compilaciones.

**[Diario sin conexión en el laboratorio](docs/alimentacion-e4.md#confirmar-una-comida-sin-conexión)** · En la rama `codex/version-familiar`, ejecuta `npm.cmd run lab`. Con una cuenta ficticia y el menú cargado, registra una comida, corta la red y corrige la porción. Al reconectar, comprueba que se actualiza el mismo registro. También puedes confirmar comidas nuevas, [eliminar un registro y deshacerlo antes del envío](docs/alimentacion-e4.md#eliminar-una-comida-sincronizada). Si otro dispositivo activa la semana nueva, abre [Revisar pendiente](docs/alimentacion-e4.md#revisar-cambios-de-una-semana-anterior) para consultar la copia anterior. La demo pública conserva los datos en el dispositivo.

**[Decisiones de interfaz del 31 de diciembre](docs/plan-desarrollo.md#fichas-saldos-y-horarios)** · Abre el ejemplo de Ana y acepta su plan. En Familia, la ficha de Luis muestra cuatro cifras ficticias. En Inicio → Mis recordatorios → Horas de silencio puedes activar el intervalo y ajustarlo en AM/PM. Los saldos por familia se prueban con Alex en el [laboratorio del coach](src/coach/README.md#probar-el-presupuesto-del-propietario).

**[Familia de ejemplo](docs/simulador.md#familia-de-ejemplo)** · Rama `codex/familia-demo`. Abre el [simulador sin contraseña](https://d21tf1ky39nnuh.cloudfront.net/simulador/), acepta el plan de ejemplo y entra a Familia para probar la vista previa de medallas y los mensajes de ánimo locales. En Safari de iPhone, usa la [demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/) para añadir HomeGym a Inicio y probar la reapertura sin conexión después de la primera carga. Para Android, consulta la [copia privada de depuración con recuperación de la lectura local](docs/android-operacion.md#copia-de-depuración-con-recuperación-de-la-lectura-local).

**[Progreso y coach local](docs/simulador.md#progreso-y-coach-local)** · Rama `codex/progreso-coach-rd`. Prueba el resumen de la semana, los registros de comida y las consultas a Leo o Sofía desde el simulador.

**[Simulador por CloudFront](docs/simulador.md#cloudfront)** · La demo remota admite el marco de teléfono y la vista directa. Solo datos ficticios. Acceso sin contraseña. En la rama `codex/avisos-resumen` prueba Inicio → Mis recordatorios y Progreso → Escuchar resumen.

**[Menú dominicano, descansos y ejercicios por tiempo](docs/menu-rd-y-descansos.md)** · Rama de integración `codex/calendario-menu-rd`. Ejecuta `npm.cmd run simulator` y abre el ejemplo de Ana en un perfil nuevo. Acepta la semana y toca el lunes para probar la plancha de rodillas, revisar las cinco comidas o programar un descanso. El simulador conserva las semanas aceptadas. Usa otra ventana privada para probar desde cero. La web y las cuentas de laboratorio siguen siendo demostraciones con datos ficticios.

**[Simulador de celular y primer bloque E5](docs/simulador.md)** en `codex/e5-simulador-coach`. Ejecuta `npm.cmd run simulator` para abrir la app local en un marco de iPhone o Android. Elige **Abrir ejemplo con Ana** para revisar una semana sin llenar el cuestionario. Para probar el coach simulado, usa el [laboratorio independiente](docs/simulador.md#probar-el-coach-con-cuentas-de-laboratorio) con cuentas ficticias. La última APK local sigue siendo la demo 0.4.0.

**Demo 0.4.0 · [Alimentación y compras](docs/alimentacion-e4.md)** en `codex/e4-alimentacion`. Acepta la semana y abre **Alimentación**. Toca la próxima comida para confirmar porciones, revisar ingredientes o cambiar el plato. En **Agregar comida** revisa y confirma lo que comiste. En **Compras** registra lo que ya tienes. Usa datos ficticios. Las fotos se incluyen al recuperar los [medios privados](docs/pantallas.md). El laboratorio de cuentas permite probar la cocina compartida con autorización de cada integrante del hogar.

**Entrenamiento E3 · [codex/e3-entrenamiento](https://github.com/rseguranot/HomeGym/tree/codex/e3-entrenamiento) · demo 0.3.0.** Acepta la semana, elige una fecha con rutina y entra en **Entrenamiento → Empezar entrenamiento**. La [guía de entrenamiento](docs/entrenamiento-e3.md) explica cómo retomar sin conexión, corregir el conteo, configurar el audio y consultar el resultado en Progreso. Incluye referencias estáticas para dos movimientos si recuperas los [medios privados](docs/pantallas.md). La versión de GitHub Actions usa las guías en texto.

**Rama de integración [codex/e2-cuentas](https://github.com/rseguranot/HomeGym/tree/codex/e2-cuentas).** Para probar cuentas e invitaciones en Windows, ejecutar `npm.cmd ci` y `npm.cmd run lab`. Abrir [el laboratorio local](http://127.0.0.1:4185) con perfiles ficticios. El servidor pierde su estado cuando se detiene. Consultar la [guía de cuentas](docs/cuentas.md), la [plantilla de AWS](docs/infra-e2.md) y el [estado de cada entrega](docs/plan-desarrollo.md).

La APK y la web predeterminadas siguen en modo demostración. Google requiere configurar el entorno de prueba antes del primer acceso real. No usar datos personales ni compartir el laboratorio por internet.

Proyecto de app móvil en español para entrenar en casa. La idea es poder empezar una sesión sin equipo, ver cómo se hace cada ejercicio y ajustar la siguiente rutina con lo que ocurrió durante el entrenamiento.

**Demostración E1 · 16 de diciembre de 2026.** Web instalable y APK de depuración con dos perfiles ficticios, cuestionario reanudable, revisión de la semana y calendario. La cuenta de Google, las invitaciones y el coach están simulados. Los datos permanecen en IndexedDB en ese navegador o instalación. Usar exclusivamente datos ficticios. Las secciones Progreso y Familia muestran el alcance pendiente.

## Probar la demostración

En la rama de integración, con Node.js 26, npm y PowerShell 7, ejecutar desde la raíz del proyecto.

```powershell
npm.cmd ci
# Opcional con el perfil AWS personal, para incluir las fotos privadas
.\scripts\recuperar-medios.ps1 -Verificar
npm.cmd test
npm.cmd run build
npx.cmd playwright install chromium webkit
npm.cmd run test:e2e
npm.cmd run preview -- --host 127.0.0.1 --port 4182 --strictPort
```

Abrir [la vista previa local](http://127.0.0.1:4182). Elegir Ana o Juan, avanzar hasta la propuesta y probar «Hacer ajustes» y «Hablar con mi coach» antes de aceptar. Para repetir desde cero usar un contexto de navegador nuevo. En un iPhone físico la web instalable requiere alojar `dist/` en la raíz de un origen HTTPS de prueba. El servidor local en 127.0.0.1 solo está disponible en la computadora.

Consultar el [plan maestro](docs/plan-desarrollo.md), [compilación y comprobación de la APK](docs/compilacion-pruebas.md), [actualizaciones](docs/actualizaciones-android.md) y [medios](docs/pantallas.md). La compilación de GitHub Actions usa imágenes de respaldo gráficas y tipografía local. Las fotografías privadas solo se incorporan en el equipo autorizado.

La [primera maqueta con Sofía](docs/pantallas.md) y la [comparativa de personajes](docs/demostraciones.md) se conservan en S3 privado. Para desarrollar se usa la navegación de cinco secciones aprobada después de esas maquetas.

Usar los [casos de una semana de uso](docs/alcance-funcional.md) para verificar cada entrega.

## Qué se busca

- Poder elegir «Sin equipo» y un objetivo como «Bajar de peso» sin tener que elegir entre opciones pensadas para levantamiento de pesas.
- Ofrecer una app propia, gratuita para los usuarios de la familia, con un perfil y una rutina individual por persona.
- Preparar el primer plan a partir de un cuestionario sobre objetivos, medidas, actividad habitual, disponibilidad, lugar de entrenamiento, equipo y limitaciones. Contemplar también el gimnasio, el desarrollo muscular y las zonas de interés. Las preguntas concretas y los campos opcionales siguen en discusión.
- Seguir la demostración de un personaje, ver las repeticiones de la serie y reconocer los músculos que se trabajan con ayuda de una imagen.
- Preguntar el género en el perfil y mostrar las demostraciones con el personaje realista correspondiente, femenino o masculino, según la selección de cada persona. Ambas versiones conservarán el resaltado muscular integrado.
- Registrar el progreso y usar IA para revisar el entrenamiento y personalizar el plan. Falta definir qué podrá cambiar el asistente y qué requerirá confirmación.
- Se eligió Amazon Nova 2 Lite para chat, fotos y planificación, y Nova 2.5 Sonic para conversación por voz. La [primera prueba en español](docs/prueba-coach.md) cubre texto. Falta probar las fotos, la voz y el costo de uso con la versión de Sonic elegida.

## Cuenta y recuperación del perfil

**Primer ingreso.** Leo o Sofía da la bienvenida y guía a la persona durante el cuestionario inicial. Puede responder por voz o seleccionar opciones en pantalla.

**Secuencia de ingreso.** Tras validar la invitación y la cuenta de Google, comprobar la edad y preguntar el género del perfil para presentar al coach correspondiente antes de continuar el cuestionario.

**Cuestionario y primer plan.** Mostrar una pregunta por pantalla y una barra de progreso. Guardar las respuestas para que la persona pueda salir y retomar donde se quedó. Al terminar, el coach presenta un análisis personalizado y una vista previa del primer plan semanal para que la persona lo revise antes de confirmarlo.

**Revisión del primer plan.** Ofrecer «Aceptar mi plan», «Hacer ajustes» y «Hablar con mi coach». La persona puede cambiar horarios, ejercicios o comidas directamente o conversando con el coach. Mostrar la vista previa actualizada con los cambios solicitados y conservar el resto del plan. Solo «Aceptar mi plan» activa la versión revisada.

**Descarga y eliminación.** Cada persona puede descargar su propio historial y eliminar definitivamente su cuenta de HomeGym. Son acciones independientes. Salir del grupo conserva el historial para un posible regreso. Eliminar la cuenta impide recuperar ese historial con una nueva invitación.

**Pérdida de acceso a Google.** Un familiar puede vincular su perfil e historial a otra cuenta de Google tras verificar su identidad y recibir la autorización del propietario de HomeGym. La recuperación conserva los permisos vigentes y no reactiva una membresía cancelada. Falta definir cómo comprobar la identidad.

**Edad mínima confirmada.** La primera versión admite personas desde los 15 años cumplidos con Google e invitación. Queda por validar el acompañamiento antes de habilitar cuentas reales de adolescentes.

**Adolescentes de 15 a 17 años.** El coach adapta las actividades a su edad y prioriza hábitos y constancia sin fijar metas automáticas de adelgazamiento. El tablón familiar muestra su actividad y mantiene privados el peso y sus variaciones, también en clasificaciones y resúmenes familiares. Referencia para el diseño del coach, [guía de salud para adolescentes del NIDDK](https://www.niddk.nih.gov/health-information/informacion-de-la-salud/control-de-peso/hazte-cargo-salud).

**Acceso privado por invitación.** El enlace general de la aplicación no concede acceso. El alcance de cada cuenta depende de quién emite la invitación.

**Invitación familiar.** El administrador indica el correo de Google del familiar y puede compartir el enlace por WhatsApp. Al aceptar, HomeGym comprueba que el correo verificado por Google coincide con el de la invitación. Si se abre con otra cuenta, se ofrece cambiar de cuenta sin consumir la invitación ni conceder acceso al grupo.

**Límite inicial para controlar gastos.** Cada grupo familiar admite como máximo cinco personas en total, un administrador y hasta cuatro familiares. El límite se aplica al grupo completo, aunque sus integrantes vivan en hogares distintos.

**Salida y regreso de un miembro familiar.** Al salir del grupo se libera su cupo y pierde el acceso a HomeGym. Su historial personal se conserva asociado a su cuenta de Google. Al aceptar una nueva invitación con la misma cuenta y un cupo disponible, recupera su perfil y sus registros anteriores sin crear un perfil duplicado. El enlace anterior y el inicio de sesión con Google por sí solos no restablecen el acceso.

| Rol | Permisos |
| --- | --- |
| Propietario de HomeGym | Es el único que puede autorizar a otra persona a crear y administrar su propio grupo familiar. |
| Administrador familiar | Recibe una invitación directa del propietario. Puede crear su grupo e invitar a sus miembros sin solicitar aprobación al propietario. No puede conceder permiso para crear otros grupos. |
| Miembro familiar | Puede crear su cuenta personal con Google y participar únicamente en el grupo que lo invitó. No puede crear grupos, unirse a otros ni invitar a más personas. |

Cada grupo mantiene sus datos separados. Por ejemplo, si el propietario invita a Juan, Juan puede crear el grupo Pérez. Quien reciba una invitación de Juan tendrá su propio perfil dentro de Pérez. La invitación familiar no transmite los permisos de Juan.

La entrada será mediante «Continuar con Google». Cada persona selecciona su cuenta y Google verifica su identidad. HomeGym no pide una contraseña propia. En otro dispositivo, entrar con la misma cuenta de Google debe recuperar el perfil, los planes, el historial y la pertenencia al grupo familiar. Escribir una dirección de correo por sí solo no acredita la identidad.

## Identidad del coach

**Control mensual del gasto de IA.** El propietario de HomeGym tendrá un panel exclusivo para consultar el consumo por familia y fijar dos límites mensuales, uno general y otro por grupo familiar. Recibirá una alerta al alcanzar el 80 % de cada límite. Si una familia agota su presupuesto, se pausarán las conversaciones de texto y voz con IA solo para ese grupo. Si se agota el presupuesto general, la pausa se aplicará a todos los grupos. Los entrenamientos y menús ya generados seguirán disponibles.

**Pendiente.** Decidir qué sucede con las fotos y la generación de nuevos planes al alcanzar un límite.

**Memoria personal.** Leo y Sofía recuerdan información relevante de conversaciones anteriores, preferencias y dificultades de cada persona para personalizar las recomendaciones en sesiones futuras. La memoria es privada por perfil y no se comparte con el grupo familiar. Un cambio pedido solo para hoy conserva su alcance temporal.

**Control de la memoria.** El coach guarda resúmenes relevantes para reducir el consumo de tokens. Cada persona puede consultar, corregir y borrar sus recuerdos. Queda por definir el plazo de conservación.

**Iniciativa durante el día.** El coach puede enviar notificaciones al teléfono incluso con la aplicación cerrada, si la persona ha habilitado los avisos. Leo y Sofía pueden iniciar una conversación privada cuando detectan patrones en las comidas o los entrenamientos, sin esperar al domingo. Hablan con naturalidad y franqueza, citan lo que se repite, explican cómo se relaciona con la meta personal y proponen una acción para hoy o la próxima semana. Si desconocen el motivo, preguntan. Una ocasión aislada o la ausencia de registros no bastan para afirmar que existe un hábito. Los cambios de horario siguen sujetos a confirmación.

Los dos coaches tienen nombres fijos. Los perfiles masculinos tendrán a **Leo**, con personaje y voz masculinos. Los perfiles femeninos tendrán a **Sofía**, con personaje y voz femeninos. Los nombres se mantienen en el chat, las conversaciones por voz y los entrenamientos. No habrá opción de renombrarlos. Cada coach tendrá una personalidad propia y coherente en todos los canales y adaptará su forma de motivar para complementar a la persona.

**Pregunta inicial confirmada.** «Cuando te cuesta seguir, ¿prefieres que te rete, que te anime o que te explique para qué sirve el ejercicio?». La respuesta orientará el tono de Leo o Sofía según lo que motive a cada persona.

**Estilo propuesto.** Leo plantea retos breves y concretos. Sofía destaca avances y propone el siguiente paso. Ambos pueden ser directos, tranquilos o explicativos según las preferencias expresadas por cada persona. Se propone permitir ajustes durante la sesión.

Para la primera prueba se proponen las voces de Carlos para Leo y de Lupe para Sofía. Son identificadores técnicos de voz. En HomeGym solo se presentarán como Leo y Sofía. Consultar el [catálogo de voces en español](https://docs.aws.amazon.com/es_es/nova/latest/nova2-userguide/sonic-language-support.html) y la [compatibilidad de Nova 2.5 Sonic](https://docs.aws.amazon.com/ai/responsible-ai/nova-2-5-sonic/overview.html).

## Plan semanal

**Música sin conexión.** HomeGym usará pistas instrumentales propias, guardadas en S3 privado. Las pistas seleccionadas se descargarán junto con la rutina para que sigan sonando aunque se pierda la conexión.

**Comentarios personales del coach.** En el resumen privado de cada semana, Leo o Sofía reconoce avances y señala con franqueza qué se apartó del plan. Usa ejemplos concretos de alimentación y entrenamiento, tiene en cuenta las dificultades comunicadas y propone un paso alcanzable. Para adultos con una meta de peso, compara la tendencia con la proyección. Distingue datos registrados de estimaciones, reconoce si faltan registros y evita atribuir un cambio de peso a una causa desconocida. Para adolescentes se centra en hábitos y constancia.

**Al terminar cada entrenamiento.** Leo o Sofía pregunta cómo se sintió la persona y si la sesión le resultó fácil, adecuada o muy difícil. Para ajustar las próximas rutinas combina esa respuesta con lo que completó, el tiempo disponible, su objetivo y el plazo deseado. Si le cuesta mantener el plan, puede reducir la duración o la dificultad para favorecer la constancia. Un ajuste puntual conserva el horario habitual.

**Revisión de la fecha.** Si el progreso indica que una persona adulta necesita más tiempo para alcanzar su meta, el coach le propone una nueva fecha estimada y explica el motivo.

**Propuesta para evaluar.** Evitar subir la exigencia automáticamente por una sola sesión fácil o por acercarse la fecha.

**Decisión confirmada.** Al terminar el cuestionario inicial, cada persona recibe una propuesta para la semana completa. El coach prepara un nuevo plan cada semana. Así se puede ver con anticipación qué días están previstos para entrenar y organizar el tiempo disponible.

**Propuesta para evaluar.** Guardar el plan vigente para que la pantalla «Hoy» muestre la sesión correspondiente sin generar otra en cada apertura. Al preparar la semana siguiente, comparar lo previsto con lo realizado, considerar el esfuerzo por ejercicio y explicar brevemente qué cambia y por qué. Distinguir los ajustes puntuales de los cambios permanentes del perfil.

**Horario habitual.** El coach conserva los días y horarios de cada perfil al preparar la semana siguiente. Solo los cambia si la persona lo solicita. No necesita volver a preguntar por su disponibilidad cada semana.

**Sesión perdida.** El coach busca un horario libre esa misma semana y propone recuperar la sesión. Solo la mueve si la persona acepta. También se puede omitir y seguir con el plan. El resto de las sesiones y el horario habitual se conservan.

**Menos tiempo hoy.** Si la persona puede entrenar pero dispone de menos tiempo, el coach adapta la sesión a los minutos que indique para ese día. El ajuste no modifica la duración habitual, la meta semanal ni las demás sesiones.

**Cambio de lugar o equipo.** Cuando la persona indique que hoy entrena en otro lugar o sin su equipo habitual, el coach mantendrá el objetivo de la sesión y sustituirá solo los ejercicios incompatibles. El cambio se limita al día actual y conserva las preferencias habituales.

**Cierre semanal.** La semana va de lunes a domingo. El domingo por la tarde cada persona puede leer el resumen de avances y escucharlo con la voz de su coach, Leo o Sofía. También se presentan el plan de entrenamiento, el menú y la lista de compras de la semana que comienza el lunes. Si se registra otra sesión ese domingo, ambas versiones del resumen reflejarán los resultados actualizados.

## Navegación principal

**Marca elegida.** HomeGym conserva su nombre. La [opción B de identidad visual](docs/pantallas.md#identidad-visual-de-homegym) define el ícono con una H inclinada, el logotipo deportivo y la paleta grafito y verde lima. Se mantiene la opción A de la comparativa de ejercicios para mostrar músculos sobre el personaje realista.

**Preferencias personales.** Cada persona puede cambiar su foto de perfil, elegir entre libras y kilogramos y usar el modo claro, oscuro o automático según la configuración del teléfono. Cambiar la unidad modifica la presentación del peso y conserva el historial.

La barra inferior tendrá cinco secciones en este orden, Inicio, Entrenamiento, Alimentación, Progreso y Familia. Un botón flotante permitirá hablar con Leo o Sofía desde cualquiera de ellas. Esta decisión actualiza la navegación de las primeras maquetas.

## Entrenamiento

La sección muestra la rutina de hoy, la duración estimada, los músculos que se trabajan, el equipo necesario y los ejercicios con sus demostraciones. La biblioteca permite consultar ejercicios en cualquier momento.

La persona puede pedirle al coach una rutina para hoy indicando la zona que quiere trabajar y el tiempo disponible, por ejemplo, «Hoy quiero trabajar piernas durante veinte minutos». El coach toma en cuenta el equipo y las limitaciones del perfil sin modificar el horario habitual. La creación manual de rutinas queda para una versión posterior.

## Calendario personal

**Confirmado.** El calendario reúne entrenamientos, descansos y comidas de cada día en el mismo perfil. Las comidas registradas también aparecen en los días sin entrenamiento. Las consultas al coach que no se hayan confirmado como consumo quedan fuera del registro.

**Duración del menú.** Cada persona podrá pedir un menú para una semana, dos semanas o un mes completo. Cada día, incluidos los de descanso, tendrá desayuno, merienda de la mañana, almuerzo, merienda de la tarde y cena. El coach adaptará platos y porciones a los objetivos, peso, actividad, preferencias y restricciones del perfil. El entrenamiento seguirá planificándose semanalmente. Para los menús largos se propone mostrar cada domingo los días correspondientes sin reemplazar los platos ya elegidos.

**Plan y consumo.** Cada persona podrá cambiar los platos propuestos. Planificar o sustituir un plato no suma calorías al registro. Al confirmar la comida tras revisar los ingredientes y las porciones, el calendario mostrará lo que realmente se consumió y lo contará una sola vez.

**Calendario en Inicio.** En la parte superior de Inicio se muestran los siete días de la semana. Al tocar una fecha, la pantalla muestra los entrenamientos, las comidas y los descansos de ese día. Un botón permite ver el mes completo.

## Alimentación y metas

**Detalle de la receta.** Al abrir una receta, se podrán consultar dos datos opcionales, el tiempo de preparación y el nivel de dificultad.

**Corrección de comidas.** Cada persona puede editar o eliminar una comida registrada. Al guardar el cambio, se recalcula el total de calorías de ese día y se actualizan las sugerencias pendientes sin duplicar registros ni cambiar lo que ya comió.

**Porción dudosa en una foto.** Si la imagen no permite estimar bien la cantidad, el coach pide a la persona que indique o confirme la porción durante la revisión. No guarda una cantidad promedio por su cuenta.

**Alcance confirmado.** El coach preguntará por la alimentación desde el primer ingreso y combinará las recomendaciones de comida con el entrenamiento y el seguimiento de cada perfil. Explicará qué opciones elegir, cuáles conviene limitar o evitar según las circunstancias personales y qué alternativas hay.

**Consulta sobre un plato.** Cada persona podrá preguntar si un alimento o una comida encaja en su meta calórica del día. El coach tendrá en cuenta lo que ya se registró y dará una respuesta directa, con una explicación y opciones para ajustar la porción o los acompañamientos.

**Diseño propuesto.** Si faltan datos relevantes, preguntar por porción, preparación y extras. Mostrar qué parte del cálculo es una estimación. Distinguir si se superaría la meta de si existe una restricción alimentaria. No dar por seguro un plato con alérgenos sin verificar ni descontar calorías por una consulta. Registrar el consumo una sola vez cuando la persona lo confirme.

**Registro de comidas.** El botón «＋ Agregar comida» ofrece foto, voz y texto. Siempre se revisan los alimentos, las porciones y las calorías estimadas antes de guardar, incluso al agregar un plato desde una respuesta del coach. La persona puede corregir ingredientes o cantidades. Solo la confirmación añade el consumo al registro del día.

**Perfil alimentario.** Distinguir alergias, intolerancias e indicaciones profesionales de gustos y preferencias. Preguntar por comidas habituales, ingredientes disponibles, horarios y tiempo para cocinar. Mantener estos datos en el perfil privado.

**Preferencias del menú.** El coach propondrá un menú sin preguntar por dinero ni categorías de precio. La persona podrá indicar si quiere evitar un plato concreto o un ingrediente en todas las recetas y elegir la duración.

- **Esta semana no.** El coach ofrece alternativas para lo que queda de la semana, hasta el domingo inclusive. El lunes siguiente puede volver a sugerirlo sin necesidad de reactivarlo. Si la persona se cansó del huevo, la pausa no cambia sus gustos permanentes ni excluye el huevo de las semanas siguientes del menú mensual.
- **No me gusta.** El coach ofrece alternativas y guarda la exclusión de forma permanente para ese perfil.

Ambas opciones se aplican a los menús individuales y a las comidas compartidas en que participe la persona. Excluir un plato no descarta automáticamente sus ingredientes en otras recetas. El fin de una pausa nunca anula alergias, restricciones ni exclusiones permanentes.

**Listas de compras confirmadas.** Cada menú tendrá una lista general para todo el período elegido y una vista semanal de productos frescos. Los frescos ya están incluidos en el total general. Ambas vistas sumarán los ingredientes repetidos según las porciones previstas y reflejarán las cantidades disponibles en casa. Se propone recalcular ambas vistas al sustituir platos.

**Grupo familiar y hogares.** Un grupo familiar puede incluir varios hogares. Quienes viven en la misma casa podrán combinar sus listas si compran juntos. Los perfiles de hogares distintos mantendrán listas separadas. Se propone formar grupos por invitación, sin pedir direcciones, y compartir solo la información necesaria para cocinar y comprar.

**Cocina compartida confirmada.** Cuando varias personas del hogar cocinen juntas, el coach propondrá un mismo plato si es compatible con las restricciones de todos los participantes. Ajustará las porciones a cada perfil y sumará las cantidades para la compra. Si el plato no encaja para todos, se propone ofrecer una alternativa compatible. Cada persona confirmará su consumo por separado.

**Proyecciones.** Se busca mostrar una meta sugerida, avances estimados a tres y seis meses y una fecha orientativa. Proponer rangos revisables según los registros reales y explicar cuándo faltan datos. El [IMC no distingue entre grasa y músculo](https://www.cdc.gov/bmi/faq/). Antes de implementar estimaciones, revisar la población y las limitaciones del [planificador del NIDDK](https://www.niddk.nih.gov/bwp).

El [plan de desarrollo](docs/plan-desarrollo.md#revisión-del-modelo-para-las-proyecciones-de-peso) recoge esa revisión y las condiciones que faltan para validar una proyección. La demo informa que aún no hay una estimación y dirige a la bitácora personal.

**Selección de comidas compartidas.** El hogar podrá elegir qué comidas comparte y en qué días, por ejemplo solo las cenas de lunes a viernes. El resto del menú seguirá siendo individual.

## Progreso físico personal

**Pantalla de Progreso.** Una línea de tiempo permite revisar los cambios desde el primer registro. La persona puede consultar gráficas semanales, mensuales y anuales, comparar fotos y medidas, revisar entrenamientos completados y ver sus medallas. La línea de tiempo es personal.

**Recordatorios opcionales.** Ofrecer un aviso semanal para registrar el peso y uno mensual para actualizar las medidas y las fotos privadas.

**Seguimiento del coach.** En privado, Leo o Sofía compara el último peso con el de la semana anterior y cada medida con el registro mensual previo. En adultos, señala si hubo cambios, revisa la tendencia junto con la meta, los entrenamientos y las comidas registradas, y sugiere una acción concreta cuando sea útil. Si falta una referencia, lo dice. Una variación aislada no basta para atribuir una causa o cambiar el plan automáticamente. Para adolescentes, centrar los comentarios en hábitos y constancia. Las fotos sirven para comparación personal. El análisis automático de imágenes corporales queda fuera de esta decisión.

Cada persona podrá registrar su peso y las medidas de cintura, abdomen, pecho, brazos y piernas. Podrá consultar gráficas de evolución por fecha y comparar fotos privadas del antes y el después. Las fotos solo serán visibles para la persona que las guardó. El tablón familiar conserva sus reglas de visibilidad por edad.

## Tablón familiar

**Reacciones y mensajes de ánimo.** Los integrantes del grupo pueden reaccionar a los logros y avances visibles en Familia y dejar mensajes de apoyo, como «¡Buen trabajo!» o «¡Vamos, tú puedes!». Estas interacciones quedan dentro del grupo familiar.

**Objetivo confirmado.** Motivar al grupo familiar, incluso entre hogares distintos, mediante un tablón de actividad, comparaciones y reconocimientos semanales. Mostrar quién completó qué actividad y quién acumuló más sesiones o minutos. También se pidió comparar las libras perdidas.

**Métricas de adultos.** En el laboratorio, el tablón familiar muestra al grupo una ficha por integrante. La ficha de cada adulto incluye el peso inicial, el peso actual y dos variaciones en libras. No habrá una opción individual para ocultar estos datos de adultos dentro del grupo. «Esta semana» compara el peso actual con el inicio de la semana y «Desde el inicio» lo compara con el primer peso registrado como adulto. Indicar con palabras si el peso bajó, subió o se mantuvo. Si faltan mediciones para una cifra, mostrar «Sin registro» en esa celda.

**Medallas familiares.** Cada semana el tablón entrega insignias en varias categorías, incluida una para quien más ejercicio hizo. Al cierre de cada mes se reconoce a la persona destacada del grupo.

**Vitrina personal.** Cada integrante puede consultar todas sus medallas anteriores.

**Criterio elegido para el diseño.** Las cuatro categorías semanales son mayor actividad, constancia, superación personal y cumplimiento de objetivos. La persona del mes se elige por el porcentaje de sesiones de su plan completadas en el mes calendario. Así se pueden comparar horarios distintos. Las libras perdidas quedan fuera del puntaje.

**Retos colectivos.** Por ahora el coach no generará retos grupales automáticamente cada semana. Queda abierta la posibilidad de crearlos manualmente.

**Pendiente.** Concretar el cálculo de cada medalla semanal, los meses sin sesiones previstas y los empates.

**Acceso al tablón.** La visibilidad del peso se limita al grupo familiar. Se descarta el aviso específico al unirse al grupo. Esta regla no da acceso al historial completo ni a las consultas privadas con el coach.

## Qué hacía el prototipo

Se revisó la primera versión web de *A Tu Ritmo* en Sites. Se comparó el comportamiento de `dist/app.js` con las reglas de `dist/plan.js` y se probó el planificador con historiales ficticios. Las siguientes funciones sirven como referencia para discutir el alcance de HomeGym.

| Sección | Comportamiento observado |
| --- | --- |
| Hoy | Rotaba entre fuerza de cuerpo completo, cardio sin saltos y fuerza con movimiento. Incluía calentamiento, rondas, descansos y vuelta a la calma. |
| Guías | Seis demostraciones animadas, instrucciones y una variante más suave por movimiento. |
| Progreso | Mostraba sesiones, minutos guiados, esfuerzo y peso opcional. Los datos se guardaban en el navegador del dispositivo. |
| Coach | Aplicaba reglas locales y preparaba un resumen de hasta ocho sesiones, sin el peso, para copiarlo manualmente a ChatGPT. La app carecía de una conexión directa con un modelo de IA. |

El catálogo incluía marcha en el sitio, media sentadilla, flexión en la pared, elevación de talones, pasos laterales y bisagra de cadera. Los seis videos y sus imágenes de portada siguen en el proyecto original. Su reutilización está pendiente.

### Cómo se adaptaba el plan

- La meta semanal de 2 a 5 sesiones cambiaba el contador de progreso. La rutina se elegía según la cantidad de sesiones completadas.
- El tiempo disponible de 10 o 15 minutos seleccionaba dos o tres rondas. El punto de partida era una meta de tres sesiones por semana y una primera sesión de 7 min 30 s, que se mostraba como 8 min.
- El trabajo duraba de 15 a 30 segundos por ejercicio, en pasos de 5 segundos. Los descansos duraban 30 segundos. Dos sesiones fáciles consecutivas subían un nivel. Una difícil lo bajaba. «A mi ritmo» lo mantenía.
- Una interrupción por molestia bajaba un nivel si era posible y repetía la misma rutina. El registro no identificaba el movimiento implicado.

## Distribución y sesión guiada de HomeGym

**Distribución familiar.** Se acepta un enlace para acceder a HomeGym en Android y iPhone. Se propone una app web instalable con instrucciones para [Chrome en Android](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=es) y [Safari en iPhone](https://support.apple.com/es-es/guide/iphone/iphea86e5236/ios). El enlace no debe dar acceso a los datos familiares sin autenticación. Aún no hay una URL de instalación.

**Ritmo confirmado.** Leo o Sofía marcarán en voz alta el ritmo de las repeticiones. El contador seguirá la demostración y la voz sin exigir toques por repetición ni usar la cámara. Durante el descanso, la persona podrá corregir las repeticiones realizadas por voz o en pantalla sin interrumpir la rutina. Se conservará la meta original para compararla con el resultado.

**Control por voz confirmado.** Durante una serie, la persona podrá decir «pausa» o «más despacio» sin tocar el teléfono. La pausa detendrá el conteo y la demostración en la repetición actual. Al reducir el ritmo, la voz, el contador y el movimiento seguirán sincronizados. Probar ambos comandos con música en Android y iPhone.

**Continuidad de la sesión.** Al empezar se descarga la rutina con los videos, el conteo por voz y los descansos. Una vez descargada, continúa sin internet. La conversación en vivo con el coach espera la reconexión. Si la app se cierra, la sesión queda en pausa. Al abrirla se puede continuar desde la última repetición guardada o reiniciar la serie actual sin perder las anteriores. El progreso se guarda localmente y se sincroniza al recuperar la conexión sin duplicar registros.

**Recordatorios.** Avisar 15 minutos antes del entrenamiento y el domingo por la tarde cuando esté listo el plan semanal. Los avisos de comidas estarán desactivados hasta que cada persona los active. Cada persona podrá elegir qué comidas recordar y a qué hora. El aviso incluirá el plato sugerido y se cancelará si esa comida ya se registró.

**Música durante el entrenamiento.** Leo o Sofía elegirán automáticamente la música según la rutina. Se busca un sonido de gimnasio enérgico y motivador, con un pulso claro que ayude a seguir el ritmo del coach durante las repeticiones.

**Pausa por molestia o interrupción.** Al recibir el aviso, el coach detiene el conteo, el cronómetro y la demostración. Conserva el avance y espera una indicación expresa de la persona. No cambia de ejercicio ni reanuda la serie automáticamente.

**Control de volumen.** El coach podrá ajustar automáticamente la música y la voz durante la sesión. La persona también podrá modificar los dos volúmenes de forma independiente desde HomeGym. La app recordará ambos ajustes por perfil y dispositivo entre sesiones. Al hablar el coach, la música bajará temporalmente y luego volverá al nivel elegido por la persona. El ajuste temporal no sustituirá la preferencia guardada.

**Comandos adicionales elegidos para el diseño.** Permitir las mismas acciones desde la pantalla si el reconocimiento de voz no está disponible.

| Lo que puedes decir | Qué hace HomeGym |
| --- | --- |
| «Continuar» | Retoma la serie pausada desde el punto guardado. |
| «Repetir demostración» | Pausa la serie y muestra el movimiento sin sumar repeticiones. Espera a que la persona indique que quiere continuar. |
| «Cambiar ejercicio» | Propone una alternativa compatible con el objetivo, las limitaciones y el equipo de hoy. Espera confirmación y conserva el trabajo realizado. |
| «Descansar un poco más» | Amplía el descanso actual y anuncia cuánto tiempo queda. |
| «Terminar entrenamiento» | Pausa y pide confirmación. Si la persona acepta, guarda lo realizado y abre el cierre de sesión. Si cancela, permanece en pausa. |

**Propuesta de audio.** Si se pide ir más despacio, la música acompañará el nuevo ritmo.

Se propone probar en ambos sistemas la instalación, el registro de comidas por cámara y voz, el audio, el reproductor de ejercicios y el calendario. Falta definir la disponibilidad sin conexión fuera de la rutina descargada, el alcance de la autonomía del coach y la técnica de animación.

## Cómo retomar el proyecto

1. Clonar [rseguranot/HomeGym](https://github.com/rseguranot/HomeGym) en la rama `codex/version-familiar`. En una copia existente, revisar `git status -sb` y `git log -5 --oneline` antes de cambiar de rama o actualizarla.
2. Leer `AGENTS.md` y el [punto de reanudación](docs/plan-desarrollo.md#punto-de-reanudación). Para comprobar la integración en una copia nueva, ejecutar `npm.cmd ci`, `npm.cmd run typecheck` y `npm.cmd test`. El [ensayo familiar](docs/alcance-funcional.md#ensayo-familiar-de-una-semana-y-la-siguiente) usa el laboratorio local y perfiles ficticios.
3. Cuando se necesite AWS, configurar el perfil personal en la nueva máquina y verificar la identidad con `aws sts get-caller-identity --profile personal`. Las credenciales se mantienen fuera del repositorio.
4. Recuperar la primera lámina desde S3 privado siguiendo la [guía de recuperación](docs/demostraciones.md#recuperar-la-lámina-en-otra-pc). Registrar en GitHub las referencias y versiones de cada nuevo recurso visual. La preferencia es **A, personaje realista con el músculo resaltado sobre el cuerpo**. Queda por validar el esfuerzo de producción con una sola demostración antes de ampliar el catálogo.

GitHub conserva el contexto de desarrollo. El historial de entrenamiento pertenece al usuario y necesita su propio mecanismo de almacenamiento y recuperación.
