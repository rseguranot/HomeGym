# HomeGym · Cierre del análisis y plan de desarrollo

## Punto de reanudación

**Rama de integración `codex/version-familiar` · 31 de diciembre de 2026.** El laboratorio permite [confirmar, corregir y eliminar comidas sin conexión](#diario-de-cuentas-sin-conexión) y recuperar los pendientes [tras volver a entrar](#recuperar-el-diario-al-volver-a-la-aplicación) o [al cambiar de semana](#pendientes-al-cambiar-de-semana). Se integraron las tres [decisiones visuales y el formato de 12 horas](#fichas-saldos-y-horarios). La [verificación de 6f824ac](https://github.com/rseguranot/HomeGym/actions/runs/53082440018) completó los cinco controles, incluida la actualización de la aplicación en Android 16. El [simulador público](https://d21tf1ky39nnuh.cloudfront.net/simulador/) y la [demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/) usan datos ficticios locales.

1. **Teléfonos.** Repetir la actualización de Android a 0.15.0 y la reapertura sin red desde Inicio en iPhone. Registrar el resultado siguiendo las [comprobaciones en dispositivos](alcance-funcional.md#comprobaciones-en-los-dispositivos).
2. **Piloto privado.** En `us-east-1` solo se encontró la pila activa `HomeGym-Simulador` entre las de HomeGym. Antes del ensayo con cuentas de Google, preparar el [origen independiente y el retorno OAuth](infra-e2.md#antes-de-activar-el-entorno). La IA de pago permanece desactivada hasta confirmar límites y conciliación.
3. **Diario.** En Chromium y WebKit se probó el [cierre de una pestaña antes de recibir la confirmación](#cierre-de-una-pestaña-durante-el-envío), también sin Web Locks. En dos teléfonos, repetir el registro distinto del mismo turno y la [recuperación después de vencer la sesión](alimentacion-e4.md#recuperar-un-pendiente-tras-vencer-la-sesión).
4. **Interfaz familiar.** Se [cotejaron las fichas, los saldos y el silencio en dos sesiones](#comprobaciones-con-dos-sesiones). Queda repetir en teléfonos el cambio de horario nocturno y comprobar la entrega de avisos al terminar el silencio.
5. **Siguiente prueba de laboratorio.** Se verificaron la [recuperación de las horas de silencio](#recuperar-el-silencio-tras-perder-la-confirmación) y los [límites de dos familias](#recuperar-los-límites-de-dos-familias). En [Actividad familiar](../tests/accounts-mobile/family-week.spec.ts), dejar una lectura pendiente mientras un adulto sale del grupo desde otro equipo. Comprobar que su ficha desaparece al actualizar y que una respuesta anterior que llegue tarde no la vuelva a mostrar. Usar perfiles ficticios.

Consultar la [aceptación de las doce entregas](#aceptación-de-las-doce-entregas) y el [registro de la versión familiar](#versión-familiar--codexversion-familiar). Las ramas y versiones anteriores se conservan como antecedentes.

## Estado y responsables

El 17 de diciembre se integró `codex/calendario-menu-rd`. Ver el [registro del menú y los descansos](menu-rd-y-descansos.md) y la [verificación de esa integración](https://github.com/rseguranot/HomeGym/actions/runs/50041289868).

**Segundo avance en `codex/progreso-coach-rd`** · 02 reconoce consultas locales y 00 conecta las respuestas al plan, diario y actividad. El [recorrido](simulador.md#progreso-y-coach-local) reutiliza el diálogo aprobado. Para continuar quedan recordatorios, gráficas y reconocimientos familiares. Las decisiones visuales nuevas requieren tres imágenes y selección antes de programarse.

**Continuidad en `codex/progreso-coach-rd`** · El primer avance conecta Progreso con las sesiones locales y las comidas confirmadas. 06 mantiene el cálculo semanal, 03 el recorrido del simulador y 00 la integración, publicación y prueba remota. Los descansos modifican el denominador sin borrar el historial. Cada turno de comida cuenta una vez. Hasta que se confirman las porciones solo se transmite al resumen el número de turnos registrados. No se comparan calorías ni se clasifica a la familia. Ver [publicación del simulador](simulador.md#cloudfront).

| Entrega y chat | Alcance disponible | Próxima comprobación |
| --- | --- | --- |
| E1 · 00–03 | Web y APK de depuración con datos ficticios. Ver [compilación](compilacion-pruebas.md). | Instalación física y actualización con la misma firma. |
| E2 · 00 | Integración de cuenta, laboratorio, API, adaptador de DynamoDB y automatización. | [Prueba de cuentas](cuentas.md) y acceso federado en entorno aislado. |
| E2 · 01 | Panel de familia y perfil en `src/ui/accounts`. | Probar invitación con dos dispositivos. |
| E2 · 02 | Reglas en `server/accounts` y pruebas en `tests/accounts`. Último cupo comprobado con [DynamoDB Local](cuentas.md). | Repetir la contención con el rol de la aplicación en un entorno aislado de AWS. |
| E2 · 03 | [Infraestructura](infra-e2.md) en `infra/`. | Configurar Google y validar el retorno web y móvil. |
| E3 · 00–04 | [Reproductor A](entrenamiento-e3.md) conectado a la semana, guardado local, audio, valoración y sincronización de cierres en cuentas. La línea de tiempo permite revisar el segundo cierre guardado en el dispositivo y el cierre aceptado en la cuenta. | Validar teléfonos físicos y demostraciones en movimiento. Repetir la revisión durante el piloto privado con dos dispositivos de ensayo. |
| E1 y E3 · 00, 01, 02 y 04 | Cuestionario ampliado, descansos por intervalo, rutinas según prioridades y [siete movimientos de piso](ejercicios-proximos.md). | Validar apoyos domésticos, demostraciones y controles físicos. |
| E4 · 00, 01, 03 y 05 | [Integración del menú](alimentacion-e4.md) y [37 opciones dominicanas](menu-rd-y-descansos.md). Opción A con medios privados. | Comprobar cantidades personalizadas y accesibilidad en dispositivos físicos. |
| E4 · 00, 02, 03, 05 y 06 | [Cocina del hogar](alimentacion-e4.md) con autorizaciones por cuenta, semana, quincena o mes, ausencias y lista agregada en el laboratorio. | Panel conectado al laboratorio. Validar entre teléfonos físicos. |
| E4 · 02 | Diario local con revisión, edición y borrado por perfil. | Validar la consulta por foto y voz en E5. |
| E4 · 03 | Pruebas de adaptadores en Chromium y WebKit con recarga sin conexión. | Pruebas móviles del registro y las correcciones en `meal-ui.spec.ts`. Confirmar avisos reales en E5. |
| E4 · 06 | Despensa por hogar y perfil con protección frente a cambios concurrentes. | Revisar las compras en pantalla tras cambiar de período y de hogar. |
| Simulador · 00 y 01 | [Vista móvil interactiva](simulador.md) en navegador, rotación, escala, semana de ejemplo y pruebas de teclado, recarga y dimensiones. | Verificar en Android y iPhone físicos las funciones dependientes del sistema. |
| E5 · 00, 02 y 03 | [Coach simulado](../src/coach/README.md) en el laboratorio con cuenta activa, gasto limitado, memoria privada y solicitudes validadas. | Probar persistencia y control de gasto fuera del laboratorio antes de usar un proveedor real. |
| E5 · 02 y 03 | [Presupuestos y memoria](../src/coach/README.md) en `src/coach`. Lógica de programación de avisos en `src/reminders`. | Persistencia, envío real de avisos y pruebas controladas de fotos y voz con límites efectivos. |
| E6 · 06 | Cálculos y vistas de datos de progreso en `src/progress`. | Integrar gráficas, privacidad y reconocimientos con datos de sesiones reales de prueba. |
| E7 · 00 | [Semana integrada](alcance-funcional.md#ensayo-familiar-de-una-semana-y-la-siguiente) con cuatro perfiles ficticios en Chromium y WebKit, cierre sin red, compras, diario, resumen dominical narrado y relevo de la semana. | Semana completa con cuentas de prueba en Android y iPhone físicos. |

La interfaz de E4 enlaza el menú con el diario y las compras. Continuar con los avisos de E5 y el progreso de E6. Conservar E3 como referencia. El integrador conserva la configuración, dependencias y publicación. Cada responsable mantiene las pruebas de su módulo en la carpeta homónima de `tests/`.

### Pruebas entre entregas

Ejecutar `npm.cmd test -- tests/integration`. La semana se genera con el reloj del servidor y la zona del dispositivo. Una prueba simula el domingo por la noche en América del Sur cuando ya es lunes en UTC. Otra verifica el cierre del domingo tras un entrenamiento adicional. Se conserva el desayuno modificado al pasar a [Alimentación](../src/food/README.md), se revisan las porciones que falten y se respeta el nuevo horario al calcular recordatorios. El resumen personal en `src/integration/weekly.ts` usa la revisión más reciente de cada sesión y las repeticiones corregidas. El registro de actividad familiar omite comentarios y repeticiones. La zona horaria debe acompañar cada generación de plan. Para clientes anteriores sin ese dato se usa UTC.

### Responsabilidades iniciales de E1

| Chat | Responsabilidad y archivos | Dependencia | Resultado y prueba de salida |
| --- | --- | --- | --- |
| 00 | Integración, contratos, `src/main.tsx`, `src/ui/Week.tsx`, estilos y CI | 01–03 | Recorrido conectado desde la invitación hasta Inicio. Revisar los cambios de hora y desayuno tras recargar. |
| 01 | `src/ui/questionnaire/`, `tests/e2e/{journey,mobile}.spec.ts` | Contratos de 00 | Cuestionario, foco, validaciones y pruebas móviles de temas, calendario y navegación. |
| 02 | `src/domain/`, `src/data/`, verificador Android y pruebas de actualización | Contratos de 00 | Perfiles aislados, restricciones, aceptación idempotente, recuperación local y pruebas sin red. |
| 03 | `android/`, `scripts/apk-local.ps1`, `scripts/ApkLocal.java` | Compilación y medios de 00 | Gradle en GitHub Actions y APK de depuración con recursos privados y verificación local de firma. |

## Primera entrega para mostrar en el teléfono

**Objetivo.** Una persona puede pasar de una invitación simulada a una semana personalizada, corregir dos detalles y ver su día en Inicio. Usar perfiles ficticios, contenido de ejemplo y almacenamiento local de prueba. Identificar la demostración como tal. No solicitar credenciales ni datos personales reales.

1. Preparar una aplicación web adaptable para Android y iPhone. Separar el acceso, la generación de planes y el almacenamiento de la interfaz para sustituir las simulaciones por servicios reales. Aplicar la navegación de cinco secciones, el calendario superior y el acceso flotante al coach. Usar las [maquetas](pantallas.md) como referencia visual.
2. Simular una invitación válida y otra con correo distinto. Comprobar la edad mínima y presentar a Leo o Sofía. La invitación incorrecta no se consume. Una persona menor de 15 años no avanza.
3. Construir el cuestionario reanudable por pantalla. Empezar con meta, experiencia, días, horario, minutos, lugar, equipo, limitaciones, alimentación y motivación. Omitir las máquinas si se elige «Sin equipo». Proponer medidas opcionales y pedir solo los datos necesarios para las estimaciones solicitadas. No preguntar por dinero.
4. Preparar una semana de ejemplo a partir de las respuestas, con descansos y cinco comidas por día. Mostrar el motivo de la selección. Ofrecer «Aceptar mi plan», «Hacer ajustes» y «Hablar con mi coach», con diálogo de ejemplo identificado como simulación.
5. Guardar el borrador separado del plan activo. Al aceptar, abrir Inicio en el día correspondiente. Navegar por semana, fecha y mes sin regenerar el plan.

**Prueba de salida.** Interrumpir el cuestionario y volver. Elegir tres días en casa sin equipo, cambiar una sesión y un desayuno por vías distintas. Comprobar que los demás días se conservan, que antes de aceptar no hay plan activo y que aceptar dos veces o recargar deja una sola semana guardada. Repetir con otro perfil ficticio y comprobar que sus respuestas y su plan permanecen separados.

## Orden de construcción de la primera versión familiar

| Entrega | Resultado verificable |
| --- | --- |
| 1. Primer ingreso e Inicio | Completar la demostración anterior sin depender de servicios de pago. |
| 2. Cuentas y acceso real | Google e invitaciones verificadas, permisos por rol, hogares y cinco cupos incluido el administrador. Probar dos invitaciones simultáneas al último cupo, salida, regreso, cambio de teléfono y aislamiento de perfiles. Incluir exportación, recuperación y borrado. |
| 3. Entrenamiento | Completar una serie con personaje realista y músculos resaltados, conteo sincronizado, música propia y controles táctiles y de voz. Validar una demostración en ambos sistemas antes de ampliar la biblioteca. Probar pausa, cierre, reanudación sin internet, corrección de repeticiones y sincronización sin duplicados. |
| 4. Alimentación y compras | Conservar cinco comidas al día en menús semanales, quincenales de 14 días o de mes calendario. Probar exclusiones, porciones, cocina por hogar y compras. Revisar siempre antes de registrar. Separar consultas, planes y consumo real. |
| 5. Coach y planificación | Integrar texto, fotos y voz detrás de los controles de costos. Aplicar reglas de la aplicación a las respuestas, comprobar restricciones y probar español latino. Completar la guía por voz del ingreso, memoria, ajustes del día, avisos y cierre del domingo. |
| 6. Progreso y Familia | Validar gráficas, línea de tiempo, fotos privadas, tablón, reacciones, medallas y preferencias. Comprobar qué puede ver cada rol y que el peso adolescente nunca salga en vistas familiares. |
| 7. Prueba familiar e instalación | Recorrer una semana completa y el inicio de la siguiente en Android y iPhone, con dos hogares y una familia independiente. Verificar instalación por enlace, permisos, cámara, audio, avisos, desconexiones y recuperación. [Procedimiento de aceptación](alcance-funcional.md#ensayo-familiar-de-una-semana-y-la-siguiente). |

Las entregas son acumulativas. Los controles de acceso deben estar activos antes de usar datos reales. Los límites de gasto deben estar activos antes de habilitar llamadas de IA en la aplicación.

## Aceptación de las doce entregas

Registro del 18 de diciembre de 2026. La demo pública usa perfiles ficticios. El laboratorio y las pruebas de infraestructura acreditan resultados en entornos aislados. La aceptación familiar requiere una semana real de uso y el inicio de la siguiente en teléfonos Android e iPhone.

| Entrega | Evidencia disponible | Pendiente para aceptar |
| --- | --- | --- |
| 1. Perfil completo, preferencias y análisis personalizado | Cuestionario reanudable, respuestas opcionales y elección de unidades por perfil. Chromium y WebKit verificaron que el primer plan explica las respuestas y que editar la duración y el estilo del coach cambia la propuesta. Cerrar conserva el plan vigente. Activar y recargar conserva las preferencias nuevas. [Cuestionario](#cuestionario-por-pasos-y-tarjetas-b) · [Prueba de revisión y activación](../tests/simulator/avance.spec.ts) | Repetir la edición y comprobar la explicación de las preferencias en ambos teléfonos físicos. |
| 2. Progreso físico, medidas, gráficas y evolución | Bitácora y línea de tiempo con aislamiento por perfil. Las seis series y el historial completo se verificaron en la demo pública con datos de dos años. Comparación privada de fotos probada con entradas sintéticas. [Gráficas](../tests/simulator/bitacora.spec.ts) · [Fotos](piloto-fotos.md) | Probar cámara, permisos y persistencia de fotos en el piloto. Falta completar la verificación de las proyecciones orientativas a tres y seis meses para adultos. |
| 3. Biblioteca ampliada y rutinas adaptativas | Biblioteca de consulta sin registrar sesiones, ajuste puntual por zona, propuesta de más descanso y alternativa a la media sentadilla con silla estable declarada. Chromium y WebKit comprobaron en CloudFront las tres rutinas con bandas, sin piso ni saltos, después de activar la semana y recargar. [Biblioteca](simulador.md#perfil-biblioteca-y-semana-siguiente) · [Silla estable](entrenamiento-e3.md#ciclo-de-vida) · [Prueba de equipo y restricciones](../tests/simulator/training-preferences.spec.ts) | Verificar restricciones, equipo doméstico y cobertura de la biblioteca en los dos sistemas físicos antes de ampliar demostraciones. |
| 4. Alimentación dominicana y porciones personalizadas | Menús de siete días, 14 días y mes, confirmación de porciones, exclusiones y compras por hogar. Los cambios compatibles de un turno futuro se conservan en la propuesta y al activar la semana. Se comprobaron las cantidades ficticias, una receta de un plan anterior y las fotos de las 37 recetas vigentes. [Recorridos](alcance-funcional.md#ensayo-familiar-de-una-semana-y-la-siguiente) · [Revisión del catálogo](alimentacion-e4.md#revisión-visual-del-catálogo-vigente) | Las láminas de piña y sandía tienen versiones separadas para las recetas vigentes y antiguas. Comprobar el registro por foto y voz del titular en el piloto con confirmación antes de guardar. |
| 5. Demostraciones animadas, música y voz sincronizada | Media sentadilla por fases en la demo. Música sin red y atenuación al contar verificadas en Chromium y WebKit. [Entrenamiento](entrenamiento-e3.md#pruebas) | Escuchar y probar el movimiento, el ritmo, los comandos y el micrófono en Android e iPhone físicos. |
| 6. Planificación automática, calendario y cierre semanal | Reprogramación, tres cierres sin duplicados y cambio de semana en E7. Un cierre sincronizado tarde aparece en el historial abierto al volver a la pestaña, en la fecha de la semana archivada. [Prueba familiar y de continuidad](alcance-funcional.md#ensayo-familiar-de-una-semana-y-la-siguiente) | Repetir con fechas reales, sincronización del piloto y revisión del cierre narrado en los teléfonos. |
| 7. Cuentas Google y sincronización privada | Invitación, regreso, borrador y archivos privados comprobados con OAuth simulado. Baja y revocación probadas en DynamoDB Local. Comprobación previa de Cognito, orígenes y accesos sin sesión probada con respuestas sintéticas. [Cuentas](cuentas.md) · [Comprobación previa](infra-e2.md#comprobar-el-entorno-desplegado-antes-de-iniciar-sesión) | Configurar el piloto aislado con Google y Cognito reales. Probar recuperación, exportación, revocación y baja en ese entorno antes de admitir cuentas familiares. |
| 8. Familias reales, compras compartidas y medallas | Dos hogares y una familia independiente en el laboratorio. Cupo simultáneo, compra con doble permiso, retiro de acceso y reacciones verificados. Las ediciones del menú y la despensa se invalidan al cambiar de hogar. El servidor calcula las métricas de adultos con registros elegibles. [Prueba familiar](alcance-funcional.md#ensayo-familiar-de-una-semana-y-la-siguiente) | Validar la ficha A y las medallas en uso real. La creación manual de retos colectivos sigue como posibilidad por definir. [Métricas del tablón](#métricas-de-adultos-en-el-tablón) |
| 9. Inteligencia artificial, fotografías y conversación | Coach y memoria con ejemplos locales. Nova conserva la tarifa original y deduplica un consumo observado por dos vías en pruebas ficticias. [Controles del proveedor](../server/providers/README.md#conciliación-tras-perder-la-respuesta) | Confirmar límites, costos y fuente autenticada de evidencia. Validar entradas fotográficas y conversación de voz en el piloto antes de conectar el proveedor. La IA de pago sigue apagada. |
| 10. Notificaciones y control de gastos | Permiso, retirada al relanzar y entrega genérica en Android 16. El emulador entregó un aviso sintético con reloj normal y HomeGym en segundo plano. Al adelantar el reloj en otro ensayo, llegó la alarma de control y se suprimió la que entró en horas de silencio. Límites probados con familias ficticias. [Android](android-operacion.md#programar-y-retirar-avisos-en-android-16) · [Presupuesto](../src/coach/README.md#probar-el-presupuesto-del-propietario) | Comprobar los saldos por familia en el piloto antes de habilitar gasto. Repetir la entrega y la supresión en un teléfono con pantalla bloqueada y reloj normal. |
| 11. APK firmada, actualizaciones e instalación en iPhone | El instalador de Android 14 y 16 actualiza las APK efímeras de 0.14.0 a 0.15.0 y conserva el plan. Android 16 también recupera una sesión sin red. En la demo instalable de CloudFront, Chromium y WebKit completaron el cuestionario desde la entrada instalable y recuperaron la sesión pausada sin red. [Android](android-operacion.md#compatibilidad-en-android-14-y-android-7) · [Recorrido instalable](simulador.md#retomar-una-serie-desde-el-icono-en-iphone) | La imagen de Android 7 reporta `no_install_unknown_sources`. Repetir el instalador de ese sistema en un entorno que permita el flujo desde Ajustes. Verificar el canal de distribución en un Android físico y reabrir la demo sin red desde el icono de Inicio en un iPhone. |
| 12. Prueba integral y corrección de incidencias | E7 recorre una semana con reloj simulado en Chromium y WebKit. CI verifica la actualización y la recuperación Android con datos ficticios. [Web, cuentas y Android en CI](https://github.com/rseguranot/HomeGym/actions/runs/50287786180) | Completar la semana de aceptación con dos hogares y una familia independiente en los dos sistemas físicos, cotejar el historial y corregir las incidencias críticas antes de distribuir. |

Para retomar desde otro equipo, usar `codex/version-familiar`, los [pasos de compilación](compilacion-pruebas.md) y el [procedimiento de aceptación en dispositivos](alcance-funcional.md#comprobaciones-en-los-dispositivos). El [simulador público](https://d21tf1ky39nnuh.cloudfront.net/simulador/) y la [demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/) siguen siendo las entradas de demostración. Los diseños se recuperan mediante el [inventario de medios privados](medios-e1.sha256). El piloto y la confirmación de los límites de IA conservan sus propias condiciones de apertura.

### Métricas de adultos en el tablón

La decisión vigente limita al grupo familiar el peso inicial, el actual y las variaciones semanal y acumulada en libras de cada integrante adulto. El historial completo, las medidas y las consultas al coach siguen siendo privados. En los perfiles adolescentes el peso es privado. [Decisiones del tablón familiar](../README.md#tablón-familiar).

El servidor registra el primer día en que recibe una declaración válida de edad adulta, usando la fecha de Santo Domingo. Las cuentas anteriores adquieren esa referencia cuando vuelven a confirmar datos válidos al aceptar una invitación, guardar el cuestionario o registrar una entrada. La proyección usa los pesos de registros marcados como adultos desde esa fecha. El servidor usa las fechas para calcular las variaciones y las conserva en la bitácora privada. Al tablón le entrega las cuatro cifras acordadas en libras, con la dirección del cambio o «Sin registro» según corresponda. El laboratorio comprobó la conversión de kg a lb, las fechas disponibles solo en la bitácora, el aislamiento entre familias, la privacidad adolescente y la retirada al salir. DynamoDB Local verificó que la respuesta se recalcula si la salida se confirma durante la lectura. [Pruebas del tablón](../tests/accounts/board.test.ts) · [Ensayo de concurrencia](cuentas.md#verificación-con-dynamodb-local).

Se integró la ficha A. Queda validarla en el piloto. [Comparativa privada A, B y C](pantallas.md#métricas-en-actividad-familiar).

La comprobación con DynamoDB Local exige que el tablón entregue las cifras y omita las fechas de medición antes de simular la salida de un integrante. Tras la salida concurrente, la lectura se recalcula y retira su fila. La exportación del titular conserva ambas fechas. CI aprobó este ensayo y las 24 pruebas de cuentas en Chromium y WebKit. [Ensayo de concurrencia](../scripts/test-local-db.ts) · [Verificación de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/50691005666/job/156418023825).

## Revisión del modelo para las proyecciones de peso

El Body Weight Planner del NIDDK se dirige a personas adultas y excluye el embarazo y la lactancia. Parte del peso, sexo, edad, estatura y actividad física, y simula un escenario de cambios en ingesta y actividad. Los intervalos del modelo dependen de los supuestos iniciales. La estimación de un escenario y la evolución observada en la bitácora responden a preguntas distintas. [Planificador del NIDDK](https://www.niddk.nih.gov/bwp) · [Modelo de Hall y colaboradores](https://pubmed.ncbi.nlm.nih.gov/21872751/).

HomeGym dispone de registros voluntarios, un horario de entrenamiento y preferencias del perfil. El horario mide actividad prevista, y las comidas anotadas pueden cubrir solo parte del día. Estos datos no permiten reconstruir la actividad habitual, la ingesta completa ni los cambios futuros que necesita ese escenario. El coach local y el laboratorio explican que todavía no hay una proyección y permiten volver a consultar la bitácora. En perfiles adolescentes, la respuesta remite a actividad y constancia.

La compilación `85edcad` se verificó en Chromium y WebKit contra CloudFront. Preguntar primero por el peso a seis meses y después por el peso registrado devuelve dos respuestas distintas. El primer mensaje señala la ausencia de una proyección. El segundo recupera el peso ficticio de la bitácora. [Prueba del coach en el simulador](../tests/simulator/coach-metrics.spec.ts) · [Versión publicada](https://github.com/rseguranot/HomeGym/commit/85edcada8713d219c0e01881e536a8f83e14b7f7).

Para avanzar con la estimación prevista a tres y seis meses, queda elegir y revisar un método con su población, entradas y límites, comprobar que los rangos correspondan a escenarios de prueba y definir cómo solicitar solo los datos necesarios. Los casos de aceptación deben incluir datos insuficientes, cambios de actividad e ingesta, exclusión de perfiles fuera del alcance y acceso únicamente del titular. La comparación semanal conservará las fechas y valores observados y distinguirá el escenario estimado cuando esté disponible. [Investigación del NIDDK](https://www.niddk.nih.gov/research-funding/at-niddk/labs-branches/laboratory-biological-modeling/integrative-physiology-section/research/body-weight-planner).

## Decisiones revisadas que ya no requieren otra consulta

| Tema | Acuerdo que se conserva |
| --- | --- |
| Recuperación | Misma cuenta de Google al cambiar de equipo. Para otra cuenta, verificar identidad y obtener autorización del propietario. Salir conserva el historial y exige nueva invitación. Borrar la cuenta lo elimina. |
| Autonomía | Ajustar hoy por tiempo o equipo sin alterar la semana. Confirmar el primer plan, la reprogramación, el cambio de ejercicio, el cierre de sesión y el consumo de comidas. Ante molestias, pausar y esperar. |
| Voz y conexión | El coach marca el ritmo sin cámara. La sesión descargada sigue sin conexión. El diálogo en vivo espera a que vuelva internet. |
| Presupuesto | Límites general y por familia, aviso al 80 %, pausa de conversación al 100 % para el ámbito afectado. Planes guardados disponibles. |
| Familia | El peso de adultos se muestra dentro del grupo. Los adolescentes tienen actividad visible y peso privado. La clasificación mensual usa el porcentaje de sesiones cumplidas. |
| Postergado | Creación manual de rutinas, retos colectivos automáticos y registro de sueño, hidratación y energía. |

## Criterios sugeridos para avanzar sin otra ronda de preguntas

Estas son recomendaciones de implementación, reversibles y pendientes de validación en su entrega. No se atribuyen al usuario.

| Área | Propuesta inicial |
| --- | --- |
| Gasto | Al agotar un límite, pausar también el análisis de fotos y la generación de planes con IA. Mantener el registro manual y ofrecer reutilizar un plan compatible. Distinguir este caso de una caída de internet. |
| Coach | Mostrar una vista previa de los cambios permanentes y permitir deshacer el último ajuste del plan. Mantener los cambios puntuales solo durante el día solicitado. |
| Rutina y viajes | Ofrecer variantes silenciosas sin saltos cuando se pidan. Al cambiar de zona horaria, conservar el horario habitual y ofrecer adaptar los avisos. |
| Compras | Recalcular solo lo que falta, respetar lo comprado y mostrar sobrantes al cambiar de plato. |
| Avisos | Ofrecer horas de silencio y ocultar datos personales en la pantalla bloqueada. Mostrar el detalle al abrir la aplicación. |
| Medallas | Medir actividad por sesiones, constancia por días previstos cumplidos, superación por mejora personal y objetivos por metas de actividad alcanzadas. Compartir los empates y excluir del cálculo porcentual los períodos sin sesiones previstas. |

## Validaciones antes de abrir el acceso familiar

- **Datos y permisos.** Definir el método de verificación para recuperar una cuenta, confirmación del borrado, formato de exportación y conservación de recuerdos. Validar la privacidad del tablón, el tratamiento de fotos y el acompañamiento de adolescentes antes de habilitar los perfiles correspondientes.
- **Calidad.** Revisar el catálogo de ejercicios y recetas. Repetir los casos de la [prueba del coach](prueba-coach.md), incluida una dieta vegetariana, y bloquear recomendaciones incompatibles aunque el modelo las proponga. Validar las estimaciones para adultos antes de mostrarlas.
- **Operación.** Elegir arquitectura y región, verificar la identidad del perfil personal antes de modificar AWS y fijar montos concretos. Medir costos de voz y fotos. Verificar avisos y límites con solicitudes simultáneas. Mantener recursos visuales y musicales en S3 privado y datos personales fuera del repositorio.

**Punto de reanudación.** El primer bloque E5 parte de la demo 0.4.0 y está en [87117c3](https://github.com/rseguranot/HomeGym/commit/87117c3d06e6dc4e73936bc5e7d438920f25ee2b). Consultar la [verificación](https://github.com/rseguranot/HomeGym/actions/runs/50034698726) y abrir el [simulador](simulador.md). Siguiente bloque de E5, integrar los recordatorios y el resumen semanal con datos ficticios. Antes de usar IA real, verificar membresía, privacidad, presupuesto, horarios, persistencia y conciliación. La prueba de actualización 0.3.0 → 0.4.0 en un Android físico sigue pendiente. Conservar separadas la demo de instalación, el laboratorio de cuentas y las credenciales reales.

## Avisos y resumen semanal · codex/avisos-resumen

Primera entrega. 02 mantiene preferencias y marcas locales por perfil, 03 verifica la persistencia en el simulador y 00 integra los avisos con el calendario y las comidas confirmadas. La demo usa el reloj del dispositivo, sin solicitar permisos de notificaciones. Quedan pendientes las notificaciones en segundo plano y la sincronización entre dispositivos.

Segunda entrega. 04 mantiene la lectura local en español y 00 integra el control en Progreso. Se prioriza una voz latinoamericana instalada. Se conserva la lectura en pantalla si el dispositivo no ofrece síntesis local. Por decisión posterior, el simulador se abre sin contraseña por CloudFront. Solo se exponen la demo y sus recursos estáticos. El origen S3 permanece privado.

## Familia de ejemplo · codex/familia-demo

Entrega 1. El chat 06 calcula los resultados de la semana con localWeek y calculateMedals. El chat 03 cubre la navegación y la recarga. El integrador muestra el resultado en Familia y verifica CloudFront sin credenciales. El laboratorio de cuentas conserva su pantalla separada.

Entrega 2. El chat 02 guarda un ánimo por perfil, semana y destinatario en el navegador. El integrador conecta los controles y comprueba reemplazo, persistencia y eliminación. Para continuar con cuentas reales quedan el envío autorizado entre integrantes de un grupo, la sincronización y el historial de medallas definitivas.

## Versión familiar · codex/version-familiar

00 coordina publicaciones del simulador abierto con ejemplos. 01 mantiene preferencias, 02 la continuidad semanal, 03 empaquetado Android, 04 la biblioteca, 05 exclusiones y 06 bitácora corporal. 07 prepara almacenamiento privado, 08 integra el proveedor detrás de controles desactivados y 09 comprueba aislamiento. El piloto real permanece separado hasta validar Google, permisos, presupuesto, notificaciones y dispositivos. Las decisiones visuales nuevas se presentan con tres alternativas antes de implementarlas.

Demo 0.5.0. Progreso incorpora bitácora privada con tendencias para adultos. Se incluyen preferencias de menú, lectura local del cuestionario y de las guías. Falta validar voz física. Los recursos del piloto permanecen separados del simulador.

La APK local de pruebas 0.5.0 usa la [base de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50052726564), firmada de nuevo con la identidad de depuración de Windows. Actualización física pendiente. El adaptador de texto y foto de Nova y el almacenamiento de fotos del piloto siguen deshabilitados. La comparativa de gráficas con la opción A aprobada se conserva en el bucket visual privado, clave `diseno/pantallas/progreso-abc-v1.png`, SHA-256 `41392B81E4AE94B8BE80FA57B155A4DE2F8096647F9C2288F8482A2E2FF8D9FE`.

Progreso usa la línea de tendencia aprobada para adultos. Cada gráfica muestra una medida, solo con registros de adulto, para la semana actual desde el lunes, el mes o el año. La distancia horizontal respeta las fechas y el historial conserva los valores originales. La vista previa de la próxima semana consulta las exclusiones del perfil. Las meriendas rotan entre las frutas compatibles con quienes las comparten.

El simulador público incorpora la gráfica desde d4bfac2. Verificación en Chromium y WebKit con datos ficticios. La APK 0.5.0 es anterior a la gráfica.

En el laboratorio de cuentas, el tablón valida la membresía al recibir una reacción y registra sesiones sin compartir medidas. El titular puede ajustar topes simulados del grupo y generales. El servidor incluye el índice privado de fotos y deja pendientes los borrados en la misma transacción que elimina la cuenta. Faltan el transporte privado, la normalización, los reintentos programados y las pruebas en el piloto. La IA de pago sigue apagada.

### Seguimiento de la versión 0.6.0

La APK de depuración 0.6.0 (código 6) usa la [base 5f00264 de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50054845267). Incluye gráfico de peso y medidas, lectura del coach local, aviso dominical y preferencias de la próxima semana. El empaquetado local verificó los 87 archivos web y las firmas v2 y v3. Conserva el paquete y certificado de la versión local 0.5.0. La prueba de instalación sobre 0.5.0 con datos ficticios permanece pendiente. El artefacto de CI es una base de compilación y tiene otra firma. Ninguna de estas APK es de distribución.

Avance web posterior al corte de la APK. En Progreso → Peso y medidas → Línea de tiempo se combinan los planes aceptados, los cierres de sesiones y los registros de adulto. Se reutilizan la lista desplegable y el formato del historial. Cada sesión se ubica por fecha de cierre local, incluido el cierre anticipado. Los planes se ubican en el lunes de cada semana. Comprobar cambio de año, corrección y eliminación sin duplicar ni mezclar perfiles.

El tablón de laboratorio admite hasta 30 segundos de adelanto del reloj local y usa como máximo la fecha del servidor para publicar el cierre. Se mantienen fuera los cierres con adelantos mayores. La prueba móvil usa el lunes del plan aceptado por el servidor, verifica el recibo y el tablón antes de enviar una reacción, y comprueba que una cuenta de otra familia no pueda reaccionar. El transporte de fotos sigue desactivado con cliente inyectado de prueba. Ver docs/piloto-fotos.md.

### Android 0.7.0 · código 7

Incluye la línea de tiempo y [recordatorios locales opcionales](../src/reminders/README.md#android-desde-070) al salir de la aplicación. Usar la base de Gradle de esta versión para empaquetar. La base anterior carece del complemento nativo. Pendientes la entrega física de los avisos y las pruebas de actualización. Web e iPhone conservan los avisos internos mientras HomeGym está visible. La IA y el piloto siguen separados.

Avance posterior al corte Android a11d919. En Mis recordatorios, solo los adultos pueden solicitar por separado peso semanal y medidas mensuales. Ambos están desactivados inicialmente. Horarios de prueba en la semana activa según hora local, domingo a las 09:00 y primer domingo del mes a las 09:15. Se omite el aviso si el registro de adulto correspondiente ya existe. El control de fotos mensuales queda pendiente del flujo privado. En la web los avisos solo aparecen con la aplicación visible.

Base Android [a11d919 en Actions](https://github.com/rseguranot/HomeGym/actions/runs/50056675821). El paquete local de depuración 0.7.0 tiene el certificado de 0.6.0. Se verificaron las firmas v2 y v3, el registro del complemento nativo y 88 archivos web. El aviso de seguimiento corporal se agregó después de este corte y requiere una compilación posterior.

### Coach local y duración de hoy

En la demo, un adulto puede consultar «¿Cómo va mi peso?» o «¿Cómo ha cambiado mi cintura?». La respuesta usa los registros disponibles en ese dispositivo, expresa las unidades y evita atribuir causas o predecir metas. Probar con datos ficticios en Progreso, corregirlos y borrarlos antes de repetir la consulta. Los perfiles adolescentes conservan su resumen de actividad sin esta consulta de medidas.

En Entrenamiento se ofrece una versión corta únicamente antes de iniciar la sesión de hoy. Criterio provisional de prueba para sesiones de al menos diez minutos, dos respuestas explícitas de falta de tiempo entre los últimos tres cierres de los últimos 21 días. Se propone la mitad de los minutos redondeada hacia abajo, hasta 15 minutos. El cambio se puede deshacer y conserva el horario semanal. Estas funciones locales no llaman a Bedrock.
Si se consultan varias medidas por nombre, el coach responde solo por esas medidas, en orden de mención. Indica cuál falta sin sustituirla por otra ni mostrar el peso si no se solicitó.

### Adaptación de la próxima semana en la demo

En Progreso, «Preparar próxima semana» revisa las valoraciones de las sesiones previstas y cerradas, incluso las parciales. La propuesta se puede escuchar con la voz local en español, si está disponible. No se usan los comentarios personales en la explicación. Se conserva el plan habitual al cerrar sin activar.

Regla provisional de ejecución. Dos sesiones distintas con «Muy difícil» o falta de tiempo permiten probar un nivel menos de duración, con mínimo de diez minutos. Marcar las dos causas en una sesión cuenta una vez. La aplicación no deduce dificultad de una ausencia ni aumenta la carga automáticamente. La vista previa muestra día, hora y minutos. Solo al activar se guarda el ajuste de esa semana. La siguiente propuesta usa la duración habitual del cuestionario.

Verificación con Ana en el simulador. Dos cierres por falta de tiempo ofrecen 15 minutos en lugar de 20. Deshacer, volver a aplicar y activar. Al recargar se conservan los 15 minutos y la propuesta posterior vuelve a 20. Una semana entera de viaje conserva las 35 comidas y evita ofrecer sesiones. El piloto autenticado sigue separado.

### Recuperación de una sesión perdida

En Inicio y Entrenamiento se consulta el día elegido. Al mirar hoy, la demo busca también la sesión pendiente más reciente de días anteriores de esta semana. La propuesta usa la hora de esa rutina en el primer día libre que aún la admite dentro de la misma semana. Respeta los descansos, los otros entrenamientos y la separación entre sesiones de piso dentro de la semana. Si no hay hueco, se conserva la agenda.

«Omitir» o cerrar deja la sesión donde estaba y permite volver a consultarla. «Confirmar cambio» mueve la misma rutina una sola vez y selecciona el destino. Se mantiene el identificador aunque contenga la fecha original. El calendario, las comidas y los avisos se consultan por fecha del día del plan. Se incrementa la revisión del estado y se conserva la del plan aceptado para mantener los registros de comida. No se cambia el cuestionario.

Se revisa la actividad local al ofrecer y confirmar, incluso inicios con cero segundos. La demo usa el bloqueo compartido del reproductor donde existe Web Locks. Una pestaña anterior comprueba la fecha antes de iniciar. Sin Web Locks las bases locales de agenda y sesiones no tienen una transacción común. El piloto requiere además verificar la actividad remota y resolver la concurrencia entre dispositivos antes de habilitar el cambio.

### Cambio de semana en cuentas e historial de entrenamientos

En el laboratorio de cuentas, Progreso permite revisar los siete días, las 35 comidas y los cambios del cuestionario antes de activar el siguiente lunes. Se conserva la edad de la cuenta. La reducción de duración de una semana deja intactos los minutos habituales. La propuesta del laboratorio combina las valoraciones del dispositivo y las sincronizadas de la cuenta. El cambio se confirma en una transacción que guarda la semana anterior y termina los acuerdos de cocina compartida del titular. Volver a confirmar la misma revisión y fecha evita duplicados.

En Semanas anteriores, el simulador usa los cierres locales y las cuentas consultan solo sus propios días y cierres sincronizados. Una sesión enviada tarde se valida contra su plan original y queda fuera del tablón actual. La exportación incluye las semanas aceptadas del perfil y la baja definitiva borra el archivo. Las cuentas del laboratorio son ficticias y siguen separadas del simulador público.

El archivo del piloto usa hasta 48 bloques de 48 KiB. Cada bloque admite hasta ocho semanas según su tamaño. Si no cabe la siguiente, se conserva el historial y se rechaza el avance. Para ampliar ese volumen quedan pendientes la paginación y el borrado por lotes. Las pruebas móviles de navegador usan Chromium y WebKit.

### Cuestionario por pasos y tarjetas B

Se conservaron los identificadores 0 a 12 de los borradores anteriores. La ruta intercala ocho preguntas opcionales con identificadores 13 a 20. Zonas, capacidades y próxima meta siguen al objetivo. Peso y estatura aparecen por separado solo a partir de los 18 años. Objetos, alimentos a evitar y motivación adicional siguen a sus respectivas preguntas obligatorias. «Responder después» descarta la edición de ese paso y conserva cualquier respuesta guardada antes. Para volver a contestar se puede retroceder o revisar las respuestas al preparar la próxima semana. Hay 21 pasos para adultos y 19 para adolescentes.

Las imágenes se regeneran desde los originales privados documentados en pantallas.md. Los controles siguen disponibles cuando falta el material en un entorno de pruebas. Probar desde el simulador entrando como un perfil ficticio sin plan o desde Progreso, Preparar próxima semana, Revisar mis respuestas.

En el cuestionario inicial, vaciar una medida y guardar retira ese dato del borrador. La otra medida se conserva. La API distingue ese borrado explícito de una petición que omite el campo y conserva la revisión del borrador para rechazar cambios obsoletos. La compilación pública `8417129` mantuvo vacío el campo de peso y conservó la estatura al reabrir sin red en Chromium y WebKit con perfiles móviles. Se cotejaron las tres entradas, el worker y los 171 recursos instalables. [Prueba de la API](../tests/accounts/api.test.ts) · [Prueba de reapertura sin red](../tests/simulator/installable.spec.ts) · [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/8417129).

El ensayo privado con OAuth simulado también guarda ambas medidas por la interfaz y vuelve a entrar con la misma cuenta ficticia desde un contexto de navegador nuevo. Tras el borrado, la respuesta de la API omite el peso y la ficha conserva la estatura. Queda repetirlo con el proveedor y el almacenamiento del piloto. [Prueba de la cuenta en Chromium y WebKit](../scripts/check-oauth.mjs).

### Android 0.8.0 y medallas del simulador

La compilación de depuración 8 parte de 928ba54. Se comprobó la continuidad del certificado de prueba desde 0.7.0 y el contenido de los 159 archivos web, incluidas 71 imágenes del cuestionario. Con las dos carpetas assets/public extraídas por separado, ejecutar node scripts/probar-actualizacion.mjs private/web07 private/web08. Chromium y WebKit mantuvieron en el mismo origen el borrador de Juan (6/13 → 11/21, días y hora) y el plan de Ana con su ajuste puntual, 3 sesiones y 35 comidas. Falta instalar sobre la versión anterior en Android físico. La prueba web no cubre el instalador ni la caché del sistema.

La entrega web posterior agrega Progreso → Mis medallas y Familia → Medallas del grupo. El simulador usa perfiles ficticios y separa la proyección de la semana de los resultados cerrados. Solo se concede el reconocimiento mensual con cobertura del mes completo. No intervienen medidas corporales. Pendiente integrar con el grupo del piloto privado.

### Cuentas privadas · porcentaje de cumplimiento

Desde esta entrega, al aceptar o cambiar el plan activo se actualiza la agenda del grupo dentro de la misma transacción. Cada fila contiene solo familia, perfil, fecha e identificador de rutina. Una semana aceptada con cero cierres también cuenta para el porcentaje mensual. Salir retira la agenda propia, aunque ningún integrante haya entrenado. La vista continúa limitada al tablón reciente. El historial anterior sin agenda publicada no se reconstruye a partir de registros personales de otras membresías. Este cambio de servidor queda separado del simulador sin contraseña.

### Bitácora personal de cuentas · laboratorio privado

En Progreso, la cuenta activa puede consultar, registrar, corregir y eliminar días. El servidor toma la identidad y la edad de la sesión y valida las fechas en hora de Santo Domingo. La revisión de la bitácora es independiente de la revisión semanal. Una edición obsoleta devuelve 409 y obliga a revisar la versión vigente. Cada perfil tiene una sola fila de hasta 192 KiB de JSON, sin descarte automático. Las cuentas muestran libras y centímetros. La bitácora se exporta si contiene registros y se elimina al borrar la cuenta, incluso después de salir de la familia. Los registros adolescentes permanecen privados. El tablón no recibe estos datos. La demo conserva su almacenamiento local independiente.

Prueba reproducible con npm run test:accounts -- next-week.spec.ts en Chromium y WebKit. Tras activar la semana siguiente, una cuenta ficticia registra peso y cintura y abre las dos gráficas en un segundo contexto de navegador vacío. El laboratorio usa memoria de servidor. Quedan pendientes la verificación de persistencia en AWS y dispositivos físicos, la unidad de medida en cuentas, las fotos privadas y los permisos para compartir información adulta. Sin exposición de la API privada en CloudFront.

### Unidad de peso entre dispositivos

En Mi perfil se eligen libras o kilogramos. La cuenta guarda la preferencia privada, la devuelve en su exportación y la recupera al iniciar sesión desde otro navegador. Sin preferencia previa se muestran libras. El simulador conserva la elección local por perfil. La gráfica y la bitácora convierten para mostrar el valor, sin reescribir registros ni cambiar la revisión de la semana. El cuestionario y la revisión de respuestas toman esa unidad como punto de partida. Cambiarla dentro de la pregunta solo convierte la vista.

Validación con los recorridos next-week.spec.ts del laboratorio y unidad-perfil.spec.ts y bitacora.spec.ts del simulador en Chromium y WebKit. Un registro ficticio de 160 lb se muestra como 72.57 kg en un segundo navegador y conserva el valor de origen.

Al retomar Progreso o recuperar la red, la bitácora privada vuelve a consultar las medidas sin perder la serie seleccionada. Un registro editado o eliminado en otro equipo aparece actualizado en la gráfica y la línea de tiempo. Un editor abierto conserva la revisión con la que se abrió. Si otro equipo cambió esa revisión, el servidor rechaza el guardado anterior y la pantalla consulta el registro vigente. [Recorrido de dos equipos](../tests/accounts-mobile/next-week.spec.ts) · [Pruebas de concurrencia del formulario](../tests/ui/account-journal.test.tsx).

`d63b26a` pasó el recorrido de corrección y borrado de una medida ficticia con Chromium y WebKit en CI. La demo de CloudFront coincidió con las tres entradas, el worker y las 171 huellas de la compilación. El emulador Android 16 completó el reintento del instalador y recuperó una serie sin red con la revisión anterior `4b79187`. [Prueba de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/50704440130/job/156460628128) · [Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50703189195/job/156456567133).

### Línea de tiempo de las cuentas privadas

En Progreso → Peso y medidas → Línea de tiempo, la cuenta consulta progressTimeline al abrir el historial. El servidor usa el perfil de la sesión, los planes aceptados, los entrenamientos sincronizados y la bitácora. Muestra la fecha del cierre en Santo Domingo, los tiempos y las repeticiones corregidas. Omite los comentarios personales y las medidas de la etapa adolescente. Una respuesta para otro perfil se descarta. La línea de tiempo abierta vuelve a consultar al retomar la app o recuperar la conexión. La demo mantiene su propia línea de tiempo local.

Pruebas con perfiles ficticios en tests/accounts/timeline.test.ts y tests/progress/account-timeline.test.ts. El recorrido next-week.spec.ts verifica en un segundo navegador la semana activa, la archivada y la conversión de medidas. Sin despliegue de la API de cuentas ni datos reales. El historial usa el archivo de semanas del piloto.

### Historial de más de un año en cuentas privadas

El índice de segunda versión conserva la primera fecha de cada bloque como clave física. El lector acepta el índice anterior. La siguiente escritura agrupa las semanas cuando hay espacio en una fila. Una rutina enviada tarde todavía requiere dos lecturas para recuperar su plan. La exportación y la baja verifican todos los bloques antes de devolver o quitar registros. El archivo sigue usando como máximo 49 claves contando el índice. Una versión anterior del servidor no puede leer el índice nuevo. Para una reversión hay que conservar el lector compatible.

En memoria, tests/accounts/year-history.test.ts verifica 54 cambios consecutivos, la exportación, el historial, 55 planes en la línea de tiempo y el aislamiento al eliminar una cuenta. tests/accounts/archive.test.ts verifica además la ampliación desde 48 filas antiguas, el rechazo de bloques inconsistentes y el borrado con otras 51 claves en la transacción. Falta verificar tamaños y latencia con la persistencia real del piloto.

### Consultas de medidas en el laboratorio

El coach simulado consulta la bitácora del titular adulto en la transacción de la cuenta. Comparte con la demo la selección de medidas en orden, la conversión a la unidad elegida y la lectura local opcional. Una molestia tiene prioridad. Se oculta la respuesta previa durante otra consulta o ante errores. El historial de preguntas y respuestas no se guarda como memoria. El límite mensual y la deduplicación siguen activos con importes ficticios.

Pruebas de aislamiento, correcciones, baja de registros, adolescentes y reintentos en tests/coach/lab-journal.test.ts. El recorrido de cuentas next-week.spec.ts comprueba las consultas en un segundo navegador. La publicación pública solo incluye la demo ficticia. Quedan pendientes la voz en dispositivos físicos y el piloto autenticado. No se habilitó IA de pago.

### Cierres sin conexión y medallas de la familia

Una sesión completa de una semana archivada puede acreditar medallas al sincronizarse por primera vez. Se exige la misma familia, titular, fecha programada e identificador de rutina en la agenda reciente. Salir elimina esa evidencia incluso si el perfil vuelve al mismo grupo. Sin coincidencia, la actividad queda solo en el historial personal. Se usa el día de cierre de Santo Domingo y se respeta el plazo del tablón (mes anterior y actual).

El tablón guarda para este cálculo solo los identificadores, fecha de cierre y marcas de finalización y uso para premios. No publica la sesión pasada en el listado actual ni permite reaccionar a ella. No se recalculan envíos ya recibidos antes de esta entrega. Las pruebas de cuentas cubren el cambio de mes, la activación anticipada, la salida y el reingreso, y los reintentos. El cambio es del servidor privado, sin cambios en la demo.

### Revisión semanal entre dispositivos

En Progreso → Preparar próxima semana, la cuenta activa solicita weeklyFeedback para el plan vigente. El servidor selecciona los cierres por titular, rutina y fecha programada. Envía dificultad, falta de tiempo y datos de identificación y cierre, sin notas ni series. Prevalece el cierre definitivo del servidor cuando el teléfono también tiene esa rutina. Una respuesta de otra cuenta o semana, o de otra revisión del plan, se descarta. Si falla un origen, se indica cuál se pudo consultar. La demo solo lee el dispositivo.

Dos valoraciones por falta de tiempo o dificultad alta pueden sugerir una duración menor. Probar el cambio es opcional y se puede deshacer antes de activar. El recorrido next-week.spec.ts comprueba en un navegador vacío dos cierres anticipados de otra instalación, la propuesta de 15 minutos y la vuelta a 20, con 35 comidas y el historial anterior intactos. El simulador público conserva la prueba independiente coach-week.spec.ts. Falta probar el piloto autenticado en dispositivos físicos.

### Progreso semanal en otro dispositivo

En cuentas, la vista y la lectura de Progreso combinan los cierres locales y sincronizados. La proyección weeklyFeedback incluye además el tiempo con descansos y el total de repeticiones corregidas de cada cierre del plan activo. No incluye las series ni los comentarios. Un cierre confirmado sustituye la copia local de la misma rutina. Los parciales aportan tiempo y repeticiones sin aumentar el porcentaje de sesiones completas. Las pausas programadas quedan fuera del total.

Si falla un origen, se indica cuál se consultó. Los registros pendientes de sincronización y las rutinas en curso solo están disponibles en el dispositivo original. La demo de CloudFront sigue usando exclusivamente datos locales de ejemplo. Pruebas en tests/progress/local-week.test.ts, tests/ui/weekly-activity.test.tsx y tests/accounts-mobile/next-week.spec.ts.

### Entrenamiento al cambiar de teléfono

En cuentas, al abrir una rutina ya cerrada desde otro equipo se presenta el resultado sincronizado con repeticiones y tiempo. Se conserva el detalle del dispositivo cuando su cierre coincide. Al empezar o reabrir se vuelve a consultar el plan y el cierre bajo el bloqueo local, antes de iniciar el reloj o modificar IndexedDB. Si cambia el calendario, se pide recargar. Una rutina nueva requiere conexión para verificar la cuenta. Un fallo de red o espera agotada permite recuperar una sesión que el teléfono ya tenía. La sesión en curso y la demo siguen sin depender de esa consulta.

El control evita iniciar una rutina cuyo cierre ya llegó al servidor. La reserva descrita a continuación controla los inicios simultáneos de clientes actualizados. El servidor mantiene un único cierre por rutina y rechaza un segundo resultado distinto. Se probó la llegada de un cierre durante la vista previa en tests/ui/training-synced.test.tsx y la consulta desde un navegador sin historial local en tests/accounts-mobile/next-week.spec.ts.

### Reserva de una rutina entre equipos

En cuentas, reserveWorkout valida la revisión del plan, la rutina activa y los cierres antes de iniciar el reloj. La reserva se escribe en la misma transacción que la lectura del perfil y los cierres. El navegador conserva un identificador aleatorio por perfil. El servidor almacena su huella asociada al titular, fuera de las vistas, exportaciones y del tablón. La lectura de una rutina ya terminada devuelve el resultado sin reservar. Al recibir el cierre se quita la reserva. Salir del grupo elimina todas las reservas del titular.

El plazo técnico inicial es de dos horas según el reloj del servidor. Reabrir la misma rutina en el mismo navegador renueva el plazo. Cambiar de navegador o borrar sus datos equivale a cambiar de equipo. Una interrupción o error después de reservar puede dejar al segundo equipo en espera hasta el vencimiento. No hay renovación en segundo plano. Tras el vencimiento, durante la recuperación sin red o con clientes anteriores puede haber actividad simultánea. Se conserva el primer cierre válido y la protección frente a reintentos.

Pruebas de concurrencia en memoria en tests/accounts/reservation.test.ts y de UI en tests/ui/training-synced.test.tsx. El recorrido next-week.spec.ts reserva desde otra instalación simulada mientras está abierta la vista previa y comprueba que el reproductor no se abre. Pendiente comprobar con dos teléfonos y persistencia real. La demo de CloudFront no crea reservas.

### Diario personal de comidas entre equipos

En el laboratorio, al abrir la semana, retomar la app o recuperar la conexión se consulta el diario privado de la cuenta. Cada alta, corrección o eliminación requiere confirmación y conexión. La pantalla de confirmación conserva la revisión del diario y del menú que se usó para calcular el total. Si dos equipos cambian la misma revisión, se conserva el primer cambio y el otro debe volver a revisar la comida actual. Reenviar una comida idéntica no duplica la ingesta. El servidor deriva el titular de la sesión, verifica las restricciones declaradas en el cuestionario y excluye adjuntos y transcripciones. El diario no se comparte con la cocina ni el tablón. Se exporta con la cuenta y se purga al eliminarla.

La caché de consulta sin red usa un identificador distinto del historial local anterior. Ese historial se conserva en la descarga del laboratorio como localMeals y no se importa automáticamente. Una sesión vencida o denegada no abre la copia. El simulador público conserva su diario exclusivamente local.

El registro comprimido ocupa una clave por titular. Topes de 1,5 MiB sin comprimir y 320 KiB en base64. Si se supera el límite se rechaza el cambio sin purgar registros. Pendientes partición del histórico, cola de cambios sin conexión y prueba con dos dispositivos y almacenamiento remoto real. Ver tests/accounts/diary.test.ts, tests/food/diary-sync.test.ts, tests/integration/account-diary.test.ts, tests/accounts-mobile/next-week.spec.ts y tests/simulator/diario.spec.ts.

`63a2d9f` pasó el recorrido con dos sesiones en Chromium y WebKit. El diario y la lista de compras reflejaron los cambios del otro equipo al retomar Alimentación. El resumen de la comida que estaba pendiente siguió abierto y el servidor rechazó el guardado con la revisión anterior. Se mantuvo la corrección que ya había sido aceptada. La demo de CloudFront coincidió con las tres entradas, el worker y las 171 huellas de la compilación. La revisión Android anterior de `d63b26a` completó el reintento del instalador y la recuperación de una serie sin red. [Cuentas en CI](https://github.com/rseguranot/HomeGym/actions/runs/50705558445/job/156464149666) · [Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50704440130/job/156460628061).

### Ajustes del menú y existencias de la cuenta

En el laboratorio, al abrir o recargar la semana, readFood obtiene los ajustes de la persona para su hogar y plan vigentes. changeFood aplica el mismo cálculo de catálogo y restricciones que la app. Guarda período, porciones generales y por comida, sustituciones y exclusiones. saveStock registra despensa y compras del titular, sin compartir su inventario. Cada cambio comprueba en el servidor la revisión, hogar y semana. Si hay una propuesta de cocina compartida del titular, cambiar el menú retira los acuerdos asociados para evitar combinar una propuesta desactualizada. Cambiar solo la despensa no los retira.

La semana siguiente solicita confirmar porciones nuevamente y conserva las exclusiones y las existencias del mismo hogar. Las reglas temporales se aplican por fecha. La vista previa es de solo lectura. Cambiar de hogar deja la despensa en blanco y conserva gustos. Se guarda un único estado reciente por perfil, hasta 192 KiB. Guardar en un segundo hogar reemplaza el estado del anterior. La exportación incluye el último estado guardado y la baja lo elimina. No se importan automáticamente los ajustes locales de versiones anteriores.

La última copia sincronizada se puede consultar desde una sesión abierta al perder la red. Hace falta conexión para guardar. Los cambios de otro equipo en el menú y la despensa aparecen al retomar la app o recuperar la red. La demo sin contraseña sigue local. Ver tests/accounts/food.test.ts, tests/integration/account-food.test.ts y tests/accounts-mobile/next-week.spec.ts para probar cambios entre navegadores. Pendientes prueba en equipos reales, gestión de cambios sin red y renovación con la app en segundo plano.

### Recuperación de entrenamientos en cuentas

Desde Inicio o Entrenamiento, consultar un día pasado de la semana activa o el día actual. La cuenta consulta al servidor las alternativas de la semana y el teléfono descarta las rutinas con actividad local. Se conserva la hora habitual. Por ahora el laboratorio usa la hora de Santo Domingo, como el tablón. El simulador público conserva el reloj local. Omitir no modifica nada.

Confirmar toma el mismo bloqueo local del reproductor cuando está disponible. El servidor vuelve a validar la propuesta, la revisión del perfil, el reloj, los cierres y las reservas vigentes en la misma transacción que actualiza el plan y la agenda familiar. Se mantiene el identificador de la rutina y la revisión del plan aceptado para conservar las comidas. Se incrementa la revisión del perfil. Una vista anterior no puede arrancar la rutina desde la fecha vieja. Los clientes anteriores que omiten la fecha solo pueden reservar en la fecha original.

La cuenta requiere conexión para reprogramar. Una sesión sin sincronizar en otro equipo deja de ser detectable cuando vence la reserva de dos horas. Quedan pendientes las comprobaciones en equipos físicos. Pruebas con datos ficticios en tests/accounts/reschedule.test.ts, tests/accounts/board-schedule.test.ts y tests/accounts-mobile/reschedule.spec.ts. El reloj fijo solo se usa en los dos procesos de ensayo de recuperación, separados de la demo y del piloto.

### Recordatorios personales en cuentas

Inicio → Mis recordatorios guarda los turnos de comida, el entrenamiento y el cierre semanal en la cuenta activa. Peso y medidas son opcionales y exclusivos de adultos. La lectura se actualiza al abrir la semana o volver a la ventana. Se usa la hora local del equipo. Ante conflicto se conserva el borrador y se requiere cerrar y volver a abrir el formulario para revisar la versión vigente. La exportación incluye las preferencias guardadas.

El laboratorio requiere conexión para guardar. Los avisos aparecen con la app visible. Los permisos, las marcas de entrega y la programación en segundo plano permanecen en el dispositivo. El simulador público mantiene datos ficticios locales. Pendientes la entrega en segundo plano para cuentas y la validación física. Pruebas en tests/accounts/reminders.test.ts, tests/ui/native-reminders.test.tsx y tests/accounts-mobile/next-week.spec.ts.

El aviso de fotos mensuales se ofrece a adultos con galería disponible. Al activarlo, HomeGym verifica las fechas confirmadas del titular y puede avisar el primer domingo a las 09:30. Una foto del mes cancela el aviso. Los avisos de Android tienen texto genérico. El simulador prueba la preferencia con fotos ficticias. La conexión a la galería privada depende de su configuración de piloto. [Reglas de recordatorios](../src/reminders/README.md#reglas).

El planificador admite un intervalo individual de silencio y retira los avisos que se programarían dentro de él. El inicio se incluye y la hora de fin vuelve a habilitar los avisos. Las pruebas cubren intervalos diurnos y nocturnos, cancelación de avisos pendientes y almacenamiento privado en el equipo o la cuenta de laboratorio. La fila B permite editar el intervalo en formato de 12 horas. La sincronización Android prepara el receptor que comprueba el silencio antes de publicar, incluso si Android entrega el aviso tarde. Queda repetir la comprobación del emulador en un teléfono físico. [Reglas de recordatorios](../src/reminders/README.md#reglas). [Propuestas de interfaz](pantallas.md#horas-de-silencio-en-mis-recordatorios).

### Avisos locales de cuentas en Android

En una compilación Android configurada para cuentas, Inicio → Mis recordatorios permite activar los avisos con la app cerrada. La opción empieza apagada por perfil e instalación. Se pide permiso solo tras guardar correctamente los horarios con la casilla marcada. Al volver a abrir se comprueba el permiso sin pedirlo de nuevo. Desactivar cancela la programación local incluso si falla el guardado remoto. Salir o cambiar de perfil retira los avisos de HomeGym. Borrar la cuenta elimina la preferencia en el teléfono que ejecuta la baja.

Los avisos usan texto genérico, la zona horaria local y la semana que ya se cargó. Cambios hechos en otro teléfono requieren volver a abrir la app y sincronizar. No hay entrega remota inmediata ni garantía de hora exacta. La web continúa usando avisos visibles. La APK pública de demostración sigue separada del piloto.

Pruebas con adaptadores simulados en tests/ui/native-reminders.test.tsx y tests/reminders/android.test.ts. Pendiente instalar una compilación de cuentas en Android físico, verificar permiso concedido y denegado, entrega con pantalla bloqueada, cambio de perfil y cierre con programación pendiente.

### Diario confirmado en el coach

En la demo se consulta el diario local del perfil al preguntar y al volver a la ventana. En el laboratorio la consulta usa la identidad verificada y se procesa dentro de la transacción del coach, con presupuesto simulado. Se usa el reloj local en la demo y Santo Domingo en el laboratorio. El menú previsto y el diario son consultas diferentes. Las respuestas se leen en voz alta a petición. Los registros del diario no se incorporan a la memoria del coach.

Si se omite la fecha, la consulta corresponde a hoy. El resumen muestra hasta cinco registros en orden de día y turno. La suma de calorías incluye todos los registros filtrados aunque haya más de cinco. Solo se calcula a petición de un adulto, sin estimar las comidas faltantes. Ver tests/coach/diary-answer.test.ts, tests/coach/lab-journal.test.ts y tests/simulator/coach-diary.spec.ts.

### Android 0.9.0 · código 9

La demo local incluye Mis medallas, Medallas del grupo y consultas del diario por fecha y turno. Base [e58b10c de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50094151656). Se verificaron el SHA-256 del ZIP, la suma de la APK base, el paquete de depuración, el certificado de la versión local anterior, las firmas v2 y v3 y los 159 archivos web de la APK con medios privados. SHA-256 de la copia local de prueba 3BE3C942C8E871997CB6F2AEF9E6334EBFA15C8EF0A9E163381281792241CE33. La identidad de depuración y los archivos privados se mantienen fuera de Git.

El [recorrido de migración](android-operacion.md#verificar-la-migración-a-090) usa los recursos extraídos de las APK locales de 0.8.0 y 0.9.0. Chromium y WebKit conservaron días, hora, zona, capacidad, nivel y meta del cuestionario en curso de Juan y la semana aceptada de Ana con su ajuste puntual, tres sesiones y 35 comidas. También pasó el recorrido desde 0.7.0 en ambos navegadores. La actualización física continúa pendiente. No se ha habilitado la distribución de la APK ni el acceso a cuentas reales. La demo web 0.9.0 sigue pública con perfiles ficticios.

### Resumen semanal del coach en la web y el laboratorio

Al preguntar «¿Cómo voy esta semana?», el coach separa las sesiones completas, parciales y sin cierre. Usa los totales de Progreso, con descansos y repeticiones corregidas. Si dos valoraciones justifican acortar la próxima semana, propone la duración sin cambiar el plan. Cuenta cada turno de comida una vez. No reproduce las notas personales.

La demo lee solo el dispositivo. El laboratorio usa la semana activa del titular y sus registros sincronizados, incluso desde otro navegador. Ver tests/coach/week-answer.test.ts, tests/simulator/coach-week.spec.ts y tests/accounts-mobile/next-week.spec.ts. Este avance web es posterior a la APK 0.9.0. Quedan pendientes la siguiente compilación Android y la prueba física. El piloto y la IA paga siguen desactivados.

### Menú previsto por fecha y turno

El coach comparte con Alimentación los platos y las cantidades de las meriendas. «Mañana por la mañana» consulta el día siguiente y filtra la primera merienda. Sin fecha, el simulador conserva el día seleccionado y el laboratorio consulta hoy en Santo Domingo. Una pregunta sin turno muestra el menú del día. El diario de lo consumido sigue separado. La cuenta consulta sus cambios y exclusiones dentro de la misma transacción autorizada. El piloto con IA permanece apagado.

Pruebas de referencia en tests/simulator/coach.spec.ts y tests/coach/lab-journal.test.ts. El verificador de CloudFront comprueba también la merienda del martes por la tarde.

### Resultados diarios de entrenamiento en el coach

«¿Cómo me fue el lunes?» consulta la fecha de la semana activa. Si no hay cierre, el coach lo indica sin asumir una ausencia. Una rutina terminada informa si se completó o terminó antes, las repeticiones corregidas y el tiempo con descansos. Las notas privadas quedan fuera. Si la sesión sigue abierta o falta la valoración, la demo local orienta al usuario a Entrenamiento. La consulta no inicia, reinicia ni reprograma nada.

Progreso y el coach usan la misma selección de cierres por perfil, rutina y fecha programada. Las cuentas del laboratorio consultan los cierres sincronizados. Una sesión abierta sin sincronizar sigue en el dispositivo original. El simulador público solo lee datos locales ficticios. Ver tests/coach/workout-answer.test.ts, tests/progress/local-week.test.ts, tests/simulator/coach-week.spec.ts y tests/accounts-mobile/next-week.spec.ts. La APK local 0.9.0 es anterior a estas consultas.

### Android 0.10.0 · código 10

El [cambio de versión](https://github.com/rseguranot/HomeGym/commit/6d005b90387fe1faa95a44269976bd761669df06) incluye las consultas del coach por día, semana y turno de comida. La [base de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50099809835) se verificó por origen, SHA-256 del ZIP, suma de la APK y firma v2. La copia local de depuración con los medios privados tiene firmas v2 y v3, el certificado anterior y 159 archivos web cotejados con dist. SHA-256 de la APK local de prueba 9FCCD93D4D61EAD1054AA9BFAEFC8C3306BE9C6D196A310C051E49F9C589B1F2.

La [prueba de migración](android-operacion.md#verificar-la-migración-a-0100) pasó en Chromium y WebKit para 0.7.0 → 0.8.0, 0.8.0 → 0.9.0 y 0.9.0 → 0.10.0. Cada recorrido usa dos APK firmadas y un origen local aislado con perfiles ficticios. En el último se verificaron el borrador de Juan, el horario habitual y el lunes ajustado de Ana, el lunes sin cierre y la merienda del martes por la tarde. El simulador público también pasó la comprobación de versión en Mi perfil y las consultas en ambos motores.

Quedan pendientes la instalación sobre la versión anterior y la apertura sin conexión en Android físico. No se publicó la APK de depuración ni se habilitaron cuentas reales o IA paga.

### Actualizaciones del simulador durante una rutina

El simulador público identifica cambios en el módulo de entrada aunque la versión de Android siga igual. La recarga requiere acción de la persona. Desde la apertura de la sesión hasta que termina el intento de cierre se bloquean los controles de recarga del marco y se aplaza el aviso. La app web instalable también vuelve a comprobar el estado al recibir el cambio del controlador.

El recorrido de tests/simulator/update.spec.ts pasó en Chromium y WebKit con una publicación simulada durante la sesión, guardado, recarga y reapertura en pausa. scripts/verificar-simulador.mjs coteja la consulta con el módulo servido por CloudFront. Sigue pendiente validar el cambio de APK en Android físico.

### Compras personales desde el coach

La demo y las cuentas de laboratorio consultan el mismo cálculo de Compras para el período del menú. Se requiere confirmar las porciones. Se descuentan la despensa y lo comprado y se distingue entre faltantes del período y frescos de esta semana. La cuenta se consulta en la misma transacción que valida la membresía y el presupuesto simulado. La consulta no agrega productos, no comparte inventario ni usa IA de pago.

### Descansos y rutinas iniciadas

Al programar un descanso se revisan las rutinas que se retirarían del plan activo. Si alguna ya tiene una sesión local, incluso pausada, se rechaza el intervalo completo. Donde hay Web Locks, la revisión y el guardado comparten bloqueo con el inicio del entrenamiento. La demo relee el plan guardado y verifica la revisión antes de escribir. Se puede reactivar un intervalo anterior.

En cuentas, el servidor comprueba también las reservas vigentes y los cierres sincronizados, incluidos los parciales. Un conflicto devuelve 409 sin cambiar la agenda. Los clientes anteriores que solo solicitan una reserva temporal no anuncian si comenzaron. Con ellos, la fecha podría quedar desprotegida al vencer la reserva de dos horas. La consulta al coach distingue descansos elegidos y días libres del plan.

### Sincronización después de dos horas sin conexión

Al iniciar o reabrir una sesión con cuenta, el cliente envía reserveWorkout con starting igual a true y scheduledDate. El servidor valida la fecha, la revisión, el perfil y el dispositivo antes de autorizar al reproductor. En la misma transacción guarda el identificador de rutina en startedWorkouts, limitado a la semana activa. La reserva exclusiva del equipo vence a las dos horas. La protección de fecha permanece aunque otro equipo tome el relevo o se reserve otra rutina. Impide agregar un descanso sobre esa sesión y ofrecer o confirmar su traslado.

El cierre sustituye la protección por el resultado definitivo. El archivo de semana limpia las reservas e inicios de esa semana y admite cierres tardíos con el identificador original. Una autorización cuenta incluso si se pierde la respuesta o falla el almacenamiento local antes de abrir el reproductor. En tal caso se puede reintentar la rutina en la misma fecha. El inicio no acredita actividad, medallas ni minutos. Si dos equipos guardan resultados diferentes, prevalece el primer cierre aceptado y el otro queda en el dispositivo para revisión.

La prueba de servidor adelanta el reloj más de dos horas. El recorrido de cuentas móviles prueba por separado un cierre con el navegador desconectado, la negativa a modificar el calendario desde un cliente conectado, la sincronización al volver y un solo registro después de recargar. La demo pública conserva su alcance local y muestra el impacto de un descanso antes de guardar.

## Resumen privado de comidas

Progreso, la lectura semanal y la consulta semanal del coach reutilizan el comentario de Alimentación. Se compara con el menú vigente del titular hasta hoy. El contador conserva todos los turnos confirmados de la semana. El comentario omite platos, calorías y días futuros. Si no hay registros transcurridos o no se puede validar el perfil, hogar o menú, se omite. El laboratorio consulta el diario y menú en la misma transacción. Sin IA externa ni publicación en Familia.

## Recetas en el coach

La demo y las cuentas de laboratorio consultan la misma receta que Alimentación, con el menú vigente, porciones confirmadas, ingredientes, tiempo y pasos del catálogo. La consulta es de lectura. Si hay dos meriendas y falta el turno, el coach pide precisarlo. Se conserva el menú del día al pedir la lista de comidas. No se envían datos a IA.

### Android y simulador 0.11.0 · código 11

Base de [GitHub Actions 50109142541](https://github.com/rseguranot/HomeGym/actions/runs/50109142541) de 77882a2. La APK de depuración local comparte certificado con 0.10.0 y tiene firmas v2 y v3. Sus 159 archivos web coinciden con dist. Incluye las protecciones del calendario, consultas de compras, comentario de alimentación y recetas con porciones. El simulador público se verificó en Chromium y WebKit, sin contraseña y con origen privado. El piloto real y la IA paga siguen desactivados.

Se verificaron las migraciones web 0.9.0 a 0.10.0 y 0.10.0 a 0.11.0 con los recursos de las APK en Chromium y WebKit. El borrador y el plan ajustado se conservaron. La prueba nueva confirmó una porción y consultó la receta del desayuno. [Pasos para repetir la prueba](android-operacion.md#verificar-la-migración-a-0110). Pendiente instalar sobre la versión previa en Android físico y comprobar apertura sin red, voz y entrega de avisos. ADB no detectó dispositivos. Las APK y las claves quedan fuera del repositorio.

## Memoria local del simulador

Se reutiliza el panel del laboratorio en la demo web después del corte Android 0.11.0. Las notas se guardan explícitamente por perfil en IndexedDB y no se sincronizan con cuentas. Se pueden corregir, borrar o limitar al día local. La preferencia de extensión se aplica a la agenda de entrenamiento y al resumen semanal. Las notas no ejecutan instrucciones ni modifican restricciones, recetas, calendario o avisos de dolor. La memoria general de IA continúa pendiente de validación en el piloto.

## Ajuste de esfuerzo al preparar la semana

Con dos o más cierres de rutinas distintas calificados como muy difíciles y ninguno con falta de tiempo, el coach propone más descanso. Se puede probar, deshacer y activar desde la vista previa. La preferencia solo se guarda en las rutinas de esa semana, incluidas las que se reactiven después de un descanso. Se mantienen el objetivo, los horarios, la duración y las comidas. Sin cambio del perfil ni efectos automáticos sobre otra semana.

Para la simulación se usan rondas de 24 segundos de ejercicio y 36 de descanso a ritmo normal. Esto equivale a ocho repeticiones o a una plancha de 24 segundos. Si solo queda una fracción de minuto se ajusta la ronda. Los patrones mixtos con falta de tiempo mantienen la sugerencia de reducir un escalón la duración. El servidor rechaza la combinación de ambos ajustes. El archivo de semanas conserva el ritmo aceptado.

## Rutinas a pedido para una sola sesión

El coach del simulador reconoce peticiones de piernas, abdomen o tren superior con una duración de 10, 15, 20, 30, 45 o 60 minutos hasta el máximo programado. Puede solicitarse sin equipo. El motor filtra por nivel y restricciones, mantiene el horario y los descansos de la semana suave. Si se menciona hoy, la fecha seleccionada debe coincidir. El coach no reemplaza una sesión ya iniciada ni convierte descansos en entrenamientos.

La vista previa es temporal. Al empezar se conserva el identificador original y se guarda la rutina adaptada con la sesión. El ajuste manual por zona se comparte con cuentas. Las solicitudes por texto son locales de la demo y no requieren IA. Quedan pendientes la conversación del piloto y la validación física en una APK posterior a 0.11.0.

### Guía de media sentadilla en tres cuartos

Se eligió B para ver ambos muslos de Leo y Sofía en una sola vista. La Biblioteca reproduce tres fases sin registrar actividad. El reproductor sigue el reloj de cada repetición y puede repetir un ciclo con el conteo en pausa. Los recorridos de Chromium y WebKit comprobaron el ciclo, la reanudación y el respaldo cuando falta un fotograma. Quedan la técnica en movimiento continuo y la sincronía de voz y música en dispositivos. [Guía y recuperación de los medios](demostraciones.md#probar-la-guía-de-media-sentadilla).

### Android y simulador 0.12.0

La APK de prueba incorpora memoria local, ajuste de esfuerzo para la próxima semana y rutinas a pedido. Se verificaron los SHA-256 del artefacto y la base de GitHub Actions, el certificado de depuración anterior, las firmas v2 y v3 y los 159 recursos web frente a dist. SHA-256 de la copia local 498EAB90A93D37AB165435C2539013952DB8B2AA3957CD86399670AC715E9ED9.

Chromium y WebKit conservaron los datos ficticios al migrar entre los recursos extraídos de las APK 0.11.0 y 0.12.0. Ambos verificaron la rutina a pedido en CloudFront. El piloto real y la verificación de instalación y apertura sin conexión en un teléfono siguen pendientes. [Guía de verificación](android-operacion.md#verificar-la-migración-a-0120).

### Vista previa de rutinas en cuentas de prueba

El coach del laboratorio prepara una rutina para el día seleccionado según las restricciones del perfil y la revisión vigente del calendario. Consultar y revisar la propuesta no consume presupuesto simulado, no reserva la rutina y no modifica la semana. El inicio conserva la validación de disponibilidad y el cierre puede sincronizarse con el enfoque elegido. Si se descarta la propuesta o se cambia de fecha, Entrenamiento vuelve a mostrar la sesión original. La demo pública y el laboratorio mantienen sus recorridos con datos ficticios.

### Revalidación de membresía al retomar la app

El laboratorio comprueba el perfil, el grupo, el hogar y el rol al recuperar el foco y tras una denegación de acceso. Si el servidor confirma un cambio de ámbito, vuelve a montar la vista con los datos vigentes. Si la cuenta salió del grupo, muestra la pantalla de historial conservado. Una denegación funcional con membresía vigente conserva la sesión. Un fallo de conexión al retomar sin indicios de revocación permite seguir con la copia local. Si la verificación falla después de una denegación, los datos privados quedan ocultos hasta poder comprobar el acceso.

El recorrido con dos contextos verifica el cambio de hogar y la salida del grupo en Chromium y WebKit con datos ficticios. La retirada de avisos en segundo plano sigue sujeta a que Android vuelva a ejecutar la app. La validación en un teléfono y con Google/Cognito queda pendiente.

### Compilaciones separadas para demo, laboratorio y piloto

`npm run build` genera la demo en dist. `npm run android:sync` toma esa compilación para Android. El simulador público conserva su URL y se compila en modo simulator. El laboratorio usa su compilación propia en private/lab y sus cuentas ficticias.

`npm run pilot:build` genera la web privada en private/pilot. Este modo exige la URL HTTPS de la API, el dominio y emisor de Cognito y el identificador público del cliente. El piloto usa su propia carpeta y conserva el retorno de Google en la raíz de su origen HTTPS. La configuración de Vite evita que un modo de cuentas use dist. La prueba de aislamiento compila con valores ficticios y verifica los módulos y archivos emitidos. La prueba OAuth usa ese mismo modo con un proveedor simulado.

Antes de publicar el piloto, `npm run pilot:check` compara las variables de Vite con las salidas locales de una misma pila. Comprueba también el origen separado de la demo, la región del API Gateway, el pool y los dos retornos OAuth. El ensayo aceptó una configuración ficticia coherente y rechazó valores de otra pila. Queda repetirlo con las salidas del piloto cuando exista el entorno. [Procedimiento](infra-e2.md#contrastar-las-salidas-antes-de-publicar-el-frontend).

### Invitación del piloto con API de cuentas y OAuth simulado

La prueba de navegador compila el piloto privado y conecta los POST de la cuenta a createApi y execute con almacenamiento en memoria. Usa tokens firmados con claves efímeras y el mismo validador de identidad que el servidor. Comprueba el retorno y el estado de OAuth, el correo asociado al enlace, el uso único, la membresía, el cuestionario al volver desde otro contexto y el vencimiento de la sesión. El ensayo bloquea los destinos externos. La validación con Google y Cognito reales sigue pendiente.

### Android y simulador 0.13.0

El simulador público usa la compilación de demo separada del piloto. La APK local de depuración 0.13.0 conserva el certificado de 0.12.0 y contiene 157 archivos web que coinciden con dist. Pasaron la comprobación del ZIP de GitHub Actions y de la APK base, las firmas v2 y v3 y la migración entre los recursos extraídos en Chromium y WebKit. SHA-256 de la copia local 341BD71F58580DADDEF9FF7CD52F9A00C4486B5EF14567F25D7C59FF287600FC.

Se conservaron el borrador de Juan y el horario de Ana. También se probó la vista previa de una rutina a pedido tras actualizar. La instalación sobre 0.12.0 en un teléfono con la misma identidad de firma y la apertura sin conexión siguen pendientes. [Guía de comprobación](android-operacion.md#verificar-la-migración-a-0130).

### Android 0.14.0 · verificación antes de instalar

El verificador comprueba SHA-256, paquete, versión anunciada, código de versión superior y firmantes actuales. Seleccionar el archivo y abrir el instalador son acciones separadas. La APK local con el complemento conserva el certificado de 0.13.0. Se verificaron las firmas v2 y v3 y los 157 archivos web frente a dist. La migración con recursos de ambas APK conservó los datos de prueba en Chromium y WebKit. SHA-256 de la copia local 57253751073617ECF02B467BEAED1B7F5D83745C3413CCDB79171B044779A26E.

Quedan por verificar en Android físico el selector de archivos, el permiso y la instalación de una actualización posterior. El portal de descarga autenticada y el anuncio de una APK familiar siguen pendientes. [Guía de actualización](actualizaciones-android.md#integración-desde-react).

### Portal del piloto para APK de Android

El piloto ofrece preparar la descarga desde Mi perfil. La ruta comprueba la identidad de Google, la membresía activa, el hogar y el rol vigentes y la familia habilitada por el servidor. Emite un enlace de dos minutos para una sola versión del objeto en un bucket privado. La infraestructura se puede preparar sin publicar la ruta. Las pruebas usan un archivo ficticio y una cuenta invitada, y mantienen apagada la distribución familiar real. [Configuración del portal](actualizaciones-android.md#portal-de-descarga-del-piloto).

La síntesis del sitio incluye un modo explícito para servir el anuncio de Android en el mismo origen HTTPS del portal. El cliente aceptó el anuncio ficticio de una versión superior y descartó la versión ya instalada y el dominio ajeno. La demo pública devuelve 404. La ruta del piloto también queda cerrada por defecto. Su primera habilitación requiere comprobar antes la descarga de la APK firmada con una cuenta invitada. [Publicación privada](actualizaciones-android.md#publicación-privada).

El preparador permite verificar la versión de S3 contra la APK firmada antes de escribir el manifiesto y la configuración del piloto. El ensayo ficticio confirma que se rechazan otra cuenta, otra versión, longitud o bytes distintos y una descarga parcial. La operación queda pendiente con un objeto de distribución del piloto. [Preparación y comparación del objeto](actualizaciones-android.md#preparar-los-metadatos-de-una-entrega).

Mi perfil ofrece la descarga solo cuando la vista privada devuelve disponibilidad para la cuenta y la familia vigentes. La misma autorización protege la emisión y se comprueba otra vez después de firmar. Consultar la disponibilidad no firma el objeto ni entrega su clave, versión o URL. [Prueba de cuentas y descarga](../tests/accounts/android-release.test.ts).

La autorización se comprueba de nuevo antes de devolver el enlace. DynamoDB Local reprodujo una salida durante la firma con dos instancias de almacenamiento. La API rechazó esa solicitud y la siguiente con 403 sin enlace. Una invitación nueva permitió emitir un enlace tras el reingreso. El ensayo del navegador usa el mismo emisor que el portal, con firma local SigV4 y credenciales ficticias. Verifica la versión de objeto y los encabezados solicitados para el adjunto. Queda probar la descarga con Google, Cognito y S3 en el piloto aislado. [Ensayo de la salida concurrente](cuentas.md#verificación-con-dynamodb-local) · [Ensayo del navegador](../scripts/check-oauth.mjs).

### Generación del anuncio desde la APK de distribución

`preparar-publicacion-android.ps1` usa el reporte de verificación de Release para producir el manifiesto y la configuración privada de CDK. Comprueba el certificado esperado, la versión y el código anteriores cuando existe una entrega previa, el origen HTTPS y el objeto versionado. Rechaza APK de depuración y conserva las salidas existentes.

La [ejecución de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50125791447) pasó 16 casos de rechazo, compiló y firmó dos APK de ensayo con una identidad efímera, comparó los JSON con el archivo final y verificó la ruta privada en la síntesis de CDK. El ensayo usa contenido ficticio y no publica una APK, un anuncio ni recursos del piloto.

### Fotos privadas de Progreso

El adaptador autenticado comprueba la titularidad y la reserva antes de normalizar la foto. La prueba del piloto en navegador usa dos adultos ficticios del mismo hogar y transporte de objetos en memoria. Cada titular ve y borra sus propias fotos. El simulador público sigue usando datos ficticios.

La comparación C ya está conectada a la interfaz privada detrás de un interruptor de compilación. Chromium y WebKit probaron el alta, la comparación, el borrado y el cierre de sesión con fotos sintéticas. Mi cuenta permite descargar las fotos del titular adulto por archivo, incluso después de salir de la familia. Quedan la validación de la ruta y la limpieza programada en AWS. La ruta sigue deshabilitada. [Contrato y pruebas de fotos](piloto-fotos.md).

### Actualización de Android en emulador

Se añadió al trabajo `release-fixture` el recorrido de reemplazo de dos APK Release firmadas con la misma clave de ensayo. Usa una semana aceptada y datos ficticios de Ana. La ejecución de CI de 0.13.0 a 0.14.0 confirmó ambas versiones en Mi perfil y conservó el plan aceptado de Ana y sus conteos de Progreso. [Resultado de CI](https://github.com/rseguranot/HomeGym/actions/runs/50129940776/job/154574227208). [Procedimiento de Android](android-operacion.md#ensayo-de-actualización-en-el-emulador-de-ci).

Android 16 completó el selector, el permiso por origen desde Ajustes y la instalación de 0.14.0 mediante el instalador del sistema. Al volver a HomeGym, Mi perfil mostró la nueva versión y se verificaron el perfil de Ana, la semana aceptada y sus conteos de Progreso. Android 14 también conservó esos datos en su recorrido con el selector y el reemplazo por ADB. Siguen pendientes el recorrido de Android 7 y la prueba en teléfono físico. [Instalador de Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50163915086/job/154693916135). [Prueba de Android 14](https://github.com/rseguranot/HomeGym/actions/runs/50160886564/job/154683194026).

CI volvió a confirmar la instalación y la persistencia de datos en Android 16. El ensayo de avisos llegó a «Mis recordatorios» y se detuvo antes del permiso del sistema. Quedan por verificar la programación y el retiro de alarmas en el emulador, y la entrega con la app cerrada en un dispositivo. [Ensayo de Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50173961015/job/154729053921).

### Reintentos de borrado de fotos

La cola de fotos rota entre perfiles y limita el trabajo de cada pasada. Conserva el borrado pendiente si se interrumpe el servidor y una escritura aún puede llegar. Una regresión reproduce ausencia al primer barrido, carga posterior y limpieza en una nueva ejecución. El cliente SDK y el limpiador se empaquetan aparte de la API de cuentas. La verificación usa un transporte simulado y compara los plazos, el borrado condicional y el alcance de la sesión. La ruta y el programador del piloto siguen desactivados. [Reintentos y plazos](piloto-fotos.md#integración-de-la-baja-y-los-reintentos).

### Paquete Linux y cliente privado de fotos

CI ejecutó el paquete de fotos en el runtime de Lambda Node 24 con la red apagada. Validó Sharp con JPEG y PNG ficticios y comprobó que la ruta se mantuviera cerrada por defecto. El cliente asegura que los datos de una respuesta correspondan al perfil y la familia de la sesión. Los contextos de preparación de la API y el limpiador conservan las rutas existentes y el bucket privado. El piloto sigue desactivado. [Validación de CI](https://github.com/rseguranot/HomeGym/actions/runs/50133444553/job/154586603061).

### Fotos de Progreso · opción C

En el simulador, abrir un perfil adulto ficticio y entrar a Progreso → Fotos de Progreso. Aparecen dos fotos de ejemplo lado a lado. Se pueden elegir dos fechas distintas, confirmar la comparación y agregar una tercera fecha ficticia. El simulador usa una imagen sintética que comparte entre las fechas. La carga real sigue reservada para el piloto privado. [Diseño elegido y medios](pantallas.md#fotos-privadas-de-progreso).

### Ensayo aislado de permisos de fotos

La entrada de CDK `HomeGymPhotoIamLab` prepara una tabla y un bucket propios, una función para las fotos y un limpiador. La prueba está prevista para invocaciones manuales por IAM con cuentas e imágenes ficticias. La síntesis deja el horario apagado y conserva la configuración de cuentas existente. CI sintetizó la pila con los paquetes Linux reales. Falta ejecutar el ensayo en AWS con un pool de Cognito de laboratorio. [Verificación de CI](https://github.com/rseguranot/HomeGym/actions/runs/50155553874/job/154664366019). [Preparación y comprobaciones](piloto-fotos.md#laboratorio-de-permisos-de-fotos).

El recorrido de OAuth simulado pasó en Chromium y WebKit en CI. Dos familias ficticias guardaron fotos de la misma fecha. Las lecturas, exportaciones y borrados cruzados recibieron 404 y el limpiador retiró solo la foto que borró su titular. El ensayo usa memoria y transporte de objetos simulado. [Comprobación de aislamiento en CI](https://github.com/rseguranot/HomeGym/actions/runs/50203176370/job/154829206264).

Si vence la reserva de una foto, el formulario conserva el archivo y la fecha. Al pulsar de nuevo Guardar foto, pide una reserva nueva y confirma el mismo archivo. Chromium y WebKit probaron el vencimiento real del índice con un JPEG sintético. Ante una respuesta perdida, el reintento conserva la referencia para evitar una segunda escritura. La compilación pública mantiene la galería ficticia y sus archivos coinciden con la publicación de CloudFront. Queda probar la cámara y el almacenamiento en el piloto. [Pruebas de navegador](https://github.com/rseguranot/HomeGym/actions/runs/50701043525/job/156449759985).

### Reservas de IA al cambiar el mes

Si Nova devuelve contadores coherentes por encima del límite comprobado, el presupuesto pausa las nuevas reservas de ese modelo en todas las familias. Las pruebas verifican que la pausa sobreviva al cambio de mes y de tarifa. Cuando el importe cabe en la reserva, se liquida sin mostrar el texto. Si se superan los topes reservados, el saldo sigue retenido para conciliación. El proveedor de pago permanece apagado. [Control del proveedor](../server/providers/README.md#presupuesto-y-fallos).

Con DynamoDB Local y datos ficticios, una reserva de otra familia alcanzó a leer el estado anterior mientras se confirmaba la pausa. DynamoDB invalidó esa lectura y la reserva se denegó al reintentar. Otra instancia conservó la pausa al cambiar de mes y pudo conciliar el gasto de la reserva previa en su mes original. Las 24 pruebas de cuentas pasaron en Chromium y WebKit. En Android 16, la revisión anterior `63a2d9f` completó el reintento del instalador y recuperó una serie sin red. La demo pública y sus 171 huellas coincidieron con la compilación local. [Prueba transaccional](../scripts/test-local-db.ts) · [Cuentas en CI](https://github.com/rseguranot/HomeGym/actions/runs/50706552002/job/156467242800) · [Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50705558445/job/156464150013).

Las reservas inciertas mantienen su efecto sobre el saldo global y familiar al cambiar el mes UTC. La liquidación conserva el mes original y libera los contadores en la misma transacción. Las pruebas usan importes ficticios y cubren concurrencia, reinicio y cierre repetido. La respuesta válida del transporte genera un comprobante interno e idempotente. Si se pierde la respuesta del proveedor, el piloto todavía necesita una fuente independiente para conciliar la solicitud. El proveedor de pago sigue apagado. [Reglas de presupuesto](../src/coach/README.md).

Converse recibe el identificador opaco de intento que se guardó en la reserva. El extractor local ya compara el ámbito, la referencia de intento, la ventana temporal y los contadores de un registro ficticio con la solicitud esperada. Queda autenticar el origen en el piloto aislado y comprobar que los registros lleguen sin contenido familiar. Los informes de facturación se comparan por totales. Una solicitud sin comprobante válido mantiene el saldo retenido. [Contrato del proveedor](../server/providers/README.md).

Las reservas nuevas de Nova guardan la tarifa, los topes de tokens y la hora UTC en la misma transacción que los saldos retenidos. Las pruebas ficticias calculan el coste estimado de un registro tardío con la tarifa y el período originales después de reiniciar y cambiar de mes. Un registro anterior a la reserva se descarta y una reserva antigua sin hora queda para revisión si se intenta conciliar con un registro independiente. La IA de pago sigue apagada hasta verificar el origen y la conciliación de los registros reales y confirmar los límites. [Tarifa y comprobantes](../server/providers/README.md#conciliación-tras-perder-la-respuesta).

El catálogo de Virginia del Norte y la prueba con un transporte ficticio sitúan la reserva de referencia de Nova 2 Lite en 2.408 microdólares para 4.096 tokens de entrada y 384 de salida. El servidor exige un límite previo a la consulta completa y el importe reservado en los saldos global y familiar. Las pruebas con texto y fotos ficticias verifican que una entrada sin límite válido se rechaza antes de reservar. Para habilitar el proveedor faltan un comprobador confirmado para el modelo, la fuente de comprobantes y los límites autorizados. [Tarifa y verificación de la reserva](../server/providers/README.md#verificación-de-tarifa-y-reserva).

Los avisos de gasto pueden leerse y confirmarse por separado. Un aviso de un mes anterior sigue pendiente al reiniciar, y dos confirmaciones simultáneas solo lo retiran una vez. La prueba también rechaza acuses de una familia o mes distintos. Queda conectar un canal de entrega con deduplicación por identificador. [Contrato del presupuesto](../src/coach/README.md#probar-el-presupuesto-del-propietario).

Con datos ficticios, recibir el registro de uso antes o después de la respuesta directa produce una sola liquidación cuando coinciden la invocación y los contadores. Un identificador distinto o contadores diferentes, aunque redondeen al mismo importe, conservan el comprobante original y requieren revisión. El flujo aún carece de un origen de registros autenticado en AWS. [Pruebas del proveedor](../tests/providers/nova-lite.test.ts).

El servidor del laboratorio permite que el propietario consulte y ajuste el límite de otra familia. Una prueba con consultas concurrentes confirmó que una familia agotada conserva su plan y que la segunda puede seguir hasta consumir el límite general. Los demás roles reciben su disponibilidad y no pueden consultar el listado ni ajustar los límites. Queda conectar la selección de familia al panel del propietario. No se habilitó IA de pago. [Contrato y pruebas del presupuesto](../src/coach/README.md#probar-el-presupuesto-del-propietario).

### Recuperación entre cuentas de Google

La API del piloto rechaza solicitudes y aprobaciones de transferencia a otro correo por defecto. Mi cuenta muestra esos controles únicamente si el servidor habilita la recuperación. El laboratorio conserva el ensayo con datos ficticios. El ingreso con el mismo Google y las invitaciones normales siguen disponibles. [Pruebas y alcance de cuentas](cuentas.md).

### Estado del entorno de ensayo en AWS

Las consultas del 17 y el 20 de diciembre de 2026 al perfil `personal` en `us-east-1` encontraron activa la pila `HomeGym-Simulador`. La lista de pilas de HomeGym no mostró `HomeGymAccounts` ni `HomeGymPhotoIamLab`, y la consulta de Cognito no devolvió pools con nombre HomeGym en esa región. El simulador público se verificó por separado. Las pruebas reales de autenticación y fotos quedan pendientes de un entorno de ensayo con un pool y un cliente de Google dedicados.

`HomeGymPilotWeb` permite preparar primero el origen HTTPS que usará Cognito. La síntesis crea un bucket exclusivo y una distribución con acceso de solo lectura al sitio, sin mezclar los artefactos con la demo pública. CloudFormation aceptó la plantilla en una validación sin despliegue. CI aprobó las 43 pruebas de infraestructura y el retorno OAuth simulado con la función de rutas en Chromium y WebKit, sin enviar el código ni el estado a S3. El despliegue y el inicio real siguen pendientes. [Preparación del origen del piloto](infra-e2.md#origen-https-independiente-del-piloto) · [Verificación en CI](https://github.com/rseguranot/HomeGym/actions/runs/50692079407/job/156421424160).

`pilot:publish` prepara un build temporal con los valores cotejados de Cognito y exige el bucket privado de la pila del piloto. El ensayo con destinos ficticios comprueba que se rechacen una cuenta ajena, otro origen y una huella incorrecta. El HTML se publica después de los recursos y la copia servida se coteja con el build. La publicación real queda para cuando existan ambas pilas y el origen verificado. [Publicación del frontend](infra-e2.md#preparar-y-publicar-el-frontend-del-piloto).

El 18 de diciembre de 2026 UTC, en `us-east-1`, `HomeGym-Simulador` seguía siendo la única pila activa con nombre HomeGym. Sus recursos desplegados son de CloudFront y S3. Las listas regionales devolvieron cero API HTTP y funciones con nombre HomeGym. Una consulta externa confirmó acceso a la demo y respuesta 404 en las rutas de fotos privadas, descarga Android y coach. La verificación de compilaciones desde el repositorio volvió a confirmar el aislamiento entre demo, Android, laboratorio, simulador y piloto.

### Baja de identidad en Cognito

En las pruebas de cuentas, la baja puede encolar el retiro de la identidad junto con el de los datos y las fotos. La cola bloquea reinscripciones con el mismo nombre mientras el retiro esté pendiente y revoca el identificador anterior. El ejecutor comprueba que el nombre aún corresponda al mismo usuario antes de intentar el borrado. Si se pierde la respuesta de Cognito, el trabajo queda pendiente de revisión sin repetir el borrado.

### Android y simulador 0.15.0 · código 15

La demo pública y la APK local de depuración incorporan la guía por fases de media sentadilla, el aviso opcional de fotos y el indicador de fin de escucha local. La APK validó las dos firmas y sus 164 recursos web frente a `dist`. Chromium y WebKit comprobaron la migración con las dos APK firmadas y conservaron el plan de Ana y el borrador de Juan. Quedan la instalación física, el micrófono y la entrega de avisos con el sistema fuera de la app. [Evidencia y reproducción](android-operacion.md#verificar-la-migración-a-0150).

Los paquetes del ejecutor y de la guardia de alta se construyen por separado. Las 458 pruebas de cuentas y el empaquetado local se completaron con datos ficticios. La nueva pila de ensayo sintetiza un pool y una tabla propios. Primero prepara la guardia con el ejecutor apagado. Después incorpora el trigger del pool y habilita la invocación manual del ejecutor sobre el mismo pool. Quedan la comprobación de permisos y el recorrido federado en AWS antes de habilitar la baja remota. [Documentación de cuentas](cuentas.md#baja-de-la-identidad-federada).

El ensayo con DynamoDB Local 3.3.2 verificó la baja transaccional con datos ficticios, las colas separadas de fotos y Cognito y la revocación tras reabrir el almacén. Dos ejecutores reclamaron la misma baja y el transporte simulado recibió un solo borrado. La comprobación se añadió a GitHub Actions con el paquete oficial y su suma fijada. [Verificación con DynamoDB Local](cuentas.md#verificación-con-dynamodb-local).

La regresión de arranque del simulador forma parte de los 86 casos que pasaron en Chromium y WebKit en CI. La corrección está publicada en CloudFront y pasó la prueba de arranque en Chromium contra esa URL. [Comprobación web](https://github.com/rseguranot/HomeGym/actions/runs/50196902539/job/154808147847). [Demo pública](https://d21tf1ky39nnuh.cloudfront.net/simulador/).

Android 16 instaló la actualización de prueba 0.14.0 a 0.15.0 y mantuvo la semana de Ana. El emulador verificó permiso, programación, retirada y persistencia de la desactivación tras reiniciar. Android 7 validó el archivo con el selector real y completó el reemplazo por ADB en modo avión. Mi perfil y Progreso conservaron la semana de tres sesiones. La prueba física permanece pendiente. [Evidencia de Android](android-operacion.md#ensayo-de-actualización-en-el-emulador-de-ci).

El ensayo aislado de Android 16 confirmó también la entrega en segundo plano del aviso dominical con texto genérico. Se adelantó el reloj del emulador para superar la ventana de la alarma. Al desactivar los avisos, desapareció la notificación y la preferencia siguió apagada al relanzar la app. Queda la comprobación física sin adelantar el reloj. [Entrega en Android 16](android-operacion.md#programar-y-retirar-avisos-en-android-16).

### Demo instalable sin conexión

La entrada `/instalar/` usa un worker limitado a esa ruta. La prueba en Chromium pasó contra CloudFront. Retomó un borrador desde una pestaña nueva sin red, comprobó que el worker conserva el HTML de su propia compilación durante una publicación y confirmó que el marco del simulador queda fuera de su ámbito. Se verificaron el manifiesto, el SHA-256 del HTML servido y las respuestas 404 de las rutas privadas. Falta verificar el icono de Inicio y la reapertura en un iPhone físico. [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/). [Procedimiento web e instalación](simulador.md#cloudfront).

Un segundo recorrido pasó en Chromium local y contra CloudFront. Con la red desactivada, Ana inicia y guarda un entrenamiento en pausa. Cierra la pestaña, abre de nuevo `/instalar/` y reanuda el entrenamiento todavía sin red. El ensayo usa la semana ficticia del simulador y desactiva el audio para comprobar la continuidad de la sesión. CI incluyó el recorrido en los 90 casos aprobados entre Chromium y WebKit. [Prueba de reapertura y reanudación](../tests/simulator/installable.spec.ts). [Ejecución de CI](https://github.com/rseguranot/HomeGym/actions/runs/50200478732/job/154820282395).

El recorrido ampliado pasó en Chromium local y contra CloudFront. Usa un reloj controlado y recupera la segunda serie, detenida en la tercera repetición, tras cerrar la pestaña y reabrir la demo sin red. Ana reanuda hasta la cuarta repetición y reinicia esa serie desde cero. Al cerrar, el resumen muestra 11 repeticiones guiadas y 9 registradas, incluida la corrección de la primera serie de 10 a 8. El ensayo usa datos ficticios y mantiene la red desactivada hasta guardar la valoración. [Prueba de continuidad sin red](../tests/simulator/installable.spec.ts).

La nueva verificación descargó 169 archivos de la copia vigente en CloudFront y recalculó la huella del inventario del service worker. Coincidieron el HTML inmutable, el manifiesto, los iconos y los recursos de la demo instalable. Las rutas de cuentas, fotos privadas, descarga Android y coach del laboratorio siguieron fuera del acceso público. [Verificador HTTPS](../scripts/verificar-instalable.mjs).

Chromium y WebKit verificaron la primera instalación durante una publicación parcial. Con el HTML nuevo y el worker anterior, un navegador que entra con red ve la compilación nueva y, al reabrir sin conexión, carga completa la compilación anterior. Una instalación posterior al cambio de worker abre la compilación nueva sin red. El ensayo genera ambas versiones con el script de publicación y usa datos ficticios. Sigue pendiente comprobar la reapertura desde el icono en un iPhone físico. [Ensayo de publicación](../tests/simulator/installable-release.spec.ts).

El 18 de diciembre de 2026 se publicó la compilación ficticia de `45e56da` con el perfil `personal` en CloudFront. Las tres entradas públicas y el worker coincidieron byte a byte con la compilación local. La verificación HTTPS comprobó los 169 recursos de la demo instalable, la privacidad del origen S3 y las respuestas 404 para las rutas privadas. En Chromium y WebKit pasaron los recorridos públicos de perfil, semana, entrenamiento, comidas, Progreso y vista directa. [Simulador público](https://d21tf1ky39nnuh.cloudfront.net/simulador/) · [Verificador](../scripts/verificar-simulador.mjs).

La publicación siguiente, `82215aa`, añadió la alternativa con silla estable. Se compararon las mismas cuatro entradas con la compilación local y se volvieron a verificar los 169 recursos de la instalación. En Chromium y WebKit se confirmó en HTTPS que Ana puede elegir la variante durante la media sentadilla. [Cómo probar la silla](entrenamiento-e3.md#ciclo-de-vida) · [Código publicado](https://github.com/rseguranot/HomeGym/commit/82215aa1886cedeafbe40eddc6d0c48d511624e8).

La compilación pública de `850553f` se publicó el 18 de diciembre. La vista directa, el simulador, la entrada instalable y su worker coincidieron byte a byte con los archivos locales. Se verificaron los 169 recursos de la instalación y las rutas privadas devolvieron 404. Chromium con perfil Pixel 7 y WebKit con perfil iPhone 14 pasaron las cuatro pruebas de reapertura sin red, incluida la recuperación de una serie pausada y la conservación de la corrección de repeticiones. El rechazo de cierres duplicados se comprobó en el laboratorio privado de cuentas. [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/) · [Prueba del laboratorio](../tests/accounts-mobile/sync.spec.ts) · [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/850553f).

La compilación pública `f3a3cbb` pasó otra vez la comparación de las tres entradas y el worker, la verificación de 169 recursos y las cuatro reaperturas sin red en los perfiles móviles. Los cierres en conflicto se compararon con datos ficticios en el laboratorio de cuentas en Chromium y WebKit. En la línea de tiempo aparecieron por separado el cierre local de dos minutos y el aceptado de diez, con el historial de cuenta intacto. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/f3a3cbb) · [Prueba del laboratorio](../tests/accounts-mobile/sync.spec.ts).

La compilación `305c94a` interrumpe la escucha cuando falla el guardado de entrenamiento. Pasaron 2.467 pruebas locales. Los recorridos con un fallo simulado de IndexedDB en Chromium y WebKit confirmaron en HTTPS que se detiene el reconocimiento y se apaga el indicador. Coincidieron las tres entradas públicas, el worker y los 169 recursos instalables. Queda comprobar la captura y el audio con un teléfono. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/305c94a) · [Procedimiento de entrenamiento](entrenamiento-e3.md#ciclo-de-vida).

La compilación `051435b` espera que el motor confirme el inicio de la escucha y cancela el intento a los 30 segundos. Chromium y WebKit comprobaron localmente y en CloudFront la espera, el vencimiento, la exclusión de confirmaciones tardías y la continuidad de los controles táctiles. Pasaron 231 pruebas focalizadas. Las tres entradas y el worker públicos coinciden con la compilación. Queda comprobar el micrófono y el sonido en los teléfonos. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/051435b) · [Recorrido de voz](../tests/e2e/player.spec.ts).

La transferencia de administración actualiza las ventanas abiertas del mismo navegador para los dos perfiles afectados. El recorrido de cuentas comprueba que se cierren los paneles que mostraban el rol anterior y que solo la nueva administración pueda invitar al volver a abrirlos. El ensayo usa cuentas ficticias. [Prueba de transferencia en varias ventanas](../tests/accounts-mobile/family.spec.ts).

CI terminó correctamente en `e25d92a`. El emulador Android 16 completó el ensayo de actualización y las verificaciones de avisos y reanudación sin conexión configuradas para la rama familiar. La compilación web posterior `5871037` añadió las fotos de piña y sandía sin hojas. Se cotejaron los 171 archivos instalables y se vieron las dos tarjetas de merienda en Chromium y WebKit contra CloudFront. [Emulador Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50312584737/job/155194363295) · [Revisión del catálogo](alimentacion-e4.md#revisión-visual-del-catálogo-vigente).

La compilación `826870e` conserva el acceso a las fichas, al registro y a compras al terminar de guardar porciones. Las pruebas comprobaron la espera con guardado demorado y la reactivación si el guardado termina o falla. Chromium y WebKit abrieron las fichas de las dos meriendas y decodificaron sus fotos en CloudFront. La demo instalable pasó el cotejo de 171 recursos. El recorrido local de pantalla compacta en WebKit agotó los 45 segundos al cerrar la última ficha en la primera ejecución y pasó al repetirlo por separado. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/826870e) · [Pruebas de porciones](../tests/food/preferences.test.tsx).

La copia Android de `826870e` se preparó para el ensayo desde 0.14.0 con la firma local de depuración. Sus 166 recursos coinciden con `dist`. Chromium y WebKit conservaron el borrador de Juan y la semana de Ana al migrar los recursos de ambas APK. La instalación física sigue pendiente. [Copia privada y huella](android-operacion.md#copia-de-depuración-con-el-guardado-de-porciones-corregido).

CI de `826870e` también terminó correctamente, incluido el ensayo de instalación y recuperación sin conexión en el emulador Android 16. [Ejecución de CI](https://github.com/rseguranot/HomeGym/actions/runs/50316788224).

El worker de `caf0964` rechaza un HTML inmutable recibido con estado 200 si cambia su huella. Chromium y WebKit comprobaron que una instalación nueva se detiene y que una actualización rechazada conserva la caché activa. La copia de CloudFront coincidió con las tres entradas, el worker y los 171 recursos locales. Pasaron seis recorridos públicos de reapertura con perfiles Pixel 7 e iPhone 14, incluidos el borrador y la sesión en pausa. Sigue pendiente abrir el icono sin red en un iPhone físico. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/caf0964) · [Ensayo de publicación](../tests/simulator/installable-release.spec.ts).

La prueba Android de recuperación sin red distingue el lunes del calendario de la fila de próximas sesiones cuando la semana abre en domingo de descanso. En `870f706`, Android 16 completó la actualización, retiró los avisos y recuperó la serie tras detener el proceso en modo avión. Chromium completó el recorrido por recarga sin red en la demo pública, y los 171 archivos instalables coincidieron con el inventario del worker. CI aprobó 2.507 pruebas unitarias y 110 del simulador en Chromium y WebKit. La comprobación física sigue pendiente. [Ensayo Android](android-operacion.md#recuperar-un-entrenamiento-sin-red-en-android-16) · [Ejecución de CI](https://github.com/rseguranot/HomeGym/actions/runs/50688778559).

`faf5c74` devuelve el control de lectura local cuando el motor se queda pendiente o pierde el aviso de fin. Chromium recuperó el resumen y completó un intento nuevo sin red sobre la demo de CloudFront. Las tres entradas, el worker y los 171 archivos instalables coincidieron con la publicación. La compilación web para Android también abrió el cuestionario en el ensayo de compatibilidad. Queda comprobar el audio instalado en teléfonos físicos. [Recorrido de lectura](../tests/simulator/lectura.spec.ts) · [Versión publicada](https://github.com/rseguranot/HomeGym/commit/faf5c74).

La copia Android de depuración de `faf5c74` reutiliza la firma de pruebas de 0.14.0 y verifica sus 166 recursos web frente a `dist`. Chromium conservó el borrador y el plan al migrar los recursos de las APK firmadas y comprobó la recuperación de la lectura después de un intento pendiente. [Copia y huella](android-operacion.md#copia-de-depuración-con-recuperación-de-la-lectura-local).

`9b69d60` mantiene la APK ya verificada si se pierde la conexión al regresar de Ajustes y retira la oferta cuando el anuncio devuelve 404. Pasaron las 65 pruebas focalizadas y Chromium reprodujo ambos resultados con los recursos Android y un puente simulado. CloudFront sirve las tres entradas y el worker de esa compilación con los 171 recursos comprobados. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/9b69d60) · [APK de depuración y huella](android-operacion.md#copia-de-depuración-con-reintento-de-instalación-sin-red).

`d53a793` comprueba la huella de cada recurso antes de activar la demo instalable. Chromium reprodujo que la versión anterior guardaba una hoja de estilos incorrecta recibida con HTTP 200. La nueva rechazó la instalación y conservó la caché activa durante una actualización fallida. Tras publicar, coincidieron las tres entradas, el worker y las 171 huellas individuales. [Cambio publicado](https://github.com/rseguranot/HomeGym/commit/d53a793) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

Chromium y WebKit aprobaron los seis recorridos de reapertura contra esa publicación. El verificador remoto también coteja cada huella con los bytes de CloudFront y rechaza una lista individual incorrecta aunque coincida la huella de compilación. [Pruebas sobre CloudFront](https://github.com/rseguranot/HomeGym/actions/runs/50697992262/job/156440134275).

En el emulador Android 16, `e6f5238` volvió a consultar el anuncio al regresar de Ajustes. Tras el fallo de red simulado conservó la verificación de la APK y abrió el instalador del sistema con el mismo comprobante. La versión instalada siguió en 0.14.0 hasta confirmar. La 0.15.0 conservó el plan ficticio de Ana y sus conteos de Progreso. También pasaron la retirada de avisos al relanzar y la recuperación del entrenamiento sin red. Queda pendiente repetir el recorrido en un teléfono físico. [Ejecución del emulador](https://github.com/rseguranot/HomeGym/actions/runs/50698607772/job/156442060433).

`fb2fe96` muestra el aviso de sincronización desde el propio dispositivo al guardar un cierre sin conexión. El recorrido familiar en Chromium y WebKit comprobó que el cierre se guarda sin enviarlo, que una respuesta perdida provoca un reintento con el mismo identificador y que el historial final conserva un solo cierre. La demo publicada coincidió con las tres entradas, el worker y las 171 huellas de la compilación. Esta revisión también pasó el reintento del instalador, la retirada de avisos y la recuperación de la sesión en Android 16. [Pruebas de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/50699003525/job/156443295072) · [Ejecución Android](https://github.com/rseguranot/HomeGym/actions/runs/50699003525/job/156443295089).

`eb91659` actualiza la línea de tiempo abierta al retomar Progreso. El laboratorio comprobó en Chromium y WebKit que un cierre sincronizado desde otro equipo aparece una sola vez, aun después de activar otra semana. En CloudFront coincidieron las tres entradas, el worker y las 171 huellas de la publicación. Pasaron las seis pruebas de reapertura sin red con los perfiles móviles de Chromium y WebKit. El ensayo de Android 16 de `f23f824` también terminó correctamente. [Cuentas en CI](https://github.com/rseguranot/HomeGym/actions/runs/50702155485/job/156453287008) · [Instalación web en CI](https://github.com/rseguranot/HomeGym/actions/runs/50702155485/job/156453286936) · [Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50701043525/job/156449759931).

`4b79187` actualiza el resumen semanal mientras Progreso sigue abierto. En el ensayo del domingo, otro navegador sincronizó el último entrenamiento. Incluso con un fallo de la consulta general de la cuenta, el resumen visible y el texto enviado a síntesis pasaron de dos a tres cierres y conservaron el total de comidas. La demo en CloudFront coincide con las tres entradas, el worker y las 171 huellas de la nueva compilación. La revisión Android anterior de `eb91659` superó el instalador, la retirada de avisos y la recuperación de una serie sin red. [Semana familiar en CI](https://github.com/rseguranot/HomeGym/actions/runs/50703189195/job/156456566680) · [Android 16](https://github.com/rseguranot/HomeGym/actions/runs/50702155485/job/156453287138).

La misma revisión pasó las 24 pruebas del laboratorio en Chromium y WebKit en CI. La copia local de Android reutiliza el certificado de depuración de 0.14.0, incorpora el evento nativo y pasó la migración de recursos en Chromium. [Pruebas del laboratorio](https://github.com/rseguranot/HomeGym/actions/runs/50699003525/job/156443295072) · [Copia de Android y huella](android-operacion.md#copia-de-depuración-con-reanudación-nativa).

La copia privada de Android 0.15.0 compilada desde `a3c529c` pasó la migración de los recursos de las APK firmadas en Chromium y WebKit. Se comprobaron el certificado compartido con 0.14.0, las firmas v2 y v3 y los 166 archivos de la compilación. La copia queda lista para validar el instalador, la reanudación sin red y la persistencia en un teléfono físico. [Copia, huella y pasos](android-operacion.md#copia-de-depuración-de-a3c529c).

El recorrido de fotos une la salida, la exportación, el reingreso con el mismo Google y la baja en el piloto simulado. Al reingresar con una invitación nueva se conservan el perfil y la foto original. La baja corta el acceso incluso con el token anterior, y el limpiador retira solo el objeto de ese titular. El ensayo usa identidad firmada de prueba y almacenamiento en memoria. La comprobación con Google, Cognito y S3 sigue pendiente en el piloto aislado. [Ensayo y verificación pendiente](piloto-fotos.md#verificación).

Alimentación conserva el menú y la despensa más recientes cuando otra pestaña termina de sincronizar entre el envío y la recepción de una consulta. Se usa esa copia solo si sigue perteneciendo al mismo perfil, hogar y plan semanal, y conserva su revisión para el siguiente guardado. El ensayo comprueba el plato, la compra y la edición posterior, así como el rechazo si la copia corresponde a la semana siguiente o si la cuenta se da de baja durante la lectura. Queda repetir la sincronización en el piloto con dos teléfonos. [Prueba de concurrencia del menú](../tests/integration/account-food.test.ts).

La compilación `1bf1bfb` pasó 300 pruebas focalizadas y 18 recorridos de simulador y laboratorio entre Chromium y WebKit. Tras publicar en CloudFront se cotejaron las tres entradas, el worker y 171 huellas de recursos. El ensayo entre pestañas usa cuentas ficticias del laboratorio. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/1bf1bfb) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

El diario de cuentas conserva la revisión del servidor en la copia sin conexión. Si una respuesta anterior llega después de que otra pestaña guarde una corrección, conserva el registro actualizado para abrirlo y para preparar la próxima edición. Una lectura que empezó antes de la baja se descarta incluso si la copia ya volvió a cargarse. Las copias antiguas siguen disponibles para consulta sin red y adoptan la revisión del servidor cuando se vuelve a conectar. La [cola de comidas nuevas](#diario-de-cuentas-sin-conexión) permite continuar sin red en el laboratorio. Falta comprobarla en teléfonos. [Pruebas de concurrencia y compatibilidad](../tests/integration/account-diary.test.ts).

La revisión `d0ad5ae` pasó 518 pruebas focalizadas y 14 recorridos del simulador y del laboratorio familiar entre Chromium y WebKit. La compilación web para Android abrió el cuestionario con API antiguas simuladas. En CloudFront se cotejaron las tres entradas, el worker y 171 huellas. Sigue pendiente la instalación y la recuperación en teléfonos físicos. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/d0ad5ae) · [Verificación de CI](https://github.com/rseguranot/HomeGym/actions/runs/50709041249).

La compilación de la APK de verificación falló en una ejecución anterior porque Maven Central respondió HTTP 429 al resolver dependencias de Gradle. Las dos tareas Android pueden reutilizar la caché de módulos públicos de Gradle. Su clave incluye la plataforma, los archivos de configuración de Gradle y el `package-lock.json`. Las APK y los certificados de ensayo quedan fuera de las rutas de caché, y cada ejecución conserva sus comprobaciones de compilación e instalación. [Fallo de descarga](https://github.com/rseguranot/HomeGym/actions/runs/50708229733/job/156472578274) · [Caché de dependencias de Gradle](https://docs.gradle.org/current/userguide/dependency_caching.html#sec:ephemeral-ci-cache).

La primera ejecución con esa configuración compiló la APK de depuración y guardó una entrada de módulos de Gradle al completar las pruebas. La ejecución siguiente restauró esa misma entrada y completó la compilación, la comprobación de firma y permisos, y los ensayos web del mismo trabajo de CI. [Primera compilación y guardado de caché](https://github.com/rseguranot/HomeGym/actions/runs/50709492425/job/156476505586) · [Restauración y compilación](https://github.com/rseguranot/HomeGym/actions/runs/50710835751/job/156480709445).

La copia privada de Android basada en `d0ad5ae` incorpora las correcciones de Alimentación y del diario. Se verificaron la firma compartida con la 0.14.0, los 166 recursos de la compilación y la migración del borrador y del plan en Chromium y WebKit. Queda probar la APK en un teléfono físico. [Copia, huella y pasos](android-operacion.md#copia-de-depuración-de-d0ad5ae).

El ensayo de migración con los recursos extraídos de las APK firmadas de 0.14.0 y 0.15.0 comprobó en Chromium y WebKit que el desayuno registrado antes de actualizar sigue en el diario. Después de corregirlo de 250 a 275 kcal, una recarga mostró un solo registro con el título corregido y el mismo total de comidas de la semana. Queda repetir la instalación y la comprobación del diario en un teléfono físico. [Ensayo de migración](android-operacion.md#verificar-la-migración-a-0150).

El formulario de comidas conserva lo escrito al recuperar la conexión si la copia en línea corresponde al mismo titular, hogar, plan y revisiones de menú y diario. Para confirmar una revisión abierta sin red se vuelve al borrador con «Volver a editar» y se comprueba de nuevo con «Revisar comida». Si la copia cambió en otro equipo, la ficha indica que se abra de nuevo y mantiene bloqueada la confirmación. Para las comidas nuevas ya se admite [confirmar sin conexión](#diario-de-cuentas-sin-conexión). Queda el ensayo en dos teléfonos. [Pruebas del editor y la conexión](../tests/food/preferences.test.tsx).

La revisión `069bddd` pasó 520 pruebas focalizadas, los recorridos del simulador y la semana familiar en Chromium y WebKit. En el laboratorio se interrumpieron las consultas del diario. La corrección se mantuvo en el formulario y solo se guardó después de reconectar y revisar de nuevo. La compilación web de Android pasó el arranque con API antiguas simuladas. Las tres entradas, el worker y 171 huellas coincidieron en CloudFront. [Recorrido familiar](../tests/accounts-mobile/family-week.spec.ts) · [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/069bddd).

Si se pierde la respuesta de un guardado del diario, HomeGym consulta el estado del servidor antes de dar el cambio por hecho. Solo reconoce la corrección si coincide con el registro confirmado, o la eliminación si el registro ya está ausente. La comprobación no repite la escritura. Si encuentra otra corrección o se pierde el acceso, deja el cambio sin confirmar en la interfaz. [Pruebas del diario](../tests/integration/account-diary.test.ts).

En `d6222ef`, la semana familiar en Chromium y WebKit dejó que el servidor guardara una corrección y cortó su respuesta. La pantalla recuperó la comida corregida mediante una consulta. El servidor recibió un solo guardado y avanzó una sola revisión. Pasaron 524 pruebas focalizadas, los recorridos del simulador y el arranque de la compilación web de Android con API antiguas simuladas. En CloudFront coincidieron las tres entradas, el worker y las 171 huellas. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/d6222ef) · [Prueba familiar](../tests/accounts-mobile/family-week.spec.ts).

El ensayo Android coteja la APK instalada antes y después de actualizar. Usa las mismas comprobaciones de ruta, estabilidad de la instalación y SHA-256 que la herramienta del teléfono. Pasaron ocho casos sintéticos y el emulador confirmó ambas huellas en la migración de 0.14.0 a 0.15.0 con copias firmadas de ensayo. También conservó el plan de Ana y permitió reanudar una serie sin red. Queda el cotejo en un teléfono físico. [Ejecución de Android](https://github.com/rseguranot/HomeGym/actions/runs/50712552630/job/156486111687) · [Comprobación de la APK instalada](android-operacion.md#comprobar-qué-apk-quedó-instalada-en-el-teléfono).

La copia privada de Android de `d6222ef` conserva el certificado de 0.14.0. La migración de sus recursos firmados mantuvo el plan, el borrador y el desayuno, y permitió corregir ese registro sin duplicarlo. Sigue pendiente cotejar esta copia en un teléfono físico. [Copia, huella y pasos](android-operacion.md#copia-de-depuración-de-d6222ef) · [Ensayo del emulador con el nuevo cotejo](https://github.com/rseguranot/HomeGym/actions/runs/50712552630/job/156486111687).

Al volver a la app, Compras del hogar oculta la lista conjunta que quedó abierta mientras consulta los permisos vigentes. Si otra persona retiró su autorización, la lista sigue oculta incluso si el menú personal aún se está actualizando. El ensayo retrasa esas respuestas en un navegador y retira el permiso en el otro. Falta repetirlo entre teléfonos del piloto. [Recorrido familiar de compras](../tests/accounts-mobile/family-week.spec.ts).

La revisión `ee7c07a` pasó 276 pruebas focalizadas y 18 recorridos del simulador y del laboratorio familiar entre Chromium y WebKit. La compilación web de Android pasó el arranque con API antiguas simuladas. En CloudFront coincidieron las tres entradas, el worker y 171 huellas. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/ee7c07a) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

Cuando se pierde la respuesta al confirmar o retirar un permiso de Compras del hogar, la app vuelve a consultar el permiso del titular sin reenviar el cambio. La confirmación exige que coincidan el permiso completo y la revisión esperada. Si la consulta no coincide, la lista anterior queda oculta y se pide actualizar antes de confirmar otra vez. [Ensayo familiar de compras](../tests/accounts-mobile/family-week.spec.ts).

En `7ce1217` el laboratorio cortó la respuesta del servidor después de autorizar y después de retirar el permiso. Chromium y WebKit comprobaron ambos resultados con una sola escritura por cambio. Pasaron 276 pruebas focalizadas, 18 recorridos de navegador y el arranque web de Android con API antiguas simuladas. Se cotejaron las tres entradas, el worker y las 171 huellas de CloudFront. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/7ce1217) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

Alimentación vuelve a consultar el menú y el diario si la red regresa mientras sigue pendiente una lectura anterior. Una prueba con respuestas controladas reproduce la pérdida del evento de conexión y exige una sola consulta nueva de cada recurso, incluso con eventos repetidos. Los resultados de la consulta anterior se descartan durante esa recuperación para preservar el estado del editor.

La revisión `794ed6a` pasó 683 pruebas focalizadas, la comprobación de tipos, 18 recorridos en Chromium y WebKit y el arranque web con API antiguas de Android simuladas. CloudFront sirve las tres entradas y el worker de esa compilación, con 171 huellas cotejadas. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/794ed6a) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

Al volver la conexión, la primera consulta de Progreso puede terminar antes de que se sincronice el entrenamiento guardado en ese equipo. Cuando el servidor confirma un cierre, el cliente actualiza la línea de tiempo, el resumen semanal y el archivo abierto del mismo perfil. La prueba retrasa la escritura para reproducir ese orden, mantiene abierta la línea de tiempo y comprueba que llegue un solo cierre. [Recorrido de sincronización](../tests/accounts-mobile/sync.spec.ts).

En `a888983` pasaron 918 pruebas focalizadas, la comprobación de tipos, el aislamiento de las compilaciones y cuatro recorridos de sincronización y semana familiar en Chromium y WebKit. Las tres entradas, el worker y las 171 huellas de la demo pública se cotejaron con la compilación. Queda repetir la recuperación en un teléfono físico. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/a888983) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

«Escuchar pregunta» incluye la bienvenida del coach, las opciones visibles y el aviso de que se puede omitir un paso opcional. La revisión `0179b3d` conserva las alternativas de motivación que faltaban en la primera compilación. Pasaron 684 pruebas focalizadas y 24 recorridos en Chromium y WebKit. Ambos motores probaron la guía sin red con una voz simulada. CloudFront sirve las tres entradas y el worker corregidos, con 171 huellas verificadas. La APK de depuración nueva conserva el certificado de 0.14.0. Falta oír la voz del dispositivo y probar la instalación móvil. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/0179b3d) · [Copia de Android](android-operacion.md#copia-de-depuración-con-la-guía-del-cuestionario).

El publicador del piloto comprueba la función de retorno de Google en la distribución, la caché desactivada, el acceso firmado a S3 y las cabeceras de privacidad antes de subir archivos. Los ensayos con respuestas ficticias rechazan diferencias de configuración. La consulta de solo lectura con el perfil `personal` en `us-east-1` confirmó que `HomeGymPilotWeb` y `HomeGymAccounts` todavía no existen. Quedan pendientes la comprobación sobre las pilas desplegadas y las pruebas con Google real. [Verificación previa del frontend](infra-e2.md#preparar-y-publicar-el-frontend-del-piloto).

Pasaron 87 pruebas focalizadas, 45 de infraestructura, la comprobación de tipos y OAuth simulado en Chromium y WebKit. Se cotejaron las tres entradas, el worker y 171 huellas de la demo pública. El ensayo Android de `794ed6a` también verificó los SHA-256 de ambas APK instaladas y la reanudación sin red. [Revisión del publicador](https://github.com/rseguranot/HomeGym/commit/163bd52) · [Ensayo de Android](https://github.com/rseguranot/HomeGym/actions/runs/50714444226/job/156492223243).

La galería privada vuelve a comprobar las fechas al retomar la app. Mientras consulta, oculta las fotos y libera las URLs temporales. La comparación conserva solo fechas vigentes, también si el titular eliminó una foto desde otro navegador. [Verificación de fotos](piloto-fotos.md#verificación).

En `e4c4b89` pasaron 300 pruebas focalizadas, la comprobación de tipos y el aislamiento de compilaciones. Chromium y WebKit comprobaron el borrado entre sesiones con identidad sintética, incluida la revocación de la vista previa en la galería abierta. Las tres entradas y el worker de CloudFront coincidieron con la compilación y se cotejaron 171 huellas. Quedan la cámara en dispositivos físicos y el ensayo con Cognito y S3 en el piloto. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/e4c4b89) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

Actividad familiar vuelve a consultar el tablón cuando se retoma la app. Oculta los datos anteriores hasta recibir la respuesta vigente. Si hay una reacción en curso, espera su resultado y vuelve a leer la actividad sin reenviar el apoyo. La ficha A presenta las cifras autorizadas junto a la actividad. [Recorrido del tablón](../tests/accounts-mobile/board.spec.ts) · [Bocetos](pantallas.md#métricas-en-actividad-familiar).

En `cdfa4a2` pasaron 656 pruebas focalizadas y la comprobación de tipos. La semana familiar pasó en Chromium y WebKit. En la primera ejecución conjunta se agotó el tiempo al navegar al laboratorio de Chromium. El recorrido aislado del tablón pasó en ambos motores y verificó que, cuando Eva sale, su ficha desaparece del tablón abierto del administrador. Las tres entradas, el worker y 171 huellas de la demo pública coincidieron con la compilación. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/cdfa4a2) · [Demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

El ensayo Android amplía la recuperación sin red con la salida al lanzador mientras avanza la segunda serie. Verifica que se vuelva al mismo proceso y la misma página y que el conteo quede pausado hasta una acción explícita. El arnés rechaza un intento en que Inicio no cambie la actividad o Android reinicie el proceso. [Verificación de Android](android-operacion.md#recuperar-un-entrenamiento-sin-red-en-android-16).

En `ec2aec8` pasaron 239 pruebas focalizadas de entrenamiento, 11 comprobaciones del arnés, la comprobación de tipos y ocho recorridos de navegador en Chromium y WebKit. Se cotejaron las tres entradas, el worker y las 171 huellas de CloudFront. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/ec2aec8) · [Ejecución en el emulador](https://github.com/rseguranot/HomeGym/actions/runs/50815552111/job/156824489000).

El emulador Android 16 confirmó que Inicio del sistema detiene la serie sin red y que el mismo reproductor vuelve en pausa con el conteo conservado. La actualización cotejó ambas APK instaladas y el cierre conservó 11 repeticiones guiadas y nueve registradas. Queda repetirlo en un teléfono físico. [Resultado de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50815552111/job/156824489000).

Si se pierde la respuesta de un apoyo en Actividad familiar, HomeGym consulta el tablón vigente y solo confirma la reacción si coincide con el integrante, el objetivo y el tipo de apoyo. El recorrido del laboratorio deja que el servidor guarde el aplauso, interrumpe la respuesta y comprueba que el navegador recupere la reacción con un solo envío. [Recorrido del tablón](../tests/accounts-mobile/board.spec.ts).

La revisión `cdd4fda` pasó la prueba del aplauso en Chromium y WebKit, las 12 comprobaciones de interfaz del tablón y la comprobación de tipos. El recorrido familiar completo pasó en WebKit y en una ejecución aislada de Chromium. La primera ejecución conjunta de Chromium agotó el tiempo durante la prueba del último cupo. El cotejo de la demo de CloudFront confirmó 171 huellas, la separación de las rutas privadas y los recorridos de navegador en Chromium y WebKit. El tablón con cuentas se probó en el laboratorio ficticio. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/cdd4fda) · [GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50819349682) · [Demo pública](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

La ejecución Android de `cdd4fda` también pasó en API 36. Confirmó la retirada de avisos y la conservación del permiso después de relanzar. En el entrenamiento sin red, el mismo reproductor volvió en pausa tras Inicio y conservó el conteo hasta reanudar. [Ejecución de Android](https://github.com/rseguranot/HomeGym/actions/runs/50819349682/job/156837540251).

La revisión `76c2e2c` añadió un tramo con reloj normal al ensayo de entrega de avisos. Pasaron las 121 pruebas de recordatorios y las siete del arnés de avisos. Los 176 archivos de la compilación web coincidieron con la compilación publicada. Chromium y WebKit cotejaron la demo con 171 huellas en CloudFront. El primer intento en el AVD quedó detenido antes del tramo nuevo porque el ensayo con salto de hora esperaba una alarma y encontró tres. `382bf71` permite ejecutar el tramo de reloj normal después de retirar los avisos habituales, sin pasar por la entrega con el reloj adelantado. [Primer intento de entrega](https://github.com/rseguranot/HomeGym/actions/runs/50821265230/job/156844146039) · [Repetición con reloj normal](https://github.com/rseguranot/HomeGym/actions/runs/50823852474/job/156853116190).

El ensayo general de Android de `76c2e2c` confirmó que las tres alarmas se retiraron al desactivar los avisos y que la preferencia permaneció apagada tras relanzar. El ensayo de salto ahora selecciona el único aviso dominical de las 17:00 con la zona del emulador y acepta otras alarmas de la semana hasta la desactivación. La comprobación focalizada cubre estados ambiguos y muestras incompletas de AlarmManager. [Resultado general de Android](https://github.com/rseguranot/HomeGym/actions/runs/50821264911/job/156844146333).

La repetición en `382bf71` confirmó la entrega con reloj normal en Android 16 sin red. Después de retirar las tres alarmas habituales y dejar el lanzador en primer plano, observó un aviso genérico activo y la desaparición de la alarma sintética de la cola. También verificó las dos APK instaladas y la conservación del plan de Ana. Quedan el sonido y la entrega con pantalla bloqueada en un teléfono. Ocho pruebas focalizadas cubren el arnés, y Chromium y WebKit volvieron a verificar las 171 huellas de la demo pública. [Resultado con reloj normal](https://github.com/rseguranot/HomeGym/actions/runs/50823852474/job/156853116190) · [Ajuste del ensayo dominical](https://github.com/rseguranot/HomeGym/commit/9eda186).

Antes de publicar el frontend privado, el publicador coteja el dominio, el pool y el cliente de Cognito desplegados. Las pruebas ficticias comprueban que un segundo proveedor, un flujo OAuth adicional, un retorno inesperado o un cliente con secreto detienen la publicación. La consulta de solo lectura con el perfil `personal` encontró activa únicamente la pila del simulador de HomeGym en `us-east-1`. Quedan el despliegue del piloto aislado y el canje con Google real. [Comprobación del frontend](infra-e2.md#preparar-y-publicar-el-frontend-del-piloto).

Pasaron 109 pruebas focalizadas y 45 de infraestructura. La ejecución real del publicador, en modo de solo lectura, se detuvo al faltar `HomeGymAccounts`. El recorrido con OAuth ficticio pasó en Chromium y WebKit, incluidos PKCE, invitación y aislamiento del historial. Ambos navegadores completaron también los recorridos de la demo pública. El verificador cotejó las 171 huellas de la demo y el bloqueo del acceso directo al bucket. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/59f0e79) · [Demo pública](https://d21tf1ky39nnuh.cloudfront.net/instalar/).

El publicador verifica además que API Gateway, su integración y la Lambda de cuentas pertenezcan a la pila del piloto. Las pruebas ficticias confirman que una ruta extra, una tabla ajena, un origen adicional o una función configurada para admitir adolescentes o recuperación cruzada detienen la publicación. La descarga opcional de Android sigue admitida por la misma integración. Falta ejecutar estas comprobaciones sobre el piloto aislado desplegado. [Comprobación del frontend](infra-e2.md#preparar-y-publicar-el-frontend-del-piloto).

Mis recordatorios comprueba el estado de la cuenta si se pierde la respuesta de un guardado. Exige la revisión esperada y todos los horarios antes de cerrar el formulario y aplicar el permiso local de Android. Un horario distinto, otra revisión o un cambio de titular dejan la operación sin confirmar y conservan el borrador abierto mientras siga en la misma sesión. El ensayo de la semana siguiente corta la respuesta después de que el servidor confirme el desayuno y exige una sola escritura. [Recorrido del laboratorio](../tests/accounts-mobile/next-week.spec.ts) · [Pruebas de avisos](../tests/ui/native-reminders.test.tsx).

En `28aa9f1` pasaron 135 pruebas focalizadas, la comprobación de tipos y los recorridos del laboratorio en Chromium y WebKit. Se cotejaron los 171 recursos de la demo en CloudFront, las tres entradas y el worker. La confirmación con cuentas se probó con datos ficticios. Queda repetirla en un teléfono del piloto. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/28aa9f1) · [Demo pública](https://d21tf1ky39nnuh.cloudfront.net/instalar/) · [GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50830075991).

Mis recordatorios vuelve a leer los horarios al recuperar la red con la app abierta. Cancela la consulta anterior si seguía pendiente, comparte la nueva consulta entre los eventos repetidos y conserva la revisión del borrador abierto. La prueba del laboratorio corta la red de un navegador, cambia los horarios en una sesión independiente y comprueba el nuevo desayuno al reconectar. La prueba de interfaz verifica que una respuesta anterior tardía no vuelva a programar avisos. [Recorrido del laboratorio](../tests/accounts-mobile/next-week.spec.ts) · [Prueba de avisos](../tests/ui/native-reminders.test.tsx).

En `214a08c` pasaron 136 pruebas focalizadas, la comprobación de tipos y los recorridos completos de Chromium y WebKit. La primera ejecución había conservado en el segundo equipo una expectativa del horario anterior. La repetición comprobó que ambos equipos mostraran el horario de las 08:50 y el retiro del aviso de entrenamiento. La demo sin contraseña se publicó en CloudFront y se cotejaron las tres entradas, el worker y 171 archivos. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/214a08c) · [Verificación en CI](https://github.com/rseguranot/HomeGym/actions/runs/50831613835).

Al volver la red se verifican también las fechas de fotos y la bitácora antes de programar avisos opcionales del titular. En la prueba de interfaz con el adaptador de Android, una foto, un peso y una medida registrados mientras una lectura seguía pendiente retiraron sus tres avisos. La respuesta anterior llegó tarde y el cierre semanal permaneció programado. [Prueba de conciliación](../tests/ui/photo-reminders.test.tsx).

En `9fe87d1` pasaron 137 pruebas focalizadas y la comprobación de tipos. La demo pública sin contraseña pasó en Chromium y WebKit. Se cotejaron las 171 huellas del precaché y coincidieron byte a byte las tres entradas y el worker publicado en CloudFront. El ensayo de avisos usó el adaptador de Android con el plugin de notificaciones simulado. Queda validar la reconexión en dispositivos físicos. [Revisión publicada](https://github.com/rseguranot/HomeGym/commit/9fe87d1) · [Demo pública](https://d21tf1ky39nnuh.cloudfront.net/instalar/) · [GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50832305167).

La ejecución de `28aa9f1` en Android 16 cotejó las APK firmadas 0.14.0 y 0.15.0 con las instaladas, rechazó el SHA-256 incorrecto en el selector y confirmó que cancelar conserva la versión anterior. Después de actualizar, verificó el retiro de alarmas tras relanzar y la reanudación sin red con el total corregido. El ensayo ejercita el canal ficticio en emulador. [Resultado Android](https://github.com/rseguranot/HomeGym/actions/runs/50830075991/job/156874710009).

### Salida familiar y recuperación al reconectar

En el [ensayo de la semana familiar](../tests/accounts-mobile/family-week.spec.ts), Eva sale del hogar Sur desde «Mi perfil». Pierde el acceso al diario y libera el cupo. El enlace anterior se rechaza y una invitación nueva recupera el mismo perfil y el plan sin repetir el cuestionario.

Si vuelve la red con una consulta pendiente, la aplicación vuelve a comprobar el acceso y descarta la respuesta anterior. En la [prueba de permisos](../tests/accounts-mobile/family.spec.ts) la salida desde otro equipo retira la vista familiar. El resumen, las semanas anteriores y la línea de tiempo también descartan lecturas anteriores a la reconexión o al último cierre confirmado. La [prueba con dos navegadores](../tests/accounts-mobile/sync.spec.ts) verifica que el entrenamiento se cuente una sola vez en su semana original.

En `25bac1c` pasaron 2.642 pruebas de Vitest y la comprobación de tipos. En Chromium y WebKit se completaron [24 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/52892432167/job/163747428135) y [52 de la aplicación y 114 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/52892432167/job/163747428508). Se verificó la separación entre demo, laboratorio y piloto. Tras publicar en CloudFront se cotejaron las tres entradas, el service worker y las 171 huellas del precaché. Chromium pasó los tres recorridos de la demo instalable publicada.

El [emulador de Android 16](https://github.com/rseguranot/HomeGym/actions/runs/52892432167/job/163747427746) completó la actualización de prueba y confirmó que al reabrir la app seguían retiradas las alarmas. Sin red, la segunda serie conservó sus tres repeticiones al pasar a Inicio. También se comprobó la reanudación, el reinicio de la serie y la corrección del total.

Para repetir en otro equipo, ejecutar `npm.cmd run test:accounts`. Si Windows bloquea WebKit, se puede ejecutar `npm.cmd run test:accounts -- --project=Chromium` y contrastar WebKit en el flujo de Linux de GitHub Actions. Falta repetir la [aceptación en teléfonos físicos](alcance-funcional.md#ensayo-familiar-de-una-semana-y-la-siguiente) con Google en el piloto aislado. La demo pública sigue sin cuentas reales.

### Fichas, saldos y horarios

El 31 de diciembre de 2026 se eligieron e integraron las tres vistas. El [inventario privado](medios-e1.sha256) conserva las referencias de los nueve bocetos.

- [Actividad familiar A](pantallas.md#métricas-en-actividad-familiar) reúne el hogar, la actividad, las medallas y las cuatro cifras autorizadas en la ficha de cada integrante. La ficha adolescente omite toda referencia al peso. En la demo solo Luis muestra cifras de ejemplo.
- [Presupuesto C](pantallas.md#selector-de-familias-del-presupuesto-del-coach) permite comparar los saldos sin abrir cada familia. Solo la cuenta propietaria del laboratorio puede seleccionar la fila y editar límites ficticios. El formulario descarta el importe del grupo anterior al cambiar de fila. La disponibilidad del coach sigue ligada al grupo del titular.
- [Silencio B](pantallas.md#horas-de-silencio-en-mis-recordatorios) resume el horario en una fila desplegable. La primera activación propone 10:00 PM – 7:00 AM. Se aplica al guardar y admite el cruce de medianoche. La aplicación usa AM/PM en el cuestionario, la agenda, los avisos y las respuestas sobre horarios. Los valores internos conservan la hora local en `HH:mm` para evitar migrar planes o modificar las alarmas existentes.

Las reconexiones sucesivas vuelven a comprobar permisos, historial y preferencias. Si la conexión se pierde de nuevo, una lectura pendiente del ciclo anterior deja de bloquear la actualización. Para reproducir, ejecutar `npm.cmd test`, `npm.cmd run test:simulator` y `npm.cmd run test:accounts`. El [recorrido del propietario](../src/coach/README.md#probar-el-presupuesto-del-propietario) utiliza únicamente el laboratorio local.

En [36f1ee5](https://github.com/rseguranot/HomeGym/commit/36f1ee5) pasaron los tipos y las 2.647 pruebas de Vitest. En Chromium y WebKit pasaron [52 recorridos de la aplicación y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/52899546836/job/163770712341) y [24 de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/52899546836/job/163770711942). El ensayo del presupuesto redujo el límite de Ceibas y comprobó que Robles mantuvo el suyo. El ensayo de avisos simuló la pérdida de respuesta al guardar, reconectó y recuperó el silencio en otro navegador. La actualización web desde 0.14.0 conservó la hora de la tarde y el ajuste del lunes en ambos motores.

CloudFront sirve la demo sin credenciales. Coincidieron las tres entradas, el archivo `instalar/sw.js` y las 171 huellas del precaché. Pasaron [seis recorridos públicos de instalación](https://github.com/rseguranot/HomeGym/actions/runs/52899546836/job/163770712153). En una comprobación adicional en vivo, WebKit agotó una vez el tiempo de espera para «Peso semanal». El caso pasó tres veces por separado y los 12 recorridos de Familia y avisos pasaron al repetirlos en serie. Las [capturas de las tres vistas](pantallas.md#capturas-de-las-decisiones-implementadas) y el resto del inventario se verificaron contra S3 privado, 46 archivos en total.

El primer ensayo Android abrió los minutos al tocar el centro del nuevo reloj. En [e3c892b](https://github.com/rseguranot/HomeGym/commit/e3c892b) se corrigió el guion para localizar la hora y distinguir el selector de 12 horas del reloj nativo anterior. Para probar los cuatro árboles de accesibilidad sin instalar la APK, ejecutar `pwsh -NoProfile -File scripts/probar-reloj-android.ps1`. La aplicación publicada mantiene el código de `36f1ee5`.

El [emulador Android 16](https://github.com/rseguranot/HomeGym/actions/runs/52900870046/job/163775058366) actualizó las APK de ensayo de 0.14.0 a 0.15.0 sobre el mismo perfil tras un fallo de red simulado. Se registraron dos alarmas, se retiraron al desactivar los avisos y siguieron retiradas al reabrir. Sin conexión, la segunda serie conservó tres repeticiones y permitió reanudar, reiniciar y corregir el total. La prueba en teléfonos físicos sigue pendiente.

## Diario de cuentas sin conexión

El 31 de diciembre se incorporó al laboratorio la [confirmación de comidas nuevas sin red](alimentacion-e4.md#confirmar-una-comida-sin-conexión). La aplicación conserva cada alta revisada en el dispositivo del titular. Para evitar duplicados al perder la respuesta, comprueba el diario antes de reenviar. Si cambia el registro en otro equipo o el menú deja de corresponder al plan, separa la copia local del total y detiene los envíos posteriores. Así, descartar una copia no da permiso para enviar otra con una revisión distinta. El archivo del historial incluye los pendientes del titular sin modificar la cola.

La prueba [E7](../tests/accounts-mobile/family-week.spec.ts) pasó en Chromium y WebKit con dos navegadores de una misma cuenta. Al descartar el desayuno pendiente se conservó el de la otra sesión. En otra cuenta, el desayuno del jueves se sincronizó una sola vez al recuperar la red y el historial de la semana mantuvo dos comidas. También pasaron las 2.657 pruebas de Vitest, la comprobación de tipos y el aislamiento de compilaciones. Para repetir solo E7, en PowerShell ejecutar `$env:HG_ACCOUNTS_E7_ONLY='1'` y `npm.cmd run test:accounts`. Al terminar, ejecutar `Remove-Item Env:HG_ACCOUNTS_E7_ONLY`.

Una comida que todavía no se ha enviado admite corrección y eliminación local. La corrección sustituye el pendiente. El borrado ajusta el orden de los pendientes posteriores para que no salten una revisión al enviarse. Si cambia la lista en otra pestaña, se invalida la revisión anterior. Antes del primer intento de envío se marca la copia como enviada o en curso. Si se pierde la respuesta, la aplicación debe consultar la cuenta antes de dar por sentado que la comida solo existe en este equipo.

Con la edición local pasaron las 2.659 pruebas de Vitest, los tipos y la separación entre las seis compilaciones. En Chromium y WebKit, E7 retiró un desayuno sin enviar y corrigió otro de 300 a 310 kcal. Al reconectar se hizo una sola escritura. El resumen de esa semana conservó dos comidas y 585 kcal estimadas.

En [68e3d9a](https://github.com/rseguranot/HomeGym/commit/68e3d9a) pasaron [52 recorridos de la aplicación y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/52904423931/job/163786695889). Los [24 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/52904423931/job/163786695851) pasaron tanto en Windows como en Linux, con Chromium y WebKit. La [demo instalable publicada](https://github.com/rseguranot/HomeGym/actions/runs/52904423931/job/163786695935) superó seis pruebas. Los cambios de sincronización se prueban en el laboratorio.

Dos ensayos locales adicionales usaron el servidor en memoria y una base IndexedDB simulada con perfiles ficticios.

- Al compartir dos titulares la misma base, cada descarga incluyó únicamente su comida pendiente. Un cambio de sesión o de hogar invalidó la vista anterior. La baja de un perfil conservó el pendiente del otro, que se sincronizó al volver la red.
- Se confirmaron sin red los 35 turnos de una semana. Se interrumpió la respuesta tras cada cuarta escritura y se mantuvo el corte durante la consulta de verificación. Tras cada uno de los ocho cortes se reabrió el diario sin conexión y se cotejó la suma de comidas sincronizadas y pendientes en una descarga de prueba. Al final se registraron las 35 comidas con 35 escrituras en orden, sin duplicados, conflictos ni pendientes.

El [emulador Android](https://github.com/rseguranot/HomeGym/actions/runs/52904423931/job/163786695852) actualizó la aplicación de 0.14.0 a 0.15.0 tras un fallo de red simulado. Al desactivar los avisos se retiraron las dos alarmas y no volvieron al reabrir. Con la red desconectada se comprobó la reanudación del entrenamiento, el reinicio de la segunda serie y la corrección del total. La APK de ensayo usa el modo de demostración.

### Correcciones de comidas ya sincronizadas

Al corregir sin red una comida que ya está en la cuenta, la [cola del diario](../src/integration/pending-meals.ts) conserva los campos del plato original para comprobar qué versión se revisó. También verifica la revisión del diario antes del envío. Así se puede actualizar la misma comida sin duplicarla ni recrearla si otro dispositivo ya la eliminó. La descarga distingue la corrección de una comida nueva. Revertir la edición antes del primer envío retira ese pendiente y ajusta el orden de los cambios que le siguen.

Para repetir el [ensayo en dos navegadores](alimentacion-e4.md#corregir-una-comida-sincronizada), usar una cuenta ficticia del laboratorio. Las [pruebas de integración](../tests/integration/account-food.test.ts) cubren la recuperación tras perder el acuse, las correcciones consecutivas, los cambios de día, la coincidencia de revisión con contenido distinto y el borrado desde otro equipo.

En Windows pasaron los tipos, 2.665 pruebas de Vitest y el aislamiento de las seis compilaciones. El recorrido E7 en Chromium y WebKit comprobó que cambiar de 230 a 245 kcal sin conexión conserva el identificador original al sincronizar. En el siguiente ensayo se mantuvo la edición de 265 kcal del otro navegador al descartar la copia local de 255 kcal.

En una prueba local con servidor en memoria e IndexedDB simulada se corrigieron dos veces sin red los 35 platos ya sincronizados. Se devolvieron cinco platos a sus datos iniciales y se interrumpió la respuesta del servidor tras cada cuarta escritura. Tras siete cortes quedaron 30 escrituras en orden, los 35 identificadores originales y ningún pendiente. En cada corte, la descarga distinguió las correcciones pendientes de las ya guardadas.

En [263662e](https://github.com/rseguranot/HomeGym/commit/263662e) pasaron [los 24 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/52910799232/job/163807500539), [52 de la aplicación y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/52910799232/job/163807500285), además de [seis de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/52910799232/job/163807500316). El [emulador Android](https://github.com/rseguranot/HomeGym/actions/runs/52910799232/job/163807500124) actualizó la aplicación a 0.15.0 tras simular un fallo de red y conservó la serie pausada al volver desde Inicio.

### Eliminaciones sin conexión

La integración 00 amplía `removeMeal` con el mismo `foodScope` opcional de `saveMeal`. Los clientes anteriores pueden seguir usando la revisión del diario y el identificador del registro. El cliente de cuentas añade el hogar, el lunes y las revisiones de menú y plan. El servidor debe comprobarlos en la transacción que elimina la comida, porque pueden cambiar después de la última consulta del cliente. El titular se sigue obteniendo de la sesión.

Al confirmar una eliminación sin red se actualiza el total local. Se puede deshacer antes del envío, incluso si el plato tenía una corrección pendiente. Una versión posterior del otro equipo impide el borrado. Si ya se eliminó allí, la consulta al volver la red permite retirar el pendiente sin duplicar la operación. [Pasos de prueba](alimentacion-e4.md#eliminar-una-comida-sincronizada).

En una prueba adicional con datos ficticios, servidor en memoria e IndexedDB simulada, se marcaron para eliminar los 35 registros de la semana y se deshicieron cinco eliminaciones. Tras siete pérdidas de respuesta se conservaron los cinco registros elegidos y se enviaron 30 borrados únicos. La descarga solo incluyó los identificadores y la operación de las eliminaciones todavía pendientes.

En Windows pasaron las 2.676 pruebas de Vitest, la comprobación de tipos y el aislamiento de las seis compilaciones. El [recorrido E7](../tests/accounts-mobile/family-week.spec.ts) pasó en Chromium y WebKit. En ambos se recuperó el total al deshacer, se conservó el desayuno corregido desde otro navegador y se verificó una única eliminación al perder la respuesta.

En [b528b94](https://github.com/rseguranot/HomeGym/commit/b528b94) pasaron [los 24 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/52919002661/job/163834337062), [52 de la aplicación y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/52919002661/job/163834337035) y [seis de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/52919002661/job/163834336920). El [ensayo Android](https://github.com/rseguranot/HomeGym/actions/runs/52919002661/job/163834336945) actualizó la aplicación a 0.15.0 y confirmó el retiro de los avisos y la reanudación sin red.

### Recuperar el diario al volver a la aplicación

Una respuesta iniciada antes de ocultar la pantalla puede corresponder a una sesión que ya venció. El diario de cuentas cancela las lecturas al ocultarse y espera a volver a primer plano para consultar el menú y el diario. Si ya se envió una comida, se admite su acuse y se comprueba el estado de la cuenta antes del siguiente envío. Una copia local entregada tarde por el editor tampoco vuelve a marcar como pendiente una comida ya sincronizada.

Las [pruebas de recuperación](../tests/integration/diary-resume.test.ts) cubren la apertura en segundo plano, la cancelación con respuesta tardía, la interrupción de un lote y la suspensión durante una confirmación. En el [recorrido E7](../tests/accounts-mobile/family-week.spec.ts) se simulan el regreso de la red en segundo plano y un rechazo HTTP 401 al reanudar. Otra cuenta ficticia en el mismo navegador mantiene su diario intacto. Al volver a entrar la titular se recupera una sola comida.

En Windows pasaron las 2.684 pruebas de Vitest y la comprobación de tipos. Los ocho casos de recuperación pasaron además en cinco repeticiones seguidas. Se verificó el aislamiento de las seis compilaciones y el recorrido E7 en Chromium y WebKit.

En un ensayo adicional con un perfil ficticio, servidor en memoria e IndexedDB simulada, se confirmaron sin red las 35 comidas de una semana. Se rechazó el primer intento de cada séptima comida con HTTP 401 y se suspendió la lectura tras cada tercera escritura aceptada. Después de cada interrupción se abrió la copia sin conexión y se cotejó con el diario inicial. Tras cinco rechazos y once suspensiones quedaron 35 escrituras aceptadas en orden, sin duplicados, conflictos ni pendientes.

En [b961ece](https://github.com/rseguranot/HomeGym/commit/b961ece) pasaron [los 24 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/52927386457/job/163861669079), [52 de la aplicación y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/52927386457/job/163861668741) y [seis de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/52927386457/job/163861669064). El [emulador Android](https://github.com/rseguranot/HomeGym/actions/runs/52927386457/job/163861669573) actualizó de 0.14.0 a 0.15.0, conservó el perfil y verificó la reanudación de una serie sin red.

### Pendientes al cambiar de semana

Cuando otro equipo activaba la semana siguiente, una corrección sin enviar quedaba oculta hasta confirmar porciones y después impedía registrar comidas nuevas sin red. La [cola del diario](../src/integration/pending-meals.ts) separa las copias de semanas anteriores del mismo hogar antes de reservar revisiones para los cambios actuales. Las copias ya recibidas se retiran al verificar la cuenta. Las demás se pueden [revisar y descartar individualmente](alimentacion-e4.md#revisar-cambios-de-una-semana-anterior) incluso antes de elegir porciones. Se conserva la pausa de los envíos si hay un conflicto dentro de la secuencia actual.

Las [pruebas de cambio de semana](../tests/integration/diary-rollover.test.ts) cubren altas, correcciones, eliminaciones, dos menús que incluyen el mismo turno, una baja y un conflicto nuevo. En una comprobación local adicional se dejaron sin enviar los 35 turnos de la semana del 28 de diciembre de 2026 y se confirmaron otros 35 sin conexión para el 4 de enero de 2027 y los seis días siguientes. Tras perder ocho respuestas de guardado hubo 35 escrituras aceptadas en orden. Las 35 copias anteriores quedaron intactas, separadas de los registros de la cuenta en la descarga privada.

En Windows pasaron las 2.690 pruebas de Vitest, la comprobación de tipos y el aislamiento de las seis compilaciones. En Chromium y WebKit, el [recorrido E7](../tests/accounts-mobile/family-week.spec.ts) corrigió una comida sin red y activó la nueva semana desde otro navegador. Tras reconectar, comprobó la copia anterior antes de elegir porciones y la descartó sin alterar el diario ni la semana archivada.

En [42dfec2](https://github.com/rseguranot/HomeGym/commit/42dfec2) pasaron [los 24 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/52934133859/job/163883945488), [52 de la aplicación y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/52934133859/job/163883945485) y [seis de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/52934133859/job/163883945023). El [emulador Android](https://github.com/rseguranot/HomeGym/actions/runs/52934133859/job/163883945522) conservó el perfil y la semana al actualizar a 0.15.0 y recuperó el conteo de una serie pausada sin red.

### Reconexión en dos pestañas

Dos pestañas del mismo navegador comparten las comidas pendientes en IndexedDB. En el ensayo inicial las dos enviaban las mismas tres comidas. El servidor guardaba tres registros, pero recibía seis solicitudes. Ahora, cuando el navegador ofrece Web Locks, cada perfil coordina la consulta y el envío entre sus pestañas. Si una espera supera los 15 segundos, HomeGym vuelve a consultar la cuenta. Las revisiones del servidor siguen protegiendo las escrituras entre equipos y en navegadores sin ese mecanismo.

En Windows pasaron 2.690 pruebas de Vitest, la comprobación de tipos y el aislamiento de las seis compilaciones. La [prueba de dos pestañas](../tests/accounts-mobile/diary-tabs.spec.ts) pasó dos veces en Chromium y WebKit, con respuesta normal y con pérdida simulada de la primera respuesta. Hubo tres envíos para tres registros. En el ensayo con respuesta perdida se cerró la primera pestaña al recibir el error. La [verificación de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/52968853845/job/163999611821) completó los 28 recorridos de esa versión.

### Cierre de una pestaña durante el envío

Sin Web Locks se reprodujeron solicitudes repetidas y, al variar el orden de las respuestas, un error en la segunda pestaña. La [reserva de IndexedDB](alimentacion-e4.md#conexión-simultánea-en-dos-pestañas) permite que las pestañas coordinen los envíos incluso cuando el navegador deniega Web Locks. La reserva es independiente por perfil y caduca al desaparecer la pestaña. Antes de enviar, se comprueba dentro de la transacción que la reserva siga perteneciendo a quien la obtuvo.

En la prueba de cierre se retiene la respuesta dentro de la página después de que el servidor en memoria acepte la primera comida. Se cierra la pestaña antes de que HomeGym reciba esa respuesta. La otra pestaña consulta la cuenta, reconoce la comida y solo envía las dos restantes. Los tres registros finalizan sin pendientes ni conflictos. Si una comida llega mientras se consulta un diario que al principio no tenía pendientes, se [vuelve a comprobar la cuenta con la reserva activa](../tests/integration/diary-resume.test.ts).

En Windows pasaron las 2.695 pruebas de Vitest, la comprobación de tipos y el aislamiento de las seis compilaciones. Se repitieron dos veces los seis escenarios de pestañas en Chromium y WebKit. Las 24 ejecuciones pasaron, incluidas la falta y la denegación de Web Locks. Las [pruebas de la reserva](../tests/integration/diary-turn.test.ts) también verifican la cancelación de la espera, el cambio de titular y el vencimiento de una reserva anterior.

Queda comprobar el flujo en dos teléfonos con suspensión del sistema, vencimiento real de la sesión y cambio de semana. La demo pública permanece local. El piloto con Google y la IA de pago siguen sin activarse.

### Comprobaciones con dos sesiones

En Chromium y WebKit se probaron las tres elecciones en el laboratorio, con familias ficticias y sin usar servicios de pago.

- En [Actividad familiar](../tests/accounts-mobile/family-week.spec.ts), tres registros de una persona adulta producen una bajada semanal de 1.5 lb y una subida acumulada de 2 lb. Al retirar el registro del lunes, solo la comparación semanal pierde su referencia. La ficha adolescente y la respuesta del tablón omiten las mediciones privadas.
- En [Presupuesto del coach](../tests/accounts-mobile/coach.spec.ts), dos sesiones del propietario abren los mismos saldos. La primera guarda un límite familiar y la segunda intenta modificarlo desde un borrador anterior que también cambiaba el límite general. La segunda recibe el aviso de conflicto. Al actualizar ve el límite correcto y se conservan el saldo de la otra familia y el tope general.
- En [Mis recordatorios](../tests/accounts-mobile/next-week.spec.ts), un segundo navegador recibe el silencio de 11:40 PM a 7:00 AM y lo cambia a 12:00 AM – 12:00 PM. Al volver, la primera sesión mantiene AM y PM en el resumen y en los dos selectores. No vuelve a enviar la configuración anterior.

En el [ensayo de traslado entre hogares](../tests/accounts-mobile/membership-refresh.spec.ts), un equipo guarda una comida sin conexión y otro confirma las porciones del nuevo hogar. La comida pendiente queda fuera del total, incluso con el diario vacío. Tras registrar otro plato desde el equipo conectado, se puede descartar la copia anterior sin tocar el registro confirmado. Los permisos de la compra compartida siguen revocados.

En la [prueba de baja y reingreso](../tests/accounts-mobile/membership-refresh.spec.ts), salir y volver por invitación conserva el diario de la misma titular. Un equipo guarda una corrección sin red. El otro elimina la cuenta y acepta otra invitación con el mismo correo de laboratorio. Al reconectar el primero, el nuevo perfil empieza con el diario vacío. El equipo no muestra la corrección ni emite solicitudes para guardar o eliminar comidas. La prueba verifica el aislamiento entre perfiles. El borrado físico en un dispositivo remoto desconectado queda fuera de su alcance.

En Windows pasaron la comprobación de tipos y los diez recorridos seleccionados de cuentas, cinco en cada navegador. Para repetir las pruebas completas se usa `npm run test:accounts`. El cambio anterior del diario superó [los 36 recorridos de cuentas en GitHub](https://github.com/rseguranot/HomeGym/actions/runs/53054962053/job/164285989512).

### Traslado de hogar y cambio de semana

Cuando el titular cambiaba de hogar y se activaba otra semana antes de reconectar, las copias anteriores quedaban ocultas hasta confirmar porciones. Después impedían registrar comidas sin conexión en la semana nueva. Las [pruebas de ambos órdenes](../tests/integration/diary-rollover.test.ts) reprodujeron el fallo.

La [cola privada](../src/integration/pending-meals.ts) comprueba el perfil y separa los pendientes según la semana del menú. Para una semana cerrada se puede revisar o descartar cada copia incluso antes de confirmar porciones. La comida nueva se sincroniza sin enviar los cambios anteriores. En la semana actual siguen vigentes las comprobaciones de hogar, plan, menú y diario. Volver al hogar inicial después de una mudanza dentro de la misma semana conserva el conflicto por el cambio de revisión.

En nueve ensayos locales con datos ficticios se probaron altas, correcciones y eliminaciones sin red. Sin traslado hubo un envío por operación. Después de una o tres idas y vueltas la cuenta quedó intacta, la copia se pudo exportar y descartar y los permisos de compras siguieron revocados.

En seis ensayos adicionales en Chromium y WebKit sin Web Locks se combinaron los tres tipos de operación, alternando cuál iba primero. Se retuvo su respuesta por más de seis segundos y se cerró la pestaña después de que la cuenta aceptara el cambio. La otra pestaña recuperó el turno en unos cinco segundos. Cada operación se envió una sola vez. También se mantuvo ocupado el bloqueo del navegador durante los 15 segundos de espera, se canceló una lectura y otras dos pestañas completaron tres envíos sin duplicarlos.

En Windows pasaron las 2.698 pruebas de Vitest, la comprobación de tipos, los 36 recorridos de cuentas y el aislamiento de las seis compilaciones. En GitHub, [13a0590](https://github.com/rseguranot/HomeGym/actions/runs/53056910776) completó los cinco controles. Pasaron [Vitest, 52 recorridos de extremo a extremo y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/53056910776/job/164292296479), [36 de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/53056910776/job/164292296552) y [6 de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/53056910776/job/164292296235). El [emulador de Android](https://github.com/rseguranot/HomeGym/actions/runs/53056910776/job/164292296372) conservó el perfil ficticio, la semana y los conteos de progreso al actualizar de 0.14.0 a 0.15.0. También verificó la reanudación de un entrenamiento sin red. Queda repetir la actualización en un teléfono físico.

### Cierre antes o después de guardar el primer cambio

El [ensayo de dos pestañas](../tests/accounts-mobile/diary-tabs.spec.ts) combina un alta, una corrección y una eliminación preparadas sin red. Se alterna cuál va primero. Se interrumpe la pestaña cuando ya marcó el envío en IndexedDB, antes de que llegue al servidor en memoria, o cuando el servidor lo guardó y aún falta la confirmación. La prueba desactiva Web Locks en ambas pestañas.

Si la cuenta no recibió el primer cambio, la segunda pestaña envía los tres. Si ya lo recibió, envía los dos restantes. Los seis casos verifican los identificadores y el orden de las operaciones, las revisiones de la cuenta y el contenido completo del diario. Una segunda lectura confirma que no quedan pendientes ni conflictos y que no se repiten envíos. Queda repetir el cierre forzado de la aplicación en teléfonos físicos.

En Windows pasaron la comprobación de tipos y los 24 casos de pestañas en Chromium y WebKit. En GitHub, [3845b46](https://github.com/rseguranot/HomeGym/actions/runs/53061523648) completó los cinco controles. Los [48 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/53061523648/job/164307424779) incluyen los doce nuevos casos de cierre. También pasaron [2.698 pruebas de Vitest, 52 de extremo a extremo y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/53061523648/job/164307424752), [6 de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/53061523648/job/164307424375) y la [actualización de 0.14.0 a 0.15.0 en el emulador de Android](https://github.com/rseguranot/HomeGym/actions/runs/53061523648/job/164307424742).

### Cambios desde otro equipo durante el relevo

El [recorrido del diario](../tests/accounts-mobile/diary-tabs.spec.ts) usa dos pestañas sin Web Locks y simula otro equipo con el mismo perfil ficticio en un contexto de navegador independiente. Las pestañas comparten su cola de IndexedDB. El otro equipo solo comparte la cuenta del servidor en memoria.

El segundo equipo corrige el mismo plato antes o después de que se guarde la primera corrección, después de un alta o antes de una eliminación. La pestaña que continúa muestra la versión de la cuenta y conserva las tres copias para revisión. Al descartarlas una por una, las operaciones posteriores siguen en pausa aunque su número de revisión coincida con el de la cuenta. Se vuelve a habilitar el registro sin conexión tras resolver la última copia.

Si el otro equipo ya hizo la misma corrección o eliminación, la pestaña reconoce el cambio y envía solo los dos restantes. Una nueva consulta verifica que el diario coincide con el previsto y que la cola queda vacía.

En Windows pasaron la comprobación de tipos y los 36 casos de pestañas en Chromium y WebKit, incluidos doce con un segundo equipo simulado. Sigue pendiente repetir el relevo en teléfonos físicos.

GitHub completó los cinco controles de [ed9d61e](https://github.com/rseguranot/HomeGym/actions/runs/53069201394). Pasaron los [60 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/53069201394/job/164332479982), [2.698 pruebas de Vitest, 52 de extremo a extremo y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/53069201394/job/164332479509) y [6 de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/53069201394/job/164332479781). El [emulador de Android](https://github.com/rseguranot/HomeGym/actions/runs/53069201394/job/164332479837) conservó la semana y el progreso del perfil ficticio al actualizar de 0.14.0 a 0.15.0.

### Recuperar el silencio tras perder la confirmación

En el [ensayo de dos equipos simulados](../tests/accounts-mobile/reminders.spec.ts), el primero guarda un silencio de 10:15 PM a 6:45 AM y pierde la respuesta. Antes de que consulte la cuenta, el segundo lo cambia a 12:00 AM – 12:00 PM y desactiva los avisos de entrenamiento. El primer equipo avisa que no pudo confirmar su cambio y conserva el borrador abierto. Al cerrar y abrir Mis recordatorios, muestra las horas y los ajustes del segundo sin reenviar la versión anterior.

Si también fallaba la consulta de comprobación, faltaba la opción de volver a consultar. Una lectura iniciada antes de guardar podía ocultar el reintento al llegar tarde. El [panel de recordatorios](../src/ui/ReminderPanel.tsx) ahora cancela esa lectura y ofrece el control existente **Volver a consultar mis recordatorios**. En la segunda parte del ensayo se recuperó el intervalo de 11:55 PM a 6:15 AM con una sola escritura. La [prueba con el adaptador de Android simulado](../tests/ui/native-reminders.test.tsx) confirma que la lectura tardía no oculta el reintento y que no se habilitan avisos en segundo plano sin confirmación.

En Windows pasaron la comprobación de tipos, el aislamiento de las seis compilaciones, las 2.699 pruebas de Vitest y el recorrido de recordatorios en Chromium y WebKit. En GitHub, [de97614](https://github.com/rseguranot/HomeGym/actions/runs/53075977608) completó los cinco controles con [62 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/53075977608/job/164354344040), [2.699 pruebas de Vitest, 52 de extremo a extremo y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/53075977608/job/164354343942) y [6 de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/53075977608/job/164354343778). El [emulador de Android](https://github.com/rseguranot/HomeGym/actions/runs/53075977608/job/164354343506) comprobó la actualización a 0.15.0 y la reanudación del entrenamiento sin red.

Queda comprobar la entrega y la supresión de avisos con el reloj normal y la pantalla bloqueada en un teléfono físico.

### Recuperar los límites de dos familias

En Chromium y WebKit, al perder la respuesta después de guardar un límite, el panel conservaba los saldos anteriores. Ahora el [coach del laboratorio](../src/ui/LabCoach.tsx) consulta la familia seleccionada una sola vez. Confirma el cambio si coinciden el mes, la familia, el límite general y el familiar. Si los importes cambiaron o se pierde también la consulta, retira las cifras y permite **Actualizar** sin reenviar el borrador. Las [pruebas del panel](../tests/coach/lab-panel.test.tsx) cubren además la pérdida de permisos y el cierre del diálogo durante el envío.

En el [ensayo con dos sesiones del propietario](../tests/accounts-mobile/coach.spec.ts) se perdió la respuesta al bajar el límite de Ceibas de 500 a cero. Hubo un único guardado. La consulta que Mar tenía abierta quedó en pausa sin consumir saldo ni mostrar los presupuestos. Robles conservó sus 1.000 microdólares ficticios y pudo hacer diez consultas. Al actualizar seguían disponibles 1.000 de los 2.000 del total general. El ensayo usa un servidor local y un proveedor simulado.

En Windows pasaron las 2.709 pruebas de Vitest, la comprobación de tipos, el aislamiento de seis compilaciones y el recorrido del coach en Chromium y WebKit.

GitHub completó los cinco controles de [6f824ac](https://github.com/rseguranot/HomeGym/actions/runs/53082440018). Pasaron los [62 recorridos de cuentas](https://github.com/rseguranot/HomeGym/actions/runs/53082440018/job/164375129079), las [2.709 pruebas de Vitest, 52 de extremo a extremo y 116 del simulador](https://github.com/rseguranot/HomeGym/actions/runs/53082440018/job/164375128727) y las [6 de la demo instalable](https://github.com/rseguranot/HomeGym/actions/runs/53082440018/job/164375128961). El [emulador Android](https://github.com/rseguranot/HomeGym/actions/runs/53082440018/job/164375128955) conservó el perfil ficticio, su semana y los conteos de Progreso al actualizar de 0.14.0 a 0.15.0. También permitió reanudar el entrenamiento sin red, reiniciar la segunda serie y corregir el total. Las comprobaciones en teléfonos físicos quedan pendientes.
