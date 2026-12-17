import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;
import com.android.apksig.KeyConfig;
import com.android.apksig.apk.ApkUtils;
import com.android.apksig.util.DataSources;
import com.android.zipflinger.BytesSource;
import com.android.zipflinger.Entry;
import com.android.zipflinger.Source;
import com.android.zipflinger.ZipArchive;
import com.android.zipflinger.ZipMap;
import com.android.zipflinger.ZipSource;

import java.io.File;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.Deflater;
import java.util.zip.ZipFile;

/** Ejecutar desde apk-local.ps1. Solo acepta el paquete depurable de HomeGym. */
class ApkLocal {
    static final Path CI = Path.of("private/ci/app-debug.apk");
    static final Path OUTPUT = Path.of("private/HomeGym-debug.apk");
    static final String PACKAGE = "com.rseguranot.homegym.debug";
    static final String WEB = "assets/public/";
    static final String ALIAS = "androiddebugkey";

    static void require(boolean valid, String message) {
        if (!valid) throw new IllegalStateException(message);
    }

    static String sha256(byte[] data) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
    }

    static X509Certificate verifyDebug(Path apk, boolean local) throws Exception {
        var result = new ApkVerifier.Builder(apk.toFile()).build().verify();
        require(result.isVerified() && result.isVerifiedUsingV2Scheme()
                && (!local || result.isVerifiedUsingV3Scheme())
                && result.getSignerCertificates().size() == 1,
                "Firma inválida o inesperada en " + apk + " " + result.getAllErrors());
        try (var input = FileChannel.open(apk)) {
            var manifest = ApkUtils.getAndroidManifest(DataSources.asDataSource(input));
            require(PACKAGE.equals(ApkUtils.getPackageNameFromBinaryAndroidManifest(manifest.duplicate()))
                    && ApkUtils.getDebuggableFromBinaryAndroidManifest(manifest.duplicate())
                    && ApkUtils.getMinSdkVersionFromBinaryAndroidManifest(manifest.duplicate()) >= 24,
                    "Se requiere HomeGym .debug depurable con API mínima 24 o superior.");
        }
        return result.getSignerCertificates().getFirst();
    }

    static Map<String, byte[]> readWeb() throws Exception {
        Path dist = Path.of("dist");
        var web = new TreeMap<String, byte[]>();
        try (var paths = Files.walk(dist)) {
            for (var file : paths.toList()) {
                require(!Files.isSymbolicLink(file), "Enlace inesperado en dist.");
                if (Files.isDirectory(file)) continue;
                String name = dist.relativize(file).toString().replace(File.separatorChar, '/');
                require(Files.isRegularFile(file) && !name.startsWith(".") && !name.contains("/."),
                        "Archivo inesperado en dist.");
                web.put(WEB + name, Files.readAllBytes(file));
            }
        }
        for (var name : List.of("index.html", "hg.svg", "manifest.webmanifest", "sw.js",
                "media/icon-192.png", "media/icon-512.png", "media/desayunos.webp", "media/leo-hg.webp",
                "media/sofia-hg.webp", "media/plancha-leo.webp", "media/plancha-sofia.webp",
                "media/hombros-leo.webp", "media/hombros-sofia.webp",
                "media/sentadilla-leo.webp", "media/sentadilla-sofia.webp")) {
            require(web.containsKey(WEB + name) && web.get(WEB + name).length > 0, "Falta dist/" + name);
        }
        // La base de CI no lleva medios privados. Evitar una APK local con tarjetas vacías.
        for (var sheet : Map.of("zonas", 16, "objetos", 10, "frutas", 12, "viveres", 16, "otros", 17).entrySet()) {
            for (int i = 0; i < sheet.getValue(); i++) {
                String path = "media/q-" + sheet.getKey() + "-" + i + ".webp";
                byte[] data = web.get(WEB + path);
                require(data != null && data.length > 12 &&
                        new String(data, 8, 4, StandardCharsets.US_ASCII).equals("WEBP"), "Revisa dist/" + path);
            }
        }
        require(!web.containsKey(WEB + "media/bowl.webp"), "Imagen anterior en dist. Recompila la web.");
        // Repetir la suma que genera scripts/service-worker.mjs para detectar un dist parcial.
        var digest = MessageDigest.getInstance("SHA-256");
        web.forEach((path, bytes) -> {
            if (!path.equals(WEB + "sw.js")) {
                digest.update(path.substring(WEB.length() - 1).getBytes(StandardCharsets.UTF_8));
                digest.update(bytes);
            }
        });
        String version = HexFormat.of().formatHex(digest.digest()).substring(0, 18);
        require(new String(web.get(WEB + "sw.js"), StandardCharsets.UTF_8).contains("homegym-" + version),
                "El contenido de dist no coincide con sw.js. Completa la compilación web.");
        return web;
    }

    static KeyStore openKey(Path file, char[] password, boolean verifyOnly) throws Exception {
        if (!Files.exists(file)) {
            require(!verifyOnly && !Files.exists(OUTPUT), "Falta la identidad de depuración original.");
            var keytool = Path.of(System.getProperty("java.home"), "bin", "keytool.exe");
            var generate = new ProcessBuilder(keytool.toString(), "-genkeypair", "-noprompt",
                    "-keystore", file.toString(), "-storetype", "PKCS12", "-storepass:env", "HG_LOCAL_PASS",
                    "-alias", ALIAS, "-keyalg", "RSA", "-keysize", "3072", "-validity", "10000",
                    "-dname", "CN=Android Debug, OU=HomeGym Local");
            generate.environment().put("HG_LOCAL_PASS", new String(password));
            generate.redirectError(ProcessBuilder.Redirect.INHERIT);
            require(generate.start().waitFor() == 0, "No se pudo generar la clave de pruebas.");
        }
        return KeyStore.getInstance(file.toFile(), password);
    }

    static int alignment(String name) {
        return name.endsWith(".so") ? 16384 : 4;
    }

    static void repackage(Path unsigned, ZipMap original, Map<String, byte[]> web) throws Exception {
        var source = new ZipSource(original);
        for (var entry : source.entries().values()) {
            var name = entry.getName();
            if (!name.startsWith(WEB)) {
                source.select(name, name, ZipSource.COMPRESSION_NO_CHANGE,
                        entry.isCompressed() ? Source.NO_ALIGNMENT : alignment(name));
            }
        }
        try (var archive = new ZipArchive(unsigned)) {
            archive.add(source);
            for (var item : web.entrySet()) {
                var name = item.getKey();
                boolean store = name.endsWith(".webp") || name.endsWith(".png") || name.endsWith(".woff2");
                var asset = new BytesSource(item.getValue(), name, store ? Deflater.NO_COMPRESSION : 6);
                if (store) asset.align(4);
                archive.add(asset);
            }
        }
    }

    static void sign(Path unsigned, Path signed, PrivateKey key, X509Certificate cert) throws Exception {
        var signer = new ApkSigner.SignerConfig.Builder("HOMEGYM-DEBUG", new KeyConfig.Jca(key), List.of(cert)).build();
        new ApkSigner.Builder(List.of(signer))
                .setInputApk(unsigned.toFile()).setOutputApk(signed.toFile())
                .setV1SigningEnabled(false).setV2SigningEnabled(true)
                .setV3SigningEnabled(true).setV4SigningEnabled(false)
                .setAlignmentPreserved(true).setLibraryPageAlignmentBytes(16384)
                .build().sign();
    }

    // Comparar también los bytes comprimidos de cada entrada nativa, sin extraer el APK.
    static byte[] payload(byte[] apk, Entry entry) {
        int start = Math.toIntExact(entry.getPayloadLocation().first);
        return Arrays.copyOfRange(apk, start, start + Math.toIntExact(entry.getCompressedSize()));
    }

    static void check(Path apk, X509Certificate cert, ZipMap original, String expected,
                      Map<String, byte[]> web) throws Exception {
        require(verifyDebug(apk, true).equals(cert), "El certificado de salida no es el local.");
        var before = Files.readAllBytes(CI);
        var after = Files.readAllBytes(apk);
        require(sha256(before).equalsIgnoreCase(expected), "El archivo de CI cambió durante la ejecución.");
        var entries = ZipMap.from(apk, true).getEntries();
        var names = new HashSet<>(original.getEntries().keySet());
        names.removeIf(name -> name.startsWith(WEB));
        int preserved = names.size();
        names.addAll(web.keySet());
        int aligned = 0;
        try (var zip = new ZipFile(apk.toFile())) {
            require(names.equals(entries.keySet()) && names.size() == zip.size(), "Inventario del APK incorrecto.");
            for (var entry : entries.values()) {
                var name = entry.getName();
                if (!entry.isCompressed()) {
                    require(entry.getPayloadLocation().first % alignment(name) == 0, "Desalineado: " + name);
                    aligned++;
                }
                if (name.startsWith(WEB)) {
                    try (var in = zip.getInputStream(zip.getEntry(name))) {
                        require(Arrays.equals(web.get(name), in.readAllBytes()), "Contenido web distinto: " + name);
                    }
                } else {
                    var prior = original.getEntries().get(name);
                    require(prior.getCompressionFlag() == entry.getCompressionFlag()
                            && prior.getCrc() == entry.getCrc()
                            && Arrays.equals(payload(before, prior), payload(after, entry)),
                            "Cambio fuera de " + WEB + " en " + name);
                }
            }
        }
        System.out.printf("%s · depurable · firmas v2 y v3 válidas%n", PACKAGE);
        System.out.printf("%d entradas preservadas, %d de dist, %d sin comprimir alineadas.%n",
                preserved, web.size(), aligned);
        System.out.println("Certificado local SHA-256 " + sha256(cert.getEncoded()));
        System.out.println("APK SHA-256 " + sha256(after));
    }

    public static void main(String[] args) throws Exception {
        boolean verifyOnly = args[0].equals("verificar");
        require(verifyOnly || args[0].equals("crear"), "Modo desconocido.");
        require(sha256(Files.readAllBytes(CI)).equalsIgnoreCase(args[2]), "SHA-256 de CI incorrecto.");
        verifyDebug(CI, false);
        var original = ZipMap.from(CI, true);
        var web = readWeb();
        char[] password = new java.io.BufferedReader(new java.io.InputStreamReader(System.in))
                .readLine().toCharArray();
        require(password.length >= 32, "Contraseña de depuración ausente.");
        Path work = null;
        try {
            var store = openKey(Path.of(args[1]), password, verifyOnly);
            var cert = (X509Certificate) store.getCertificate(ALIAS);
            cert.checkValidity();
            if (verifyOnly) {
                check(OUTPUT, cert, original, args[2], web);
            } else {
                if (Files.exists(OUTPUT)) {
                    require(verifyDebug(OUTPUT, true).equals(cert), "La salida existente usa otra identidad.");
                }
                work = Files.createTempDirectory(OUTPUT.getParent(), "apk-local-");
                var unsigned = work.resolve("unsigned.apk");
                var signed = work.resolve("signed.apk");
                repackage(unsigned, original, web);
                sign(unsigned, signed, (PrivateKey) store.getKey(ALIAS, password), cert);
                check(signed, cert, original, args[2], web);
                Files.move(signed, OUTPUT, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            }
            System.out.println(OUTPUT + " · solo pruebas locales, no distribuir.");
        } finally {
            Arrays.fill(password, '\0');
            if (work != null) {
                Files.deleteIfExists(work.resolve("unsigned.apk"));
                Files.deleteIfExists(work.resolve("signed.apk"));
                Files.deleteIfExists(work);
            }
        }
    }
}
