# HomeGym en el navegador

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
