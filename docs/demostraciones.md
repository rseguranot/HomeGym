# Cómo mostrar los músculos durante un ejercicio

## Qué se quiere comprobar

La persona debe poder ver cómo se hace cada ejercicio, cuántas repeticiones le corresponden y qué zona trabaja. La primera lámina compara el mismo momento de una media sentadilla. El coral destaca los cuádriceps como ejemplo. El contador es ficticio. La lámina sirve para elegir la presentación visual y queda pendiente validar la técnica y el mapa muscular antes de usarlos para entrenar.

| Opción | Personaje | Mapa muscular | Consideración de diseño |
| --- | --- | --- | --- |
| A | Realista | Sobre el cuerpo | El resaltado debe seguir la superficie del personaje al moverse. |
| B | Realista | Silueta aparte | La silueta puede mantenerse fija. Reduce el espacio para la demostración. |
| C | Ilustrado | Sobre el cuerpo | Permite ver el músculo y la postura en el mismo lugar. Hay que alinear el color y la animación. |
| D | Ilustrado | Silueta aparte | Permite reutilizar un mapa fijo para muchos movimientos sin animar el resaltado. |

## Preferencia de diseño

Se elige **A, personaje realista con resaltado sobre el cuerpo**, como punto de partida. Permite observar la postura y la zona trabajada en el mismo lugar. Las cuatro opciones permiten reproducir una demostración guardada sin consumir tokens de IA. Sigue pendiente comparar el esfuerzo de creación y las correcciones que puede requerir el realismo en movimiento.

**Personaje según el perfil.** Cada ejercicio tendrá una demostración realista femenina y otra masculina. La app mostrará la que corresponda al género indicado por la persona en su perfil. La primera lámina ilustra solo la versión masculina. Queda pendiente preparar la femenina.

Antes de producir la biblioteca se propone probar una sola media sentadilla en el teléfono con ambos personajes. Comprobar que el resaltado sigue al muslo, que se distinguen las articulaciones y que el contador se lee de un vistazo. Registrar el tiempo de producción y el tamaño del archivo. Todavía no se ha elegido la técnica de animación.

