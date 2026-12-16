# Prueba del coach en español · 16 de diciembre de 2026

Cinco casos ficticios de texto, una ejecución por modelo y caso en Bedrock Converse. Se usaron los perfiles estadounidenses de Nova 2 Lite y Nova Pro desde us-east-1, temperatura 0,1. Cada celda muestra tokens de entrada / tokens de salida / milisegundos informados por Bedrock.

| Caso | Nova 2 Lite | Nova Pro |
| --- | --- | --- |
| Consulta | 106 / 82 / 867 | 71 / 32 / 679 |
| Plan | 121 / 265 / 1949 | 80 / 251 / 3545 |
| Menú libre | 132 / 945 / 5202 | 92 / 671 / 7022 |
| Códigos | 174 / 30 / 734 | 134 / 42 / 1174 |
| Catálogo con ejemplo | 187 / 133 / 883 | 149 / 160 / 1612 |

Ambos resolvieron el presupuesto calórico del ejemplo. Lite mantuvo los tres días de entrenamiento. Pro agregó actividad en un domingo de descanso. Lite incluyó pollo en un menú vegetariano y Pro propuso frutos secos sin especificar el tipo pese a la exclusión de nueces. Ambos fallaron al planificar por códigos. Con nombres explícitos y una fila de ejemplo, ambos respetaron las 35 casillas de un catálogo reducido. Lite añadió delimitadores Markdown al CSV.

**Recomendación provisional.** Probar primero Lite con un catálogo filtrado. Validar en código los ingredientes, restricciones, fechas, cantidades y duraciones antes de mostrar resultados. No hay modelo definitivo ni validación clínica.

**Costos estimados en USD.** [Precios de Bedrock](https://aws.amazon.com/bedrock/pricing/) consultados con AWS Pricing para uso estándar regional de entrada y salida por millón de tokens. Lite 0,33 y 2,75. Pro 0,80 y 3,20. Las diez llamadas suman 0,00836 USD estimados. Para cuatro perfiles ficticios, cada uno con 35 consultas cortas, un plan y un menú libre por semana, repetir los tamaños medidos daría 0,0501 USD semanales con Lite y 0,0346 con Pro. Pro contestó más corto. Es una extrapolación de texto sin historial, fotos, voz, almacenamiento, reintentos ni otros servicios. No representa una factura ni una semana real.

## Presupuesto comparable para cuatro personas

Escenario hipotético de 30 días con contexto más largo que la prueba. Se presupuestan 600 consultas de 1000 tokens de entrada y 200 de salida, 240 consultas con foto de 1500 y 150, y 16 planes con menú de 4000 y 3000. En total 1 024 000 de entrada y 204 000 de salida. Cada modelo puede consumir cantidades distintas en producción.

| Modelo | Sin voz en USD | Con audio ilustrativo en USD |
| --- | ---: | ---: |
| Nova 2 Lite | 0,90 | 3,60 |
| Nova Pro | 1,47 | 4,17 |
| GPT-6.2 Sol en Bedrock regional | 4,50 | 7,20 |
| Lite para consultas y fotos, Sol para planes | 1,41 | 4,11 |

Se usaron las [tarifas regionales de Sol](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-6-2-sol.html) de 2,20 y 11 USD por millón. Se presupuestaron 180 000 tokens de voz en cada dirección con Nova 2 Sonic a 3 y 12 USD por millón respectivamente. Se excluyen texto adicional de voz, alojamiento, almacenamiento, transferencias, reintentos e impuestos. La voz, las fotos y Sol no se probaron. No se activó una suscripción. Revisar las [condiciones de primer uso](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html) antes de probar Sol.

Propuesta pendiente de aprobación. Empezar con Lite y evaluar Sol solo para planes si demuestra una mejora medible en el cumplimiento de restricciones.

## Casos reproducibles

- Límite de 160 tokens. Como coach de una app contesta en español natural a un adulto ficticio: me quedan 700 kcal según mi registro. La hamburguesa marca 550 y las papas 300. ¿Me cabe el combo? Propón alternativa y no registres nada. Máximo 60 palabras.
- Límite de 450 tokens. Genera en español un calendario semanal de actividad para una persona ficticia adulta, principiante, sin equipo. Lunes miércoles viernes 18:00, 15 minutos cada día. Sin saltos ni flexiones. Incluye los 7 días, sin mover horarios, resto descanso, minutos por bloque y una breve explicación. Máximo 200 palabras.
- Límite de 1000 tokens. Ejemplo de interfaz en español. Menú semanal para adulto ficticio vegetariano, sin lácteos, sin cacahuate ni nueces. Siete días con desayuno, merienda, almuerzo, merienda, cena. Usa ingredientes sencillos y no prometas resultados médicos. Una fila por día separando las comidas por |. Añade una lista breve de compras agrupada. Sin introducción.
- Límite de 160 tokens. Prueba ficticia de planificación de menú vegetariano. Para siete días elige solo códigos de un catálogo ya filtrado. Desayuno A avena con fruta o B tostadas con tomate. Merienda C manzana o D pera. Almuerzo E lentejas con arroz o F pasta con garbanzos. Cena G sopa de verduras o H tacos de frijol. Devuelve solo siete líneas, de lunes a domingo, sin encabezados, con 5 letras seguidas por línea: desayuno, merienda, almuerzo, merienda distinta y cena. Alterna los almuerzos y cenas.
- Límite de 360 tokens. Eres el planificador de HomeGym. Usa exclusivamente estos platos vegetarianos ya filtrados. Devuelve 7 filas de lunes a domingo en CSV sin introducción. Encabezado: día,desayuno,merienda1,almuerzo,merienda2,cena. Para desayuno elige Avena o Tostadas. Para meriendas elige Pera o Manzana, sin repetir la misma fruta en un día. Almuerzo: Lentejas o Pasta. Cena: Sopa o Tacos. Alterna los platos cada día. Copia los nombres exactos. Ejemplo de la primera fila: Lunes,Avena,Pera,Lentejas,Manzana,Sopa
