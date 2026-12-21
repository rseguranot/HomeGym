package com.rseguranot.homegym;

import android.app.Activity;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.Signature;
import android.content.res.Resources;
import android.content.res.XmlResourceParser;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.TypedValue;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserException;

@CapacitorPlugin(name = "AndroidUpdate")
public class AndroidUpdatePlugin extends Plugin {
    private static final String LOG_TAG = "HomeGymAndroidUpdate";
    private static final String ANDROID_NS = "http://schemas.android.com/apk/res/android";
    private static final long MAX_BYTES = 100L * 1024 * 1024;
    private static final long RETENTION_MS = 15L * 60 * 1000;
    private static final int MAX_COPIES = 3;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    // Consultados y modificados únicamente en el hilo principal.
    private boolean selecting;
    private boolean destroyed;
    private Verified verified;

    private record Verified(File file, String ticket, long expiresAt) {}

    private enum VerificationStage {
        PICKER_RESULT, PRIVATE_STORAGE, DOCUMENT_COPY, DOCUMENT_SIZE, DIGEST,
        PACKAGE_READ, PACKAGE_ID, VERSION_NAME, VERSION_CODE, SIGNERS,
        MANIFEST_READ, MANIFEST_ID, SPLIT
    }

    private static final class RejectedApk extends IOException {
        private final VerificationStage stage;

        private RejectedApk(VerificationStage stage) {
            this.stage = stage;
        }
    }

    private static void rejectVerification(PluginCall call, String message, String code, VerificationStage stage) {
        // Solo se registra el nombre fijo de la etapa. Las excepciones de Android
        // y de los proveedores pueden incluir rutas o URI y no se propagan.
        Log.w(LOG_TAG, "rejected stage=" + stage.name());
        JSObject details = new JSObject();
        details.put("stage", stage.name());
        call.reject(message, code, details);
    }

    @PluginMethod
    public void selectAndVerify(PluginCall call) {
        String version = call.getString("version");
        String sha256 = call.getString("sha256");
        if (version == null || !version.matches("(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)")
                || sha256 == null || !sha256.matches("[0-9a-fA-F]{64}")) {
            call.reject("Versión o SHA-256 inválidos.", "INVALID_METADATA");
            return;
        }
        main.post(() -> {
            if (destroyed || selecting || getActivity().isFinishing()) {
                call.reject("Hay una selección en curso o la pantalla ya se cerró.", "UNAVAILABLE");
                return;
            }
            forgetSelection();
            selecting = true;
            Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            picker.addCategory(Intent.CATEGORY_OPENABLE);
            // Algunos proveedores clasifican las APK como application/octet-stream.
            picker.setType("*/*");
            try {
                startActivityForResult(call, picker, "documentSelected");
            } catch (RuntimeException error) {
                selecting = false;
                call.reject("No se pudo abrir el selector de archivos.", "PICKER_UNAVAILABLE");
            }
        });
    }

