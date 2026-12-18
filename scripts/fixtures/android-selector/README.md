# Ensayo Android del selector de APK

El ensayo usa las APK Release efímeras de CI y el perfil ficticio de Ana. Conserva el plugin nativo, el puente Capacitor y la interfaz de actualización. La única simulación es la respuesta del manifiesto. La compilación normal no importa estos archivos.

1. Firmar la APK actual. Compilar la web anterior con su propia versión y `VITE_ANDROID_UPDATE_URL=https://android-selector.example.test/updates/version.json`.
2. Antes de empaquetar la APK anterior, generar la copia de `index.html` para sus recursos nativos. Pasar la APK posterior ya firmada y su versión. El inyector lee sus bytes, calcula el SHA-256 y escribe el HTML por salida estándar. Incorporar ese HTML solo en la APK anterior del ensayo.

```powershell
node scripts/fixtures/android-selector/manifest.mjs $indexAnterior $currentApk $versionActual
```

3. En el ensayo de migración, después de guardar el plan de Ana y antes de ejecutar `adb install -r`, llamar al arnés. Puede partir de Inicio o Progreso. El emulador debe tener instalada la APK anterior con Ana activa.

```powershell
node scripts/probar-selector-android.mjs --anterior $priorApk --actual $currentApk --serial $SerialEmulador
if ($LASTEXITCODE -ne 0) { throw 'Falló el ensayo del selector Android.' }
```

El arnés comprueba la cancelación y la verificación de la APK seleccionada desde Descargas. En Android 16 primero presenta, con el mismo nombre, la APK firmada de la versión anterior. Exige un rechazo nuevo por SHA-256 del proceso de HomeGym, un aviso en la app y el instalador deshabilitado. Después selecciona la APK anunciada y comprueba que se habilite el botón de instalación sin cambiar todavía la versión. Retira el archivo que copió a Descargas y la captura de accesibilidad. El ensayo de migración puede continuar con el reemplazo por ADB.

## Ensayo opcional del permiso y del instalador

En un AVD desechable, con la instalación desde HomeGym desactivada, ejecutar este paso inmediatamente después del selector. Mantener HomeGym en primer plano y conservar la misma sesión verificada.

```powershell
node scripts/probar-instalador-android.mjs --anterior $priorApk --actual $currentApk --serial $SerialEmulador
if ($LASTEXITCODE -ne 0) { throw 'Falló el ensayo del instalador Android.' }
```

El arnés toca Instalar actualización, exige el aviso de permiso y comprueba que HomeGym siga en primer plano con la misma versión. Después abre Ajustes como acción explícita de prueba y toca el interruptor de la fuente HomeGym. Vuelve a la app, reintenta con la verificación existente y toca la confirmación del instalador del sistema. El código y la versión se comprueban antes y después de confirmar.

Para ejecutar juntas la firma efímera, el selector y la actualización desde la app, invocar `scripts/verificar-release-ci.ps1 -SerialEmulador $SerialEmulador -ProbarSelector -ProbarInstalador`. En ese recorrido el instalador sustituye `adb install -r` y se conservan las comprobaciones posteriores del plan de Ana. La descarga desde el portal y TLS quedan fuera de este ensayo.
