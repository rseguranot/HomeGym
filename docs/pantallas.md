# Pantallas de HomeGym

## Cuentas y entrenamiento

La vista de acceso y la de familia reutilizan los controles y la identidad deportiva de E1. Las capturas del laboratorio usan datos ficticios. Para recuperarlas junto con los bocetos de entrenamiento, ejecutar `./scripts/recuperar-medios.ps1 -Verificar` desde la raíz en PowerShell 7. El inventario histórico `docs/medios-e1.sha256` incluye las nuevas versiones. El script verifica la cuenta personal y los objetos de S3 privado bajo `diseno/pantallas/`.

| Archivo en `design/pantallas/` | Uso |
| --- | --- |
| `e2-acceso-v1.png` | Acceso local al laboratorio. |
| `e2-familia-v1.png` | Prueba de invitaciones y cupos. |
| `sesion-abc-v1.png` | Se eligió A para la sesión. Cuerpo completo con el contador debajo y controles al pie. |
| `series-v1.png` | Referencias fijas de Sofía y Leo. Media sentadilla y movilidad de hombros. El proceso de compilación convierte las cuatro celdas a WebP locales. |
| `e3-sesion-v1.png` | Captura del reproductor 0.3.0 en WebKit emulado. Sofía y el contador durante la primera serie de la rutina de ejemplo. |
| `alimentacion-abc-v1.png` | Tres bocetos para Alimentación. A destaca el próximo plato, B organiza el día por turnos y C presenta un mosaico. Se eligió A para dar acceso directo a la siguiente comida. |
| `e5-simulador-v1.png` | [Simulador interactivo](simulador.md) en Chromium con Alimentación A dentro de la vista de 390 × 844. Solo datos de ejemplo. |
| `e4-alimentacion-v1.png` | Captura de la opción A implementada en Chromium móvil, perfil ficticio, tema oscuro. |
| `platos-v1.png` | Lámina de meriendas y platos principales. Se recortan 22 imágenes y se combinan con 11 desayunos durante la compilación local. |

Conservar el monograma HG B1-A, grafito, lima y tipografía deportiva. La elección de la distribución de la sesión es independiente del personaje realista con músculos resaltados, que ya se aprobó. Para cada nueva decisión visual se muestran tres opciones comparables y se espera la elección antes de implementarla.

## Capturas de las decisiones implementadas

