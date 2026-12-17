# Alimentación y compras · E4

Motor local de demostración. La entrada pública es `src/food/index.ts`. Las funciones reciben fechas civiles y devuelven datos nuevos o conservan el estado en un reintento idéntico. No leen el reloj, guardan información ni llaman a servicios.

## Importar una semana aceptada desde E2

Usar `acceptedFoodAgenda(view, profile?)` con la vista activa `AccountView` de E2. El adaptador lee exclusivamente `snapshot.active`, identifica el hogar vigente por el ID del perfil y conserva las fechas, la revisión del plan, los 35 identificadores, turnos, títulos e ingredientes de E1. Incluye los cambios hechos antes de aceptar. La agenda es individual y no registra consumo.

El segundo argumento admite un `FoodProfile` o los campos `id` y `householdId` junto con los datos que ya estén disponibles. Se aplican las restricciones del cuestionario y las adicionales de E4. Solo se usa una porción general cuando se aporta expresamente en `portions`. Cada clave de `portionsByMeal` es el ID de una comida y su valor tiene prioridad sobre la porción general.

- `status === 'review'` conserva la semana en `days` y detalla las incidencias en `meals[].issues`. E1 carece de porciones. Las ausentes se marcan con `missing-portions` y las inválidas con `invalid-portions`. Se indica `unmatched-recipe` si el turno, título y lista ordenada de ingredientes no coinciden exactamente con una receta del catálogo. Se marca `restricted` ante una incompatibilidad. La semana permanece pendiente y no se genera una compra parcial.
- `status === 'ready'` entrega además `menu` para `profileMenu`, `shoppingList` y `plannedDraft`. Para ver o recuperar esta semana se importa el plan aceptado directamente. Reservar `planMenu` para propuestas nuevas o una replanificación solicitada.

Se rechazan las cuentas inactivas, los borradores sin plan aceptado, las discrepancias de perfil u hogar, la falta de dieta o alergias y las semanas mal formadas. La autenticación y el almacenamiento corresponden a E2.

## Flujo de integración

1. El adaptador obtiene de E2 los perfiles autorizados de **un hogar**. En `FoodProfile`, usar `id` y `householdId` de la membresía y `diet` y `allergies` de E1, con `['Ninguna']` cuando corresponda. Aportar `portions` como multiplicador positivo por persona. Las intolerancias e indicaciones se reciben como listas de ingredientes en `intolerances` y `professionalAvoid`.
2. Llamar a `planMenu({period, profiles, shared})`. El período admite `{ start: '2026-12-28', days: 14 }`, también 7 días, o `{ month: '2028-02' }` para el mes completo. Para la semana habitual indicar el lunes inicial. `shared` es opcional. Cada regla incluye `profileIds`, `weekdays` de 0 a 6 y `slots` con los nombres de E1. Se rechazan solapamientos y perfiles de otras casas.
3. Usar `profileMenu(menu, profileId)` para obtener días con las cinco comidas, sus identificadores de E1 y porciones individuales. `menuWeek(menu, date)` recorta al lunes y domingo de esa semana dentro del período. El menú de cocina completo es interno. Las restricciones y el diario son privados.
4. Consultar `dishAlternatives(menu, profiles, mealId)` y aplicar `replaceDish(menu, profiles, mealId, title)` para todos los participantes de ese plato. `changePortions(menu, mealId, portions)` cambia solo la porción individual. Recalcular compras desde el menú resultante.
5. Conservar las exclusiones en cada perfil. Ejemplo de pausa en `exclusions` para un miércoles, `{kind: 'ingredient', name: 'huevo', from: '2026-12-16', duration: 'week'}`. Rige hasta el domingo inclusive según la fecha de cada comida. Usar `'permanent'` para los descartes permanentes y `kind: 'dish'` con el título para un plato concreto. Pasar el menú anterior como segundo argumento de `planMenu` para conservar las selecciones compatibles y sus porciones.
6. Calcular `shoppingList(menu, {householdId, profileIds, pantry, purchased})` una vez para **todo el período**. Omitir `profileIds` para la compra conjunta de todos los participantes. Tanto `pantry` como `purchased` son opcionales y usan cantidades como `{ingredient: 'arroz', unit: 'g', quantity: 200}`. `general` incluye los frescos. Consultar `freshWeeks` para el detalle semanal. Cada línea incluye el total previsto `quantity`, la cantidad cubierta `covered` y el faltante `toBuy`.
7. Mantener un `emptyDiary(profileId)` por persona. Preparar `plannedDraft(menu, profileId, mealId)` o un `MealDraft` de foto, texto, voz o coach con un ID estable por ingesta. Revisar ingredientes y cantidades reales, establecer `ingredientsVerified` e indicar las porciones y `estimatedKcal` de **toda la ingesta**. Una foto dudosa mantiene `portionUncertain` hasta que la persona aclare la cantidad. `reviewMeal(diary, profile, draft)` devuelve las observaciones y el total proyectado cuando hay datos suficientes.
8. Solo después de confirmar, aplicar `confirmMeal(diary, profile, review, true)`. Para corregir, conservar el ID, usar `reviewMeal(diary, profile, draft, 'edit')` y volver a confirmar. Eliminar con `removeMeal(diary, profileId, id)`. Leer `foodDay(diary, menu, date, referenceKcal?)` para las comidas previstas, los registros, el total estimado y las sugerencias pendientes por turno. El saldo solo se calcula con una referencia externa. La revisión permite detectar reintentos y descartar respuestas obsoletas.

## Supuestos de la demostración y pendientes

- El catálogo reutiliza `dailyMeals` y `mealAlternatives`. Se comparan títulos e ingredientes del catálogo, con relaciones explícitas en `catalog.ts`. Un ingrediente desconocido requiere revisión. Una exclusión de gusto solo afecta las propuestas. Una restricción impide también confirmar el borrador incompatible. Falta validar recetas, alérgenos, medidas y datos nutricionales antes del uso real.
- Si no hay plato común se proponen preparaciones individuales marcadas `separate`. Si una persona queda sin opciones se detiene la propuesta con el turno y la fecha afectados.
- Las cantidades de `recipeAmounts` y la clasificación de frescos son ficticias. Cada ingrediente tiene una unidad fija, sin conversiones ni redondeo a paquetes. Se consume primero el stock de las semanas más próximas. Lo comprado se considera disponible y adicional a la despensa. Registrar cada existencia una sola vez. Los sobrantes quedan en `leftovers`. Falta acordar cambios por ausencias y compras ya marcadas.
- El motor no estima calorías, porciones clínicas ni metas. El adaptador aporta los datos revisados. El coach podrá usar el saldo y los turnos pendientes actualizados para proponer ajustes. Corregir un registro mantiene intacto el plan.
- Quedan fuera la interfaz, el reconocimiento de medios, la autorización, la persistencia y la sincronización. El adaptador debe vincular el perfil a la sesión, validar el hogar y guardar los cambios de revisión de forma atómica.

Pruebas aisladas desde la raíz con `.\node_modules\.bin\vitest.cmd run tests/food/ --no-cache --configLoader native`.
