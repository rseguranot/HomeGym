# Menú dominicano, descansos y ejercicios por tiempo

Rama `codex/calendario-menu-rd` · 17 de diciembre de 2026. El [plan maestro](plan-desarrollo.md) mantiene la prioridad de las siete entregas. Esta iteración integra cambios en E1, E2, E3 y E4 sobre el simulador de E5.

## Recorrido en Windows

Con Git, Node.js 26 y PowerShell 7, desde la raíz de una copia limpia de HomeGym, ejecutar los siguientes comandos. El paso de recuperación requiere AWS CLI con el perfil personal y acceso al bucket privado. Puede omitirse para usar los íconos de respaldo.

```powershell
git fetch origin
git switch codex/calendario-menu-rd
git pull --ff-only
npm.cmd ci
.\scripts\recuperar-medios.ps1 -Verificar
npm.cmd run simulator
```

El [simulador habitual](http://127.0.0.1:4188/simulador/) conserva las semanas existentes. Para probar en paralelo con una base local distinta, ejecutar en otra terminal y abrir [el segundo simulador](http://127.0.0.1:4189/simulador/).

```powershell
npm.cmd run predev
npx.cmd vite --config vite.simulator.config.ts --host 127.0.0.1 --port 4189 --strictPort
```

1. Seleccionar **Abrir ejemplo con Ana**, revisar el análisis y pulsar **Aceptar mi plan**. La semana de ejemplo incluye abdomen y pecho. Las cuentas y el coach son simulados.
2. En **Inicio** elegir el lunes y tocar **Ver rutina**. Revisar la plancha de rodillas por tiempo. Una molestia deja el ejercicio en pausa y requiere una decisión expresa para continuar. Los [siete movimientos de piso](ejercicios-proximos.md) tienen guía textual. El cronómetro conserva su velocidad al cambiar el ritmo del conteo.
3. En **Inicio** elegir **Programar descanso** desde el lunes hasta el miércoles. Permanecen las cinco comidas por día. Recargar y reactivar solo el lunes. El miércoles debe seguir en descanso. Las fechas son inclusivas y se guardan por perfil sin motivo del viaje. Los intervalos futuros se aplican al aceptar una semana que los incluya. El registro tardío de una sesión ya realizada se valida contra la rutina original sin reactivar el día.
4. En **Alimentación** abrir una merienda, ajustar las porciones y contrastar la cantidad con **Compras**. Hay 13 desayunos, 11 meriendas de una sola fruta y 13 platos para almuerzo y cena. Una mandarina o 120 g de lechosa son ejemplos editables. La foto ilustra el alimento y la cantidad se lee en la receta.
5. Usar un perfil ficticio nuevo para recorrer el cuestionario. Combinar zonas, capacidades, próxima meta y formas de motivación. Registrar objetos disponibles y elegir alimentos que se quieren evitar. Las restricciones también aplican a los cambios de desayuno, períodos ampliados y platos compartidos. Se conservan los menús antiguos aceptados. Ver [catálogo y compatibilidad](../src/food/README.md).

## Reglas y límites

- Peso y estatura son opcionales para adultos. La duración sugerida es una regla de demostración por frecuencia y experiencia. Se puede cambiar antes de continuar. La siguiente meta aparece en el análisis y su transición automática queda pendiente.
- Las porciones son editables por comida. Falta validar el cálculo individual según objetivo, actividad, medidas, edad y contexto nutricional. El registro de medidas no activa una dieta. Las referencias personales inspiraron combinaciones habituales sin incorporar expedientes ni imágenes originales.
- Las opciones con silla o botellas requieren comprobaciones previas de estabilidad y disponibilidad. El cuestionario ya recoge esos objetos. El sistema evita asignar cargas o indicar tratamientos para un dolor. La prioridad de abdomen y cintura orienta la selección de ejercicios sin prometer pérdida de grasa localizada.
- El simulador funciona en la computadora donde se ejecuta. Para probar por internet queda pendiente configurar un entorno privado con control de acceso. Evitar publicar el laboratorio de cuentas. El flujo de GitHub Actions comprueba la APK de depuración sin fotos privadas. Sigue pendiente la prueba en teléfonos físicos con la firma de actualización.

## Verificación y continuidad

El integrador 00 mantiene los contratos, la lógica de fechas, la integración de las cuentas y la publicación. 01 entregó los controles del cuestionario y el reproductor. 02 entregó la lógica de personalización. 03 adaptó los recorridos móviles. 04 entregó los bloques de plancha y las sustituciones. 05 entregó los platos, filtros, recetas y compras.

En la integración de [03faa64](https://github.com/rseguranot/HomeGym/commit/03faa64751f952386d81953f54f9f2dd6db67108) se verificaron localmente 897 pruebas de Vitest, 48 recorridos web, 12 del simulador y 8 de cuentas. Se compilaron la API y la web y se sincronizó Capacitor. Para repetir con los navegadores instalados, ejecutar en orden.

```powershell
npm.cmd test -- --maxWorkers=5
npm.cmd run api:build
npm.cmd run android:sync
npx.cmd playwright install chromium webkit
npm.cmd run test:e2e -- --workers=2
npm.cmd run test:simulator -- --workers=2
npm.cmd run test:accounts -- --workers=2
```

Como referencias para ampliar el catálogo se consultaron [platos dominicanos](https://dominicana.do/comida-tipica/) y un [recetario dominicano de pollo](https://www.recetasnestle.com.do/sites/default/files/2021-08/recetario%20POLLO_compressed_0.pdf). Para ajustes de una sesión se revisaron la [guía de Freeletics](https://help.freeletics.com/hc/en-us/articles/360003933780-Adapt-your-Bodyweight-training-session) y la [ficha de AnatolyFit](https://apps.apple.com/gb/app/anatolyfit/id6791951119). La comparación se basó en material publicado. No se instalaron esas aplicaciones.