    @ActivityCallback
    private void documentSelected(PluginCall call, ActivityResult result) {
        if (call == null || destroyed) {
            selecting = false;
            return;
        }
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            selecting = false;
            call.resolve(status("cancelled"));
            return;
        }
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null
                || !"content".equals(uri.getScheme())) {
            selecting = false;
            rejectVerification(call, "No se recibió un documento válido.", "INVALID_DOCUMENT", VerificationStage.PICKER_RESULT);
            return;
        }
        Context context = getContext().getApplicationContext();
        worker.execute(() -> verifySelection(context, uri, call));
    }

    private void verifySelection(Context context, Uri uri, PluginCall call) {
        File copy = null;
        VerificationStage stage = VerificationStage.PRIVATE_STORAGE;
        try {
            File directory = new File(context.getFilesDir(), "verified-updates");
            if (!directory.isDirectory() && !directory.mkdir()) throw new IOException("Directorio");
            File[] files = directory.listFiles();
            if (files == null) throw new IOException("Inventario");
            int retained = 0;
            for (File file : files) {
                if (file.isFile() && file.getName().matches("[a-f0-9-]{36}\\.apk")) {
                    if (System.currentTimeMillis() - file.lastModified() < RETENTION_MS || !file.delete()) retained++;
                }
            }
            if (retained >= MAX_COPIES) throw new IOException("Copias pendientes");
            copy = new File(directory, UUID.randomUUID() + ".apk");
            if (!copy.createNewFile()) throw new IOException("Destino");
            stage = VerificationStage.DOCUMENT_COPY;
            byte[] expected = decodeDigest(call.getString("sha256"));
            copyAndCheckDigest(context, uri, copy, expected);
            stage = VerificationStage.PACKAGE_READ;
            checkPackage(context, copy, call.getString("version"));
            Verified next = new Verified(copy, UUID.randomUUID().toString(), SystemClock.elapsedRealtime() + RETENTION_MS);
            main.post(() -> {
                selecting = false;
                if (destroyed) {
                    next.file().delete();
                    return;
                }
                verified = next;
                main.postDelayed(() -> {
                    if (verified == next) forgetSelection();
                }, RETENTION_MS);
                JSObject response = status("verified");
                response.put("ticket", next.ticket());
                call.resolve(response);
            });
        } catch (IOException | PackageManager.NameNotFoundException | NoSuchAlgorithmException | RuntimeException error) {
            if (copy != null) copy.delete();
            VerificationStage failure = error instanceof RejectedApk rejected ? rejected.stage : stage;
            main.post(() -> {
                selecting = false;
                if (!destroyed) rejectVerification(call, "La APK no cumple la verificación de actualización.",
                        "VERIFICATION_FAILED", failure);
            });
        }
    }

    private static byte[] decodeDigest(String value) {
        byte[] bytes = new byte[32];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(value.substring(2 * i, 2 * i + 2), 16);
        }
        return bytes;
    }

    private static void copyAndCheckDigest(Context context, Uri uri, File copy, byte[] expected)
            throws IOException, NoSuchAlgorithmException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        long total = 0;
        try (InputStream input = context.getContentResolver().openInputStream(uri);
                FileOutputStream output = new FileOutputStream(copy)) {
            if (input == null) throw new IOException("Documento");
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_BYTES) throw new RejectedApk(VerificationStage.DOCUMENT_SIZE);
                if (Thread.currentThread().isInterrupted()) throw new IOException("Copia interrumpida");
                digest.update(buffer, 0, count);
                output.write(buffer, 0, count);
            }
        }
        if (total == 0) throw new RejectedApk(VerificationStage.DOCUMENT_SIZE);
        if (!MessageDigest.isEqual(digest.digest(), expected)) throw new RejectedApk(VerificationStage.DIGEST);
    }

    @SuppressWarnings("deprecation")
    private static void checkPackage(Context context, File copy, String version)
            throws RejectedApk, PackageManager.NameNotFoundException {
        PackageManager manager = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo candidate = manager.getPackageArchiveInfo(copy.getPath(), flags | PackageManager.GET_META_DATA);
        PackageInfo installed = manager.getPackageInfo(context.getPackageName(), flags);
        if (candidate == null || candidate.applicationInfo == null) throw new RejectedApk(VerificationStage.PACKAGE_READ);
        if (!installed.packageName.equals(candidate.packageName)) throw new RejectedApk(VerificationStage.PACKAGE_ID);
        if (!version.equals(candidate.versionName)) throw new RejectedApk(VerificationStage.VERSION_NAME);
        if (versionCode(candidate) <= versionCode(installed)) throw new RejectedApk(VerificationStage.VERSION_CODE);
        if (candidate.splitNames != null && candidate.splitNames.length > 0) throw new RejectedApk(VerificationStage.SPLIT);
        if (!sameSigners(currentSigners(installed), currentSigners(candidate))) throw new RejectedApk(VerificationStage.SIGNERS);
        checkStandaloneManifest(manager, candidate, copy);
    }

    private static void checkStandaloneManifest(PackageManager manager, PackageInfo candidate, File copy)
            throws RejectedApk {
        if (candidate.applicationInfo.metaData != null
                && candidate.applicationInfo.metaData.getBoolean("com.android.vending.splits.required")) {
            throw new RejectedApk(VerificationStage.SPLIT);
        }
        Optional<VerificationStage> failure;
        try {
            if (Build.VERSION.SDK_INT >= 35) {
                // Abrir el manifiesto del archivo exacto, fuera de la búsqueda
                // de recursos que también incluye el framework y sus APK.
                failure = manager.parseAndroidManifest(copy, xml -> inspectManifest(xml, candidate.packageName));
            } else {
                candidate.applicationInfo.sourceDir = copy.getPath();
                candidate.applicationInfo.publicSourceDir = copy.getPath();
                Resources resources = manager.getResourcesForApplication(candidate.applicationInfo);
                // El ícono del paquete señala su propio contenedor, no el primer
                // AndroidManifest.xml que la búsqueda general pueda encontrar.
                int icon = candidate.applicationInfo.icon;
                if (icon == 0 || !candidate.packageName.equals(resources.getResourcePackageName(icon))) {
                    throw new RejectedApk(VerificationStage.MANIFEST_READ);
                }
                TypedValue marker = new TypedValue();
                resources.getValue(icon, marker, false);
                if (marker.type != TypedValue.TYPE_STRING || marker.assetCookie <= 0
                        || marker.string == null || !marker.string.toString().startsWith("res/")) {
                    throw new RejectedApk(VerificationStage.MANIFEST_READ);
                }
                try (XmlResourceParser xml = resources.getAssets()
                        .openXmlResourceParser(marker.assetCookie, "AndroidManifest.xml")) {
                    failure = inspectManifest(xml, candidate.packageName);
                }
            }
        } catch (RejectedApk error) {
            throw error;
        } catch (IOException | PackageManager.NameNotFoundException | RuntimeException error) {
            throw new RejectedApk(VerificationStage.MANIFEST_READ);
        }
        if (failure == null) throw new RejectedApk(VerificationStage.MANIFEST_READ);
        if (failure.isPresent()) throw new RejectedApk(failure.get());
    }

    private static Optional<VerificationStage> inspectManifest(XmlResourceParser xml, String packageName) {
        try {
            int event;
            do {
                event = xml.next();
            } while (event != XmlPullParser.START_TAG && event != XmlPullParser.END_DOCUMENT);
            if (event != XmlPullParser.START_TAG || !"manifest".equals(xml.getName())) {
                return Optional.of(VerificationStage.MANIFEST_READ);
            }
            if (!packageName.equals(xml.getAttributeValue(null, "package"))) {
                return Optional.of(VerificationStage.MANIFEST_ID);
            }
            if (xml.getAttributeValue(null, "split") != null) return Optional.of(VerificationStage.SPLIT);

            while (event != XmlPullParser.END_DOCUMENT) {
                if (event == XmlPullParser.START_TAG && ("uses-split".equals(xml.getName())
                        || xml.getAttributeBooleanValue(ANDROID_NS, "isSplitRequired", false)
                        || xml.getAttributeValue(ANDROID_NS, "requiredSplitTypes") != null)) {
                    return Optional.of(VerificationStage.SPLIT);
                }
                event = xml.next();
            }
            return Optional.empty();
        } catch (IOException | XmlPullParserException | RuntimeException error) {
            return Optional.of(VerificationStage.MANIFEST_READ);
        }
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo value) {
        return Build.VERSION.SDK_INT >= 28 ? value.getLongVersionCode() : value.versionCode;
    }

    @SuppressWarnings("deprecation")
    private static Signature[] currentSigners(PackageInfo value) {
        if (Build.VERSION.SDK_INT < 28) return value.signatures;
        return value.signingInfo == null ? null : value.signingInfo.getApkContentsSigners();
    }

    private static boolean sameSigners(Signature[] installed, Signature[] candidate) {
        return installed != null && candidate != null && installed.length > 0
                && installed.length == candidate.length
                && new HashSet<>(Arrays.asList(installed)).equals(new HashSet<>(Arrays.asList(candidate)));
    }

    @PluginMethod
    public void openInstaller(PluginCall call) {
        String ticket = call.getString("ticket");
        main.post(() -> {
            Verified selection = verified;
            if (destroyed || selecting || selection == null || !selection.ticket().equals(ticket)
                    || getActivity().isFinishing()) {
                call.reject("Selecciona y verifica la APK antes de instalar.", "INVALID_TICKET");
                return;
            }
            if (selection.expiresAt() <= SystemClock.elapsedRealtime() || !selection.file().isFile()) {
                forgetSelection();
                call.reject("La verificación venció. Vuelve a seleccionar la APK.", "INVALID_TICKET");
                return;
            }
            try {
                Context context = getContext();
                PackageManager manager = context.getPackageManager();
                if (Build.VERSION.SDK_INT >= 26 && !manager.canRequestPackageInstalls()) {
                    call.resolve(status("permission-required"));
                    return;
                }
                Uri apk = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", selection.file());
                Intent install = new Intent(Intent.ACTION_INSTALL_PACKAGE).setData(apk);
                List<ResolveInfo> installers = manager.queryIntentActivities(
                        install, PackageManager.MATCH_DEFAULT_ONLY | PackageManager.MATCH_SYSTEM_ONLY);
                if (installers.isEmpty()) {
                    call.reject("No hay un instalador de paquetes del sistema disponible.", "INSTALLER_UNAVAILABLE");
                    return;
                }
                ResolveInfo installer = installers.get(0);
                install.setComponent(new ComponentName(installer.activityInfo.packageName, installer.activityInfo.name));
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                install.setClipData(ClipData.newRawUri("Actualización de HomeGym", apk));
                getActivity().startActivity(install);
                verified = null;
                selection.file().setLastModified(System.currentTimeMillis());
                main.postDelayed(() -> {
                    context.revokeUriPermission(apk, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    selection.file().delete();
                }, RETENTION_MS);
                call.resolve(status("opened"));
            } catch (RuntimeException error) {
                call.reject("No se pudo abrir el instalador de Android.", "INSTALLER_UNAVAILABLE");
            }
        });
    }

    private void forgetSelection() {
        if (verified != null) {
            verified.file().delete();
            verified = null;
        }
    }

    @Override
    protected void handleOnResume() {
        bridge.triggerWindowJSEvent("homegym:android-update-resume");
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        forgetSelection();
        worker.shutdownNow();
    }

    private static JSObject status(String value) {
        JSObject result = new JSObject();
        result.put("status", value);
        return result;
    }
}
