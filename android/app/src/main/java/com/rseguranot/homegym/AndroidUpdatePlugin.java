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
import android.content.res.XmlResourceParser;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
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
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserException;

@CapacitorPlugin(name = "AndroidUpdate")
public class AndroidUpdatePlugin extends Plugin {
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
            call.reject("No se recibió un documento válido.", "INVALID_DOCUMENT");
            return;
        }
        Context context = getContext().getApplicationContext();
        worker.execute(() -> verifySelection(context, uri, call));
    }

    private void verifySelection(Context context, Uri uri, PluginCall call) {
        File copy = null;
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
            byte[] expected = decodeDigest(call.getString("sha256"));
            copyAndCheckDigest(context, uri, copy, expected);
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
        } catch (IOException | PackageManager.NameNotFoundException | NoSuchAlgorithmException
                | XmlPullParserException | RuntimeException error) {
            if (copy != null) copy.delete();
            main.post(() -> {
                selecting = false;
                if (!destroyed) call.reject("La APK no cumple la verificación de actualización.", "VERIFICATION_FAILED");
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
                if (total > MAX_BYTES || Thread.currentThread().isInterrupted()) throw new IOException("Límite");
                digest.update(buffer, 0, count);
                output.write(buffer, 0, count);
            }
        }
        if (total == 0 || !MessageDigest.isEqual(digest.digest(), expected)) throw new IOException("SHA-256");
    }

    @SuppressWarnings("deprecation")
    private static void checkPackage(Context context, File copy, String version)
            throws IOException, PackageManager.NameNotFoundException, XmlPullParserException {
        PackageManager manager = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo candidate = manager.getPackageArchiveInfo(copy.getPath(), flags | PackageManager.GET_META_DATA);
        PackageInfo installed = manager.getPackageInfo(context.getPackageName(), flags);
        if (candidate == null || candidate.applicationInfo == null
                || !installed.packageName.equals(candidate.packageName) || !version.equals(candidate.versionName)
                || versionCode(candidate) <= versionCode(installed)
                || (candidate.splitNames != null && candidate.splitNames.length > 0)
                || !sameSigners(currentSigners(installed), currentSigners(candidate))) {
            throw new IOException("Paquete");
        }
        checkStandaloneManifest(manager, candidate, copy);
    }

    private static void checkStandaloneManifest(PackageManager manager, PackageInfo candidate, File copy)
            throws IOException, PackageManager.NameNotFoundException, XmlPullParserException {
        candidate.applicationInfo.sourceDir = copy.getPath();
        candidate.applicationInfo.publicSourceDir = copy.getPath();
        if (candidate.applicationInfo.metaData != null
                && candidate.applicationInfo.metaData.getBoolean("com.android.vending.splits.required")) {
            throw new IOException("Split");
        }
        try (XmlResourceParser xml = manager.getResourcesForApplication(candidate.applicationInfo)
                .getAssets().openXmlResourceParser("AndroidManifest.xml")) {
            int event;
            do {
                event = xml.next();
            } while (event != XmlPullParser.START_TAG && event != XmlPullParser.END_DOCUMENT);
            if (event != XmlPullParser.START_TAG || !"manifest".equals(xml.getName())
                    || !candidate.packageName.equals(xml.getAttributeValue(null, "package"))
                    || xml.getAttributeValue(null, "split") != null) throw new IOException("Manifiesto");

            while (event != XmlPullParser.END_DOCUMENT) {
                if (event == XmlPullParser.START_TAG && ("uses-split".equals(xml.getName())
                        || xml.getAttributeBooleanValue(ANDROID_NS, "isSplitRequired", false)
                        || xml.getAttributeValue(ANDROID_NS, "requiredSplitTypes") != null)) {
                    throw new IOException("Split requerido");
                }
                event = xml.next();
            }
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