La propuesta es preparar una demostración por ejercicio y variante, reutilizarla en cada perfil y controlar series, repeticiones y descansos desde la app. Reproducir un archivo ya preparado no requiere consultar un modelo de IA. Conviene medir por separado la generación inicial, las consultas al coach y los costos de almacenamiento y transferencia de [Amazon S3](https://aws.amazon.com/s3/pricing/). Una copia local en el dispositivo permitiría evitar descargas repetidas.

## Tres secuencias para elegir el encuadre

Las láminas de consulta del 17 de diciembre muestran a Leo y Sofía en inicio, bajada y subida, con el cuádriceps resaltado sobre el personaje. A usa perfil lateral, B usa una sola cámara en tres cuartos y C muestra ambos ángulos simultáneos. Se eligió B para ver ambas piernas sin dividir la pantalla. Quedan por comprobar la técnica y la sincronía en movimiento continuo. Las láminas son referencias de diseño.

Las tres imágenes se generaron con la herramienta integrada, usando la misma descripción de los entrenadores ficticios, tres instantes de una media sentadilla y fondo de estudio. La descripción cambia el encuadre de cada lámina. En C las dos vistas corresponden al mismo instante.

| Lámina | Clave en el bucket privado de medios | SHA-256 |
| --- | --- | --- |
| A | `diseno/ejercicios/media-sentadilla/secuencia-a-v1.png` | `4D358F7E0C3B0B049134A71C2A54969568FDF9BBB882B799C9B27B63265AF501` |
| B | `diseno/ejercicios/media-sentadilla/secuencia-b-v1.png` | `A95485DE2AB6F88CBDCD0E8495FE2B0EE6C883EA9C49CECBE96A917161955B61` |
| C | `diseno/ejercicios/media-sentadilla/secuencia-c-v1.png` | `0AB2B17CC4B5AF883DA7F401FD098B8068542E0B2A310834695CC8E884AE536A` |

La lámina B está en el inventario de medios. `./scripts/recuperar-medios.ps1 -Verificar` la recupera en `design/ejercicios/media-sentadilla/`. `npm.cmd run prebuild` crea los seis fotogramas WebP de Leo y Sofía. Para recuperar A o C usar el comando de abajo con la clave y el SHA-256 de la tabla. En `$destino`, reemplazar `diseno/` por `design/`. La cuenta y el propietario esperado se validan con el perfil `personal`.

## Probar la guía de media sentadilla

En Entrenamiento → Biblioteca de ejercicios, abrir **Media sentadilla** y elegir **Reproducir demostración**. El ciclo no registra series ni repeticiones. Con movimiento reducido se pueden seleccionar **Inicio**, **Bajada** y **Subida** manualmente.

Durante una serie de media sentadilla, las tres fases siguen el reloj de la repetición y se detienen al pausar. **Repetir demostración** muestra un ciclo al ritmo elegido y mantiene el conteo en pausa. Si falta un fotograma, el reproductor ofrece la guía fija disponible o el texto. El simulador publica los seis fotogramas WebP de personajes ficticios. Las láminas originales están en el bucket privado.

## Recuperar la lámina en otra PC

- Primera versión, 16 de diciembre de 2026. Imagen estática PNG producida con la herramienta integrada de generación de imágenes.
- S3 privado en `us-east-1`. Clave `diseno/ejercicios/media-sentadilla/comparativa-v1.png`. Para una revisión nueva se usará otra clave, por ejemplo `comparativa-v2.png`.
- SHA-256 de la primera versión, verificado al subirla, `A6E02D4147E66C10B7217732CF3F9574D50F6C4C92A10EE11D701720CD153D19`.

Desde la raíz del proyecto en PowerShell, con el perfil personal configurado y acceso autorizado, este bloque localiza el bucket por su prefijo y verifica la descarga. Se detiene si hay varios candidatos o si el archivo local ya existe.

```powershell
$destino = 'design/ejercicios/media-sentadilla/comparativa-v1.png'
$clave = 'diseno/ejercicios/media-sentadilla/comparativa-v1.png'
$hashEsperado = 'A6E02D4147E66C10B7217732CF3F9574D50F6C4C92A10EE11D701720CD153D19'
$cuenta = aws sts get-caller-identity --profile personal --query Account --output text
if ($LASTEXITCODE -ne 0 -or $cuenta -notmatch '^\d{12}$') { throw 'Revisa el perfil personal.' }
$buckets = @(aws s3api list-buckets --profile personal --query "Buckets[?starts_with(Name, 'homegym-visuals-')].Name" --output json | ConvertFrom-Json | ForEach-Object { $_ })
if ($LASTEXITCODE -ne 0 -or $buckets.Count -ne 1) { throw 'Revisa los buckets de HomeGym en la cuenta personal.' }
if (Test-Path -LiteralPath $destino) { throw 'La copia local ya existe.' }
New-Item -ItemType Directory -Path (Split-Path -Path $destino -Parent) -Force | Out-Null
aws s3api get-object --profile personal --region us-east-1 --bucket $buckets[0] --expected-bucket-owner $cuenta --key $clave $destino --no-cli-pager
if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $destino -Algorithm SHA256).Hash -ne $hashEsperado) { throw 'No se pudo verificar la imagen.' }
```

La carpeta local `design/` está excluida de Git. El bucket tiene habilitado el bloqueo de acceso público y el cifrado SSE-S3. Mantener las transferencias por HTTPS y limitar los permisos a quienes necesiten trabajar con estos objetos.

<details>
<summary>Descripción exacta utilizada para generar la comparativa</summary>

```text
Crea UNA lámina de comparación de diseño visual profesional para la aplicación de entrenamiento HomeGym. Imagen casi cuadrada de alta resolución, ligeramente vertical 4:5. Divídela en una cuadrícula perfectamente alineada de 2 columnas y 2 filas, cuatro escenas del MISMO ejercicio, identificadas A B C D en orden de lectura. Que sea muy fácil comparar a un vistazo las alternativas de personaje y la posición del mapa muscular. A sangre, fondo marfil muy claro, divisores finos gris cálido, diseño deportivo editorial minimalista de marca premium, tipografía sans serif negra seminegrita grande y clara. Sin biseles de teléfonos, sin encabezado general, sin párrafos. Cada cuadrante es una vista del reproductor de ejercicio con una letra dentro de un círculo negro y un rótulo exacto arriba, abajo una discreta barra horizontal de reproducción con un pequeño icono triangular y el texto legible "Media sentadilla   3 / 8". Los atletas ocupan casi todo el espacio útil de cada cuadrante, con pies y cabeza completamente visibles y una sutil sombra de contacto.
Usa exactamente la misma pose y el mismo ángulo en las cuatro celdas. Adulto ficticio de unos 32 años, tez morena cálida, cabello negro corto con textura, complexión atlética natural, camiseta ajustada azul petróleo oscuro, pantalón deportivo corto gris grafito, zapatillas blancas limpias sin logos. Demuestra la fase baja de una media sentadilla sin equipo sobre suelo plano, visto de tres cuartos casi de perfil, mirando a la derecha. Caderas atrás y ligeramente por encima de las rodillas, talones apoyados, ambas rodillas flexionadas siguiendo las puntas de los pies, espalda neutra, brazos rectos extendidos hacia el frente a la altura de los hombros para equilibrarse, anatomía correcta. Ambas piernas visibles.
Arriba izquierda, encabezado "A   Realista · Sobre el cuerpo". Personaje 3D muy realista, aspecto humano natural, luz de estudio suave. Superponer sobre la parte anterior de AMBOS muslos únicamente un mapa anatómico simplificado color coral anaranjado luminoso, con forma estilizada de los haces del cuádriceps, que siga el volumen del muslo por encima de la ropa desde la cadera hasta justo antes de la rótula. No colorear la rodilla, la pantorrilla ni la parte trasera del muslo. Sin silueta auxiliar.
Arriba derecha, encabezado "B   Realista · Silueta aparte". Repetir el mismo atleta 3D realista, SIN NINGÚN resaltado en su cuerpo ni ropa. A su derecha, con separación y sin solapamiento, añadir una única silueta anatómica plana gris pizarra, de pie, de frente, brazos separados, sin rasgos faciales, a media escala respecto al atleta. Resaltar en esta silueta solamente las dos caras delanteras de los muslos en coral, en forma de cuádriceps.
Abajo izquierda, encabezado "C   Ilustrado · Sobre el cuerpo". Misma pose y atuendo, pero el atleta está dibujado en una ilustración vectorial deportiva 2D de alta calidad, anatomía natural, líneas muy limpias, masas de color planas, sombras en dos tonos y facciones simplificadas. Superposición CORAL sobre la parte ANTERIOR de ambos muslos del personaje, igual que A. Sin silueta auxiliar.
Abajo derecha, encabezado "D   Ilustrado · Silueta aparte". Mismo personaje ilustrado en 2D que C, pero sin color coral alguno en él. A su derecha la misma silueta frontal gris con los dos cuádriceps resaltados en coral que en B.
La diferencia de estilo realista arriba vs ilustrado abajo debe ser inequívoca. La diferencia de ubicación del mapa integrado a la izquierda vs silueta auxiliar a la derecha debe ser inequívoca. Solo una silueta por celda derecha. Sin texto adicional, sin marcas de agua, sin equipamiento, sin flechas, sin adornos.
```

</details>