El [cambio 36f1ee5](https://github.com/rseguranot/HomeGym/commit/36f1ee5) se probó con perfiles ficticios en el laboratorio. Las capturas de Chromium usan un ancho de 390 píxeles CSS y alturas adaptadas al contenido. Se guardaron cifradas en `diseno/pantallas/` del depósito privado. Para obtenerlas en `design/pantallas/` y verificar el [inventario](medios-e1.sha256), ejecutar `./scripts/recuperar-medios.ps1 -Verificar` en PowerShell 7 con el perfil personal.

| Archivo | Qué comprobar |
| --- | --- |
| `actividad-familiar-a-v2.png` | Una ficha de adulto muestra las cuatro cifras en libras. La ficha adolescente solo muestra actividad. |
| `presupuesto-coach-c-v2.png` | El propietario ve dos saldos ficticios y elige Ceibas para editar su límite. |
| `horas-silencio-b-v2.png` | La fila abierta muestra el inicio en PM y el fin en AM del día siguiente. |
| `familia-saldos-silencio-v2.png` | Comparación de las tres pantallas implementadas. |

## Métricas en Actividad familiar

Tres bocetos de 390 × 745 CSS px con perfiles ficticios y dos hogares. Las tres vistas conservan las cuatro cifras acordadas en libras. El perfil adolescente conserva su actividad sin celdas de peso. **Se eligió A** para consultar la actividad, las medallas y las cifras de cada persona en la misma ficha.

| Opción | Distribución | Archivo privado |
| --- | --- | --- |
| A | Peso, actividad y medallas en la ficha de cada integrante. | `tablon-familiar-peso-a-v1.png` |
| B | Resumen de peso arriba y actividad semanal abajo en la misma vista. | `tablon-familiar-peso-b-v1.png` |
| C | Pestañas Actividad y Peso, con comparación por columnas en Peso. | `tablon-familiar-peso-c-v1.png` |

Los tres archivos se guardan en `diseno/pantallas/` del bucket privado de medios. Para recuperarlos y verificar sus huellas, ejecutar `./scripts/recuperar-medios.ps1 -Verificar`. [Inventario SHA-256](medios-e1.sha256).

## Primer recorrido con Sofía

Primera maqueta estática para revisar antes del desarrollo. Los datos de Ana son ficticios. Esta propuesta usa verde petróleo en los controles y coral para señalar el progreso y el área muscular. Esta versión histórica precede a la elección de la identidad B y de las cinco secciones.

1. **Motivación.** Sofía pregunta cómo ayudar. El ejemplo muestra «Dame ánimo» seleccionado.
2. **Hoy.** La persona ve la semana, el entrenamiento, el próximo plato y el acceso para agregar comida.
3. **Sesión.** Se ve la media sentadilla con el área del cuádriceps destacada, las repeticiones, la serie y los controles de audio, pausa y avance.

El contador seguirá el ritmo que marque el coach en voz alta, sincronizado con la demostración. La maqueta es estática. En móvil falta comprobar el contraste del texto sobre coral, la legibilidad del contador a distancia y la sincronización al pausar y reanudar.

## Inicio con acceso al coach · Versión 2

**Navegación confirmada para la próxima versión.** La barra inferior tendrá Inicio, Entrenamiento, Alimentación, Progreso y Familia, con acceso al coach mediante un botón flotante en las cinco secciones. Las imágenes anteriores y sus instrucciones de generación se conservan como referencia histórica.

Propuesta estática para revisar. «Hablar con Sofía» aparece entre el entrenamiento y la próxima comida. La fila verde salvia incorpora su retrato y un micrófono para diferenciar el acceso de voz del botón «Empezar». Se conserva por separado la lámina original. El acceso aún no es interactivo.

Para recuperar la imagen con el procedimiento de la versión 1, usar estos valores.

```powershell
$destino = 'design/pantallas/inicio-sofia-v2.png'
$clave = 'diseno/pantallas/inicio-sofia-v2.png'
$hashEsperado = 'A4075EAC50B68D6C5D91D16C693FF0CF00FA25B339C8B2542FB4FCFD33DAFC9E'
```

<details>
<summary>Edición de la primera lámina con el generador de imágenes integrado</summary>

```text
Edita la lámina adjunta de tres pantallas de HomeGym. Crea UNA ÚNICA imagen vertical de proporción 9:19 que muestre SOLO la pantalla de inicio del centro, ampliada, ocupando toda la imagen de borde a borde. Elimina por completo las pantallas de los lados y el fondo exterior. No mostrar carcasa de teléfono ni perspectiva. Mantén el diseño visual de la pantalla del centro, su tipografía, fondo blanco cálido, textos, colores, calendario de siete días con 16 marcado, campana, la tarjeta verde petróleo de «Fuerza en casa» con la misma entrenadora Sofía realista, 15 min · Sin equipo y el botón coral «Empezar», y debajo el almuerzo ilustrado de pollo con arroz, + Agregar comida y la barra inferior.
El ÚNICO cambio de contenido es añadir un botón de acción claramente visible que ocupe el ancho útil entre la tarjeta de entrenamiento y el título "Próxima comida". Diseño refinado, integrado en la app: fila rectangular de esquinas redondeadas con fondo verde salvia claro, retrato circular pequeño a la izquierda de la MISMA entrenadora Sofía sonriente de la pantalla izquierda de la referencia, en el centro el rótulo exacto "Hablar con Sofía" en tipografía seminegrita verde petróleo oscuro y a la derecha un icono de micrófono blanco nítido dentro de un círculo de color petróleo oscuro. Sin subtítulo. Este botón debe ser claramente reconocible como un acceso de voz. Ajusta con moderación el espacio vertical para que todo encaje sin solapamiento. Mantén todas las demás secciones incluyendo la navegación inferior completa con sus cuatro iconos y textos "Hoy", "Calendario", "Familia", "Progreso". Conserva el encabezado "HomeGym" arriba y el saludo "Hola, Ana". La pantalla es un diseño de interfaz móvil final, nítido, sin etiquetas explicativas ni elementos cortados.
```

</details>

## Recuperar la versión 1

Usar el procedimiento de [descarga desde el bucket privado](demostraciones.md#recuperar-la-lámina-en-otra-pc) sustituyendo los tres valores iniciales por los siguientes.

```powershell
$destino = 'design/pantallas/sofia-v1.png'
$clave = 'diseno/pantallas/sofia-v1.png'
$hashEsperado = 'F6347E0E46531D8DFFE62D75F3C79B294D9F680FC7DD67753D9ACEF9403FB3CD'
```

<details>
<summary>Descripción utilizada en el generador de imágenes integrado</summary>

```text
Diseña una única lámina horizontal de altísima calidad de UI móvil con TRES capturas verticales completas de una misma app deportiva en español llamada HomeGym, alineadas lado a lado y del mismo tamaño. Formato horizontal 3:2, fondo gris piedra cálido uniforme, márgenes exteriores estrechos, separación regular. Las tres pantallas tienen esquinas curvas y sombra muy tenue, perfectamente frontales, ocupan toda la altura, sin teléfonos físicos, sin perspectiva, sin títulos externos. Estética editorial deportiva premium, tipografía grotesca moderna de gran legibilidad, titulares en negro carbón con peso bold, mucho cuidado de alineación, fondo blanco hueso, verde petróleo muy oscuro como color de acción, coral cálido como acento. Iconos lineales consistentes. Sin barras del sistema. No añadir texto inventado. Usar solo textos breves en español con acentos exactos. Las tres muestran a la MISMA entrenadora adulta ficticia Sofía en 3D hiperrealista, tez morena cálida, pelo oscuro recogido en coleta, camiseta técnica ajustada verde petróleo de manga corta, leggings gris grafito, zapatillas blancas, atlética natural, sin marcas.
Izquierda — cuestionario. Arriba flecha atrás, indicador de progreso coral casi completo y "6 de 7". Un retrato realista de Sofía sonriente desde el pecho sobre un fondo salvia muy claro integrado en la pantalla. Texto pequeño "Soy Sofía, tu coach". Pregunta en negrita grande "¿Cómo te motivo?" Tres filas grandes seleccionables con iconos al lado izquierdo y radios al derecho: "Rétame", "Dame ánimo", "Explícame el porqué". La opción del medio está seleccionada con check y borde petróleo, fondo salvia. Botón inferior grande petróleo "Continuar" con texto blanco.
Centro — página de inicio. Logotipo textual HomeGym arriba izquierda, icono de campana derecha. Saludo grande "Hola, Ana". Selector semanal de siete días L M X J V S D con fechas 14 15 16 17 18 19 20 y 16 marcado en círculo coral. Tarjeta protagonista verde petróleo oscuro, con una foto de Sofía en pose de pie deportiva a la derecha sin tapar texto. A la izquierda texto blanco "Entrenamiento de hoy", título grande "Fuerza en casa", "15 min · Sin equipo" y botón coral "Empezar". Debajo, encabezado "Próxima comida", miniatura de plato apetitoso de arroz con pollo en una fila clara, "Almuerzo" y "Pollo con arroz". Botón delineado "+ Agregar comida". Barra inferior de navegación de 4 iconos sencillos con etiquetas "Hoy", "Calendario", "Familia", "Progreso". Hoy activo.
Derecha — sesión guiada en curso. Flecha atrás, "Serie 1 de 2" y altavoz. Barra de progreso fina coral. Título "Media sentadilla". Área central muy grande con la misma Sofía realista de cuerpo entero en una media sentadilla perfecta sobre fondo claro neutro vista en tres cuartos hacia la derecha, pies separados apoyados en el suelo, brazos al frente, talones apoyados, caderas atrás algo más altas que rodillas, anatomía precisa. Resaltar con una capa anatómica coral translúcida sobre la ropa solo la cara frontal de ambos muslos para mostrar los cuádriceps, de cadera hasta justo por encima de rodilla. Ninguna silueta separada. Debajo una pequeña leyenda con punto coral "Cuádriceps". Contador central grande "3 / 8" y "Repeticiones". Botón inferior petróleo "Pausar" con icono de pausa, junto a botón circular de saltar al siguiente ejercicio. Todo legible y en pantalla. Nada cortado. Priorizar el acabado profesional de app lista para usar, no un póster.
```

</details>

## Identidad visual de HomeGym · E1

Se conservó la dirección B y se concretó en **HG B1-A** con H lima y G blanca sobre grafito, inclinadas y atravesadas por una diagonal. El primer recorrido usa la **opción A de Inicio**, titulares deportivos, diagonales, fotografía de Leo o Sofía, temas claro, oscuro y automático. La elección A para las futuras demostraciones musculares es independiente. Las maquetas anteriores sirven de referencia histórica.

El [inventario de medios](medios-e1.sha256) vincula cada medio de las entregas con su SHA-256. Las claves privadas siguen el patrón `diseno/pantallas/<archivo>`. Ejecutar `.\scripts\recuperar-medios.ps1 -Verificar` con PowerShell 7, AWS CLI y el perfil personal. El script valida la identidad y el propietario, comprueba las sumas y conserva archivos locales diferentes. Después ejecutar `npm.cmd run build`. La lámina `inicio-hg-abc-v1.png` contiene las alternativas originales. Los retratos, las dos fotos de entrenamiento y las láminas de comidas se convierten a WebP localmente. El ícono web se genera a partir del vector de interfaz `public/hg.svg`.

## Referencia de marca previa a E1

Se eligió **B** en la lámina de identidad v1. La referencia central combina una H negra inclinada con corte diagonal sobre verde lima, el nombre HomeGym en letras deportivas y una interfaz grafito con acentos lima. Las alternativas A (casa y pesa) y C (iniciales entrelazadas) quedan como referencia. La imagen es una maqueta. Faltan el arte final del ícono, la variante clara y la validación de contraste. Conservar las cinco secciones acordadas y ambos coaches. La selección del estilo de demostración muscular corresponde a otra comparativa.

Para recuperar la lámina completa, usar la [guía de descarga privada](demostraciones.md#recuperar-la-lámina-en-otra-pc) con estos valores.

```powershell
$destino = 'design/pantallas/homegym-identidad-v1.png'
$clave = 'diseno/pantallas/homegym-identidad-v1.png'
$hashEsperado = '3ADDB59224C04225E2A4CBF3655A09EB86293D5CB8DA2C6A0713FEC4A048E987'
```

## Menú dominicano

Se conserva la opción A de Alimentación. Las fotos ilustrativas se recuperan con el mismo inventario privado. `rd-platos-v1.png` contiene 16 cuadros, `rd-meriendas-v1.png` contiene siete frutas y dos platos y `rd-avena-v1.png` distingue la avena de la quinua de semanas anteriores. El [procesador](../scripts/media.mjs) produce archivos WebP de 252 × 252 píxeles. El [mapa de fotos](../src/ui/DishPhoto.tsx) conserva la asociación de cada título aunque se filtre o cambie de posición. Al faltar un archivo aparece el ícono de respaldo. Para comprobar porciones, revisar la cantidad escrita en la receta.

### Cuestionario B · tarjetas de dos columnas

Se eligió B entre las tres referencias privadas en `diseno/propuestas/cuestionario-v2/` (a.png, b.png, c.png). Se conserva la identidad HG y el encabezado de cada coach. Los originales del cuestionario están en `diseno/pantallas/preguntas-*-v1.png`. Recuperar con `./scripts/recuperar-medios.ps1 -Verificar` y generar las tarjetas con `npm.cmd run predev`. Para recuperar la propuesta usar el mismo bucket de medios y la clave de la propuesta con AWS CLI y `--profile personal`. No subir los archivos a Git.

Cada zona, objeto o ingrediente se marca directamente. Las categorías de alimentos se recorren horizontalmente y las alergias tienen su propio paso obligatorio. La cuerda para saltar queda en objetos de casa y las pesas de mano en equipo. Tener una cuerda no habilita saltos ni altera las restricciones.

## Fotos privadas de Progreso

Tres bocetos con imágenes ficticias. A ordena por fecha en una lista, B muestra una galería de dos columnas con selección y C da prioridad a comparar dos fechas. Se eligió C para dar prioridad a comparar dos fechas. En la implementación se usa el monograma HG B1-A ya aprobado.

Los archivos `fotos-progreso-a-v1.png`, `fotos-progreso-b-v1.png` y `fotos-progreso-c-v1.png` se recuperan con `./scripts/recuperar-medios.ps1 -Verificar`. Cada versión tiene su huella registrada en `docs/medios-e1.sha256`.

## Selector de familias del presupuesto del coach

Tres propuestas del panel exclusivo del propietario, todas con el mismo saldo general ficticio y Ceibas como grupo en edición. A usa una lista desplegable, B usa pestañas y C muestra los saldos en filas seleccionables. **Se eligió C** para comparar los importes disponibles antes de seleccionar un grupo. Solo la fila marcada controla el límite familiar en edición. Los tres archivos `presupuesto-coach-a-v1.png`, `presupuesto-coach-b-v1.png` y `presupuesto-coach-c-v1.png` están bajo `diseno/pantallas/` en S3 privado. El [inventario](medios-e1.sha256) registra sus huellas. Se recuperan desde la raíz con `./scripts/recuperar-medios.ps1 -Verificar`.

## Horas de silencio en Mis recordatorios

Las tres propuestas muestran el mismo intervalo ficticio de 22:00 a 07:00. A muestra los campos junto al interruptor. B resume el horario en una fila que se expande para editar. C abre un editor inferior desde esa fila y aplica el cambio al formulario antes de guardar. **Se eligió B** para ver el intervalo sin abrir el editor. La versión implementada usa el formato de 12 horas solicitado, por ejemplo 10:00 PM – 7:00 AM. El horario de los bocetos se conserva como referencia histórica.

Los archivos `horas-silencio-a-v1.png`, `horas-silencio-b-v1.png` y `horas-silencio-c-v1.png` están en `diseno/pantallas/` del depósito privado de HomeGym. Pueden recuperarse desde la raíz con `./scripts/recuperar-medios.ps1 -Verificar`. El [inventario](medios-e1.sha256) contiene las huellas SHA-256.
