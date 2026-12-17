# Instrucciones de HomeGym

- Para las entregas paralelas, 04 mantiene `src/training`, 05 mantiene `src/food` y 06 mantiene `src/progress`. Cada chat mantiene sus pruebas homónimas. El integrador conserva `src/integration` y las pruebas entre entregas. Coordinar cambios de contratos en el chat 00 antes de editar archivos compartidos.

- El chat 00 coordina HomeGym y mantiene el plan maestro en docs/plan-desarrollo.md. Revisa las entregas y gestiona contratos, dependencias, Git y publicación. Los chats 01, 02 y 03 se encargan de interfaz, lógica de datos y Android respectivamente. Usar ramas codex/ con directorios aislados o archivos exclusivos en una carpeta compartida. Cada chat informa pruebas y bloqueos al integrador.
- Para toda decisión visual nueva, presentar en el chat integrador exactamente tres imágenes A, B y C comparables (o tres secuencias para movimiento). Esperar elección antes de implementar ese diseño. Avanzar en lo independiente. Respetar identidad B, logo HG B1-A de corte diagonal, grafito y lima. Aplicar el sistema A de tipografía deportiva y diagonales en E1. En Alimentación se aprobó la opción A con próxima comida destacada, cinco turnos, Agregar comida y Compras. La elección A de ejercicios es independiente y corresponde a un personaje realista con resaltado muscular.

- Trabaja y responde en español. Conserva los nombres de archivos, comandos e identificadores técnicos.
- Al retomar el proyecto, lee `README.md` y revisa los últimos cambios. Mantén al día en GitHub las decisiones, sus motivos, los pendientes y el punto desde el que se puede continuar en otra computadora.
- Distingue las preferencias confirmadas, el comportamiento del prototipo y las propuestas. La apariencia y las opciones iniciales del prototipo se pueden reconsiderar.
- Usa AWS CLI con `--profile personal` para este proyecto. Comprueba la identidad antes de modificar recursos. Si falta el perfil en otra máquina, evita recurrir automáticamente a `default` o a perfiles de trabajo.
- Guarda diseños, imágenes y videos en S3 privado. En GitHub documenta cómo localizar y recuperar cada versión sin incluir credenciales ni enlaces firmados.
- Trata el repositorio como público. Omite conversaciones privadas, capturas personales, datos corporales, historiales reales, secretos y archivos de configuración local. Usa ejemplos ficticios en pruebas y documentación.
