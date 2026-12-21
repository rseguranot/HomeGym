# HomeGym en el navegador

## CloudFront

La entrada [demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/) usa los mismos perfiles ficticios que la demo directa. Su manifiesto y su service worker solo controlan `/instalar/`. Tras completar la primera carga, permite reabrir la app sin conexión y retomar el borrador local. En Safari de iPhone, abre ese enlace, elige «Añadir a la pantalla de inicio» y activa «Abrir como app web» si aparece. Abre el icono una vez con conexión antes de repetir en modo avión. La prueba en iPhone físico sigue pendiente. [Instrucciones de Apple](https://support.apple.com/en-gb/guide/iphone/iphea86e5236/27/ios/27).

El ensayo de publicación genera dos compilaciones ficticias con el mismo script que crea el service worker de la demo. En el intervalo en que el servidor ofrece el HTML nuevo y el worker anterior, un navegador nuevo ve la versión reciente al entrar con red y abre la versión anterior completa al volver sin conexión. El ensayo verifica también la reapertura después de publicar el worker nuevo, tanto desde `/instalar/` como desde `/instalar/index.html`. [Prueba de publicación](../tests/simulator/installable-release.spec.ts).

### Retomar una serie desde el icono en iPhone

1. Añade la [demo instalable](https://d21tf1ky39nnuh.cloudfront.net/instalar/) a Inicio en Safari. Abre el icono con conexión y elige **Entrar como Ana**. Completa el cuestionario con datos ficticios desde esa misma ventana. Para el ensayo elige un entrenamiento de 20 minutos en casa, sin equipo, en el día de la prueba. Revisa y acepta el plan.
2. Activa el modo avión y comprueba que Wi-Fi también esté apagado. En **Entrenamiento**, abre la rutina de ese día. En el descanso después de la primera serie, corrige las repeticiones a 8. Avanza unas repeticiones en la segunda serie, pulsa **Pausar** y luego **Guardar y salir**. Anota el número de serie y el conteo visible.
3. Cierra la app web y vuelve a abrirla desde el icono, todavía sin red. Toca **Entrenamiento → Abrir sesión**. Debe aparecer la misma serie en pausa, con el conteo anotado. Reanuda para verificar que siga desde ese punto. Pausa y usa **Reiniciar serie** para comprobar que el conteo de esa serie comienza en cero. Al cerrar el entrenamiento, contrasta el resumen de repeticiones guiadas y registradas para verificar que la corrección anterior se conserva.

Anota la versión de iOS, la fecha y el paso donde termine el recorrido. Chromium y WebKit completaron el cuestionario y el entrenamiento desde la demo pública `/instalar/`, con perfiles móviles, datos ficticios y reloj simulado. En la nueva ventana sin conexión, el service worker sirvió la app y se conservaron la pausa, el conteo y la corrección anterior. Queda verificar la apertura desde el icono en el teléfono. [Prueba de reapertura sin red](../tests/simulator/installable.spec.ts).

Al preparar la instalación, el navegador verifica el SHA-256 de cada recurso del inventario, incluida la copia HTML inmutable. Si un recurso responde con bytes distintos aunque devuelva 200, la instalación se rechaza. Una actualización rechazada conserva la caché de la versión que ya estaba activa. El recorrido comprueba la reapertura sin red después de recibir la copia correcta. [Comprobación de integridad de Fetch](https://developer.mozilla.org/en-US/docs/Web/API/RequestInit#integrity) · [Prueba de publicación](../tests/simulator/installable-release.spec.ts).

Al incorporar esta ruta en una pila existente, el script de CloudFront necesita aplicar una vez la modificación de infraestructura y publicar la compilación. El worker guarda el HTML identificado por SHA-256 de su propia compilación. El manifiesto, los recursos y esa copia se publican antes del HTML de entrada y del worker. Para verificar localmente la reapertura sin red y que el marco siga fuera de su ámbito, ejecutar `npm.cmd run test:simulator -- installable.spec.ts update.spec.ts`.

El simulador tolera que el documento interno del teléfono aún no tenga raíz al iniciar. En ese caso espera la carga del marco para observar las sesiones. Una prueba reproduce el documento vacío en el primer acceso y verifica que abrir el ejemplo siga funcionando. Esto corrige un fallo de arranque reproducible. Las ejecuciones anteriores de CI que agotaron la espera del botón quedaron sin una traza que identifique su causa.

La pila `HomeGym-Simulador` en us-east-1 publica una demo estática sin contraseña. Cualquiera con el enlace puede abrir el [simulador](https://d21tf1ky39nnuh.cloudfront.net/simulador/) o la [vista directa](https://d21tf1ky39nnuh.cloudfront.net/). Usa datos ficticios. Ambas vistas comparten los datos en el mismo navegador y origen. El acceso familiar con Google sigue separado. La clave de prueba anterior dejó de utilizarse.

Desde la raíz del proyecto en PowerShell 7 con Node.js 26, dependencias instaladas y AWS CLI configurado con el perfil personal, consultar la URL con el primer comando. Para una actualización ejecutar los tres siguientes después de verificar la rama y las pruebas.

```powershell
.\scripts\simulador-cloudfront.ps1
.\scripts\recuperar-medios.ps1 -Verificar
.\scripts\simulador-cloudfront.ps1 -Publicar
node scripts/verificar-simulador.mjs
```

Usar `-Infra` solo para crear o modificar la [pila](../infra/simulador.yml). El origen privado permite lecturas de la distribución sobre `site/` mediante OAC. La función permite únicamente las rutas de la demo y sus recursos estáticos. El simulador omite el service worker, publica primero los recursos y después las dos páginas. Recargar para ver los cambios. Para revertir, volver a publicar una revisión conocida. La prueba de navegador requiere Chromium y WebKit de Playwright y comprueba el acceso sin credenciales, el bloqueo de otras rutas y el rechazo de lectura anónima en S3.

El uso puede generar cargos de [S3](https://aws.amazon.com/s3/pricing/) por almacenamiento y operaciones y de [CloudFront](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/) por tráfico, solicitudes y ejecuciones de la función. La caché de distribución está desactivada para esta prueba. Las versiones anteriores de los archivos con hash se conservan en el bucket. No se invoca Bedrock. Al retirar la pila el bucket se conserva y requiere revisión antes de borrar sus archivos.

## Progreso y coach local

Recarga después de cada publicación. Conserva el mismo navegador y origen para recuperar los datos de prueba. Usa el ejemplo de Ana o un perfil ficticio con plan aceptado.

1. En **Progreso**, comprueba los cierres completos, los anticipados, el porcentaje de cumplimiento y el tiempo con descansos. Solo cuentan sesiones valoradas del dispositivo. Un descanso programado retira la sesión del cálculo y mantiene el historial. Al reactivar el día vuelve a contar.
2. Registra una comida y revisa el total semanal. La cifra mide los turnos que tienen algún registro confirmado. Se conserva al editar el plato y baja al eliminar el último registro del turno.
3. Abre **Hablar con Sofía** o **Hablar con Leo**. Prueba «¿Cómo voy esta semana?», «¿Qué me toca hoy?», «¿Qué hay de cena el martes?» y «¿Cuándo descanso?». Sin fecha, usa el día de la vista actual. Al cerrar el diálogo se descarta la consulta.

Las respuestas se calculan con reglas locales. El coach puede leer el plan, avisar de porciones pendientes y orientar hacia los controles de descanso. No modifica datos ni evalúa lesiones. La memoria y el gasto simulado de las cuentas siguen en el laboratorio separado.

Para cada avance integrado, ejecutar las pruebas de las funciones modificadas y del simulador, publicar con `scripts/simulador-cloudfront.ps1 -Publicar` y comprobar la URL con `node scripts/verificar-simulador.mjs`. El integrador coordina los dos pasos. Un commit por sí solo no publica en AWS.

La verificación remota revisa también la demo instalable. Descarga los archivos del inventario del service worker y recalcula las huellas individuales y la de la compilación. Comprueba que el HTML visible coincida con su copia inmutable, que el manifiesto incluya ambos iconos y que las rutas privadas respondan 404. Para repetir solo esta comprobación sin credenciales de AWS, ejecutar `node scripts/verificar-instalable.mjs d21tf1ky39nnuh.cloudfront.net`.

Para repetir la prueba de reapertura directamente en CloudFront desde PowerShell, usar Chromium y WebKit instalados por Playwright. El comando abre perfiles ficticios nuevos, corta la red en cada navegador y verifica el borrador, el borrado de un dato opcional y el conteo de una sesión pausada. Comprueba además que el marco del simulador queda fuera del control del service worker de instalación. En un iPhone físico, el acceso desde el icono se comprueba con el recorrido manual de esta guía.

```powershell
$env:HG_INSTALLABLE_PUBLIC = '1'
try { npm.cmd exec -- playwright test -c playwright.simulator.config.ts }
finally { Remove-Item Env:HG_INSTALLABLE_PUBLIC }
```

El trabajo `public-installable` verifica la versión ya publicada desde Linux en las ejecuciones de la rama `codex/version-familiar`. Las pruebas del bundle del commit se ejecutan por separado.
La primera ejecución aprobó los seis recorridos de CloudFront en Chromium y WebKit con los perfiles Pixel 7 e iPhone 14. [Resultado del trabajo](https://github.com/rseguranot/HomeGym/actions/runs/50695505794/job/156432239536).

La guía por fases de Media sentadilla se encuentra en Entrenamiento → Biblioteca de ejercicios. CloudFront admite los seis WebP de Leo y Sofía derivados de la opción B. La verificación remota abre la guía en Chromium y WebKit, comprueba las fases manuales con movimiento reducido y exige que la URL de la lámina original y una fase fuera de rango respondan 404. Las imágenes originales se recuperan desde el bucket privado de medios. [Guía y archivos de referencia](demostraciones.md#probar-la-guía-de-media-sentadilla).

## Uso local

La herramienta de escritorio incluye la aplicación real dentro de un marco con un tamaño fijo en píxeles CSS. El marco se reduce si la ventana es pequeña. Los controles exteriores quedan fuera de la APK y de la web normal.

## Probar una semana

Con Node y npm instalados, abre PowerShell en la raíz de la rama `codex/calendario-menu-rd`. Ejecuta `npm.cmd ci` en una copia nueva. Para ver las fotos, sigue primero la [recuperación de medios privados](pantallas.md). El simulador también funciona con los íconos de respaldo. Consulta el [recorrido del menú dominicano y los descansos](menu-rd-y-descansos.md).

```powershell
npm.cmd run simulator
```

Abre [el simulador local](http://127.0.0.1:4188/simulador/). Deja la terminal abierta. Si el puerto ya está en uso por ese proceso, vuelve al enlace existente.

- **Abrir ejemplo con Ana** prepara un borrador ficticio para revisar. Presiona **Aceptar mi plan** y entra a Alimentación o Entrenamiento. Si ya existe un perfil activo, la herramienta conserva su avance. Si Ana ya tiene respuestas, las recupera.
- Para probar desde cero, elige uno de los perfiles en la pantalla de bienvenida y completa el cuestionario. Usa una ventana privada para aislar la prueba sin borrar datos de otras sesiones.
- Cambia de iPhone 14 (390 × 844) a Android (412 × 915) o Compacto (320 × 568). **Girar** intercambia ancho y alto. Estos controles mantienen el formulario abierto, incluso si aún no has guardado una respuesta.
- El control de porcentaje alterna entre escala real y ajuste automático. **Recargar app** vuelve a leer lo guardado. Los cambios pendientes en el formulario se pueden perder al recargar.
- Si el navegador mide 540 px o menos de ancho, el pie con el ejemplo queda oculto para dar espacio al teléfono. Amplía la ventana para verlo.

Los nombres de equipos identifican dimensiones de referencia. El navegador sigue utilizando su propio motor, permisos y audio. Quedan pendientes la instalación, áreas seguras, teclado, Bluetooth, voz y actualización sobre equipos físicos. Los enlaces locales funcionan en la computadora donde se ejecuta la herramienta. Si cierras la terminal, vuelve a ejecutar el comando.

## Probar el coach con cuentas de laboratorio

En otra terminal de PowerShell ejecuta lo siguiente.

```powershell
$env:HG_LAB_PORT = '4186'
npm.cmd run lab
```

Abre [el simulador de cuentas](http://127.0.0.1:4186/simulador/). Es una sesión separada de la anterior. El puerto predeterminado del laboratorio es 4185 si se omite la variable.

1. Selecciona **Abrir ejemplo con Alex**. En el servidor local de prueba se crea una familia ficticia si es necesario. Cuando ya existe una semana se recupera tal cual. El ejemplo usa el perfil femenino y a Sofía. El cuestionario manual admite también a Leo.
2. Acepta el borrador si aparece y abre el botón del coach. Consulta «¿Qué me toca hoy?» o «¿Cuántas sesiones tengo esta semana?».
3. En **Memoria privada**, guarda «Prefiero respuestas breves». Repite la consulta y compara. Puedes corregir la nota, olvidarla o marcar **Solo por hoy** al crearla. Cierra y vuelve a abrir el diálogo para comprobar que el recuerdo sigue ahí. Las respuestas del chat no se archivan.
4. Al consumir el límite simulado se pausan las preguntas nuevas. Conservas el plan y el control de los recuerdos. El [contrato del coach](../src/coach/README.md) describe las reglas, los límites y las funciones pendientes.

Solo usar datos ficticios. Las cuentas, los permisos y los recuerdos del laboratorio residen en la memoria del servidor y se pierden al reiniciarlo. Parte de la demo, como los registros locales de comidas, usa IndexedDB por origen y perfil. El laboratorio solo escucha en la interfaz local. Ninguna de estas acciones envía consultas a Bedrock.

## Pruebas

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:simulator
npm.cmd run test:accounts
npm.cmd run android:sync
npm.cmd run test:e2e
```

Los ensayos de navegador requieren Chromium y WebKit de Playwright. Los del simulador trabajan contra una compilación independiente en `private/sim-tests` para evitar interferencias con la recarga en caliente. El laboratorio utiliza `private/lab`. La app habitual usa `dist` y conserva su propio proceso de actualización. La captura de referencia del simulador se identifica en el [inventario de pantallas](pantallas.md).

## Resultados locales del primer bloque de E5

En la revisión `87117c3` pasaron 792 pruebas unitarias y de integración, 48 recorridos de la app móvil, 8 del laboratorio de cuentas y 10 del simulador. También se verificaron TypeScript, la compilación del servidor y la sincronización con el proyecto Android. Los recorridos se ejecutaron en Chromium y WebKit con perfiles ficticios. La prueba de la memoria cubrió el aislamiento entre dos personas y el acceso al menú tras pausar las consultas. La acción de abrir el ejemplo conserva el plan y las respuestas de quien ya inició sesión. El [flujo de GitHub Actions](https://github.com/rseguranot/HomeGym/actions/runs/50034698726) incluye los ensayos del simulador a partir de esta revisión.

## Mis recordatorios

Acepta una semana de ejemplo y entra a Inicio → Mis recordatorios. Los entrenamientos se anuncian 15 minutos antes. Activa las comidas que quieras, ajusta la hora y pulsa Guardar avisos. Para probarlo ahora, elige una comida pendiente de hoy y el próximo minuto. Mantén la demo visible y el plan abierto. El aviso aparece durante ese minuto y la recarga no lo repite. Un registro confirmado cancela el aviso correspondiente.

El navegador guarda horarios y marcas por perfil de prueba en este dispositivo. Si borras los datos del sitio se pierden. Los avisos no se envían al teléfono con la aplicación cerrada.

## Escuchar resumen

En Progreso, pulsa Escuchar resumen. Se leen las sesiones, el tiempo con descansos si lo hay, el comentario semanal y las comidas registradas. Detener lectura, cambiar de sección u ocultar la página detiene la lectura propia cuando la cola está libre de otras locuciones. Si falta una voz local en español o la síntesis está ocupada, vuelve a intentarlo o consulta el texto. No se activa el micrófono ni se consulta Bedrock.

## Familia de ejemplo

Acepta un plan y entra a Familia. La fila «Tú» refleja las sesiones completadas del perfil local dentro del plan activo. Luis y Carla son ejemplos fijos. Cada sesión completa se simula en un día previsto distinto para calcular la constancia. Solo Luis tiene una referencia de la semana anterior para ilustrar la superación personal. El cierre semanal es una vista previa que comparte los empates. No otorga medallas definitivas ni determina la persona del mes. No se consultan otros perfiles del navegador.

### Mensajes de ánimo

En Familia pulsa Animar a Luis o Animar a Carla y selecciona un mensaje o una reacción. Después de recargar, entra nuevamente a Familia. Usa Cambiar ánimo para reemplazar o quitar tu selección. Cada destinatario admite un ánimo por semana y perfil. La demo solo simula el intercambio en el mismo navegador. No envía mensajes a otros usuarios.

## Perfil, biblioteca y semana siguiente

En Mi perfil puedes elegir libras o kilogramos y guardar o quitar una foto ficticia en el navegador. Entrenamiento → Biblioteca de ejercicios permite buscar por músculo o ejercicio sin empezar una sesión. En Progreso → Preparar próxima semana puedes revisar cada día y modificar tus respuestas para la semana nueva. Al activar cambia de inmediato el plan visible y se archiva la semana anterior con sus sesiones. El historial está en Progreso → Semanas anteriores. El cierre automático del domingo y la sincronización entre cuentas requieren el piloto.

## Bitácora y voz

En Progreso → Registrar peso y medidas usa valores ficticios. Abre el historial para editar o eliminar. Los adultos pueden comparar registros. Cambiar la unidad en Mi perfil conserva la medición original. Los datos se guardan en el navegador. El cuestionario y las fichas de ejercicios ofrecen lectura opcional con una voz local en español. En Alimentación revisa Porciones y preferencias para administrar las exclusiones.

En Inicio → Mis recordatorios puedes desactivar el aviso de cierre del domingo a las 5 de la tarde. La demo debe estar visible. El plan sugerido se revisa y activa desde Progreso. El chat de la demo puede leer sus respuestas con voz local. No usa servicios de IA.

### Consultar las comidas registradas

Abre el ejemplo de Ana y acepta el plan. En Hablar con Sofía pregunta «¿Qué comí hoy?». Al principio el diario está vacío. En Alimentación confirma las porciones y registra una comida ficticia para hoy. Repite la consulta y compara con «¿Qué hay de cena?». La primera consulta revisa tu diario y la segunda muestra el menú sugerido. Prueba también «¿Qué desayuné ayer?» y «¿Qué comidas registré esta semana?». Puedes escuchar la respuesta con una voz local disponible en el equipo.

### Actualizar sin interrumpir el entrenamiento

Si tenías una pestaña anterior a esta entrega, vuelve a abrir el enlace del simulador una vez después de guardar. Con la nueva versión, la app visible consulta el HTML público cada 15 minutos y al recuperar el foco, la conexión o la visibilidad. Compara el nombre del archivo JavaScript de entrada sin enviar el perfil. Una publicación que solo cambie medios o el marco externo puede requerir volver a abrir el enlace.

Durante una rutina quedan deshabilitados «Recargar app» y «Abrir ejemplo con Ana». Si llega una actualización, usa «Guardar y salir», espera a que termine el guardado y revisa cualquier aviso de error. Luego toca «Actualizar ahora». Para retomar, entra en Entrenamiento y pulsa «Abrir sesión». El navegador mantiene sus propios controles de recarga. La comprobación necesita conexión y no instala una APK.

### Preguntar por la compra

Acepta el ejemplo de Ana, abre Alimentación y confirma las porciones. Pregunta a Sofía «¿Qué me falta comprar?». La respuesta usa el período visible del menú y muestra las cantidades pendientes por ingrediente. En Compras registra 40 g de aguacate en Despensa y guarda. Vuelve a preguntar. Si el menú requiere 240 g, ahora deben faltar 200 g.

Prueba «¿Qué frescos me faltan esta semana?» para consultar únicamente los frescos de la semana en curso dentro del menú. El cálculo reserva lo que ya corresponde a semanas anteriores del mismo período. No sumes la lista de frescos al total general. Esta consulta es personal y no modifica la cocina compartida.

### Programar un viaje

En Inicio selecciona una fecha, toca Programar descanso y elige Desde y Hasta. Los dos días cuentan. Si alguna rutina del intervalo ya tiene actividad guardada, se conserva el calendario completo y el aviso indica qué fecha revisar. Puedes elegir otro intervalo o reactivar una parte del viaje en Editar descanso. Las comidas y el horario habitual se conservan.

Consulta «¿Qué días descanso esta semana?» para distinguir los días libres habituales de las fechas que programaste. La respuesta cubre la semana activa. El coach no modifica el calendario al responder.

### Revisar el intervalo antes de guardar

Al cambiar Desde o Hasta en Programar descanso, revisa el conteo y las fechas de las rutinas que se retirarían del plan activo. Si el intervalo abarca varias semanas, se aclara que solo se cuentan las rutinas de la semana activa. El conteo se calcula antes de comprobar posibles conflictos al guardar. El simulador usa datos locales. Las pruebas de sincronización entre equipos se realizan por separado en el laboratorio de cuentas.

## Probar el comentario semanal

Con Ana, confirma porciones y registra un desayuno ficticio distinto del sugerido en un día transcurrido de la semana activa. En Progreso, escucha el resumen y pregunta a Sofía «¿Cómo voy esta semana?». Ambos deben mencionar el cambio. Elimina la comida y vuelve a consultar. El comentario desaparece si era el único registro. La lectura requiere voz local en español.

## Probar recetas con Sofía

En el ejemplo de Ana, confirma porciones en Alimentación y compara la receta del lunes con la respuesta a «¿Cómo preparo el desayuno del lunes?». Cambia el plato o la porción y vuelve a preguntar. Prueba también «¿Qué ingredientes lleva la cena?» y «Dame la receta de la merienda del martes por la tarde». El botón Escuchar respuesta usa la voz local disponible.

## Memoria del coach de ejemplo

Abre el ejemplo de Ana, acepta la semana y entra en Hablar con Sofía → Memoria privada. Guarda «Prefiero respuestas breves». Recarga y pregunta «¿Cómo voy esta semana?». Corrige la nota a «Prefiero respuestas detalladas» para recuperar el desglose. Con Olvidar puedes eliminarla. Solo por hoy vence al cambiar el día del dispositivo.

Usa únicamente ejemplos ficticios. Cualquier persona con acceso al mismo navegador puede volver a abrir ese perfil de ejemplo. Las notas quedan en el dispositivo y se separan por perfil, sin enviar el chat a un servidor.

## Probar más descanso

Con el ejemplo de Ana, termina dos sesiones de la semana y elige «Muy difícil» y «No» cuando te pregunten si te faltó tiempo. En Progreso abre Preparar próxima semana. Prueba más descanso y vuelve al ritmo habitual para comparar. Activa la opción que prefieras. Con más descanso, una ronda completa usa 24 segundos de ejercicio y 36 de descanso. La próxima propuesta vuelve al ritmo habitual, salvo que vuelvas a elegir un cambio.

## Probar una rutina a pedido

Abre el ejemplo con Ana, acepta su plan y elige un lunes con sesión pendiente. Pregunta a Sofía «Quiero piernas 20 minutos sin equipo». Pulsa **Revisar en Entrenamiento**. Comprueba los ejercicios y prueba **Volver a la rutina original**. También puedes elegir la zona en **Ajustar solo esta sesión**.

Repite el pedido, empieza, pausa y guarda. Recarga y abre el mismo día para reanudar. Comprueba que el miércoles mantiene su rutina. Para elegir otra fecha evita decir «hoy» en la solicitud.
