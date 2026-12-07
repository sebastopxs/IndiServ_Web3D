package com.indiserv.analytica;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * AppUpdaterPlugin — Auto-actualizador nativo Android con verificación SHA-256 e instalador FileProvider.
 * Permite actualizar el APK desde GitHub Releases sin abrir el navegador, exigiendo confirmación del usuario.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String DEFAULT_MANIFEST_URL =
        "https://github.com/sebastopxs/IndiServ_Web3D/releases/download/android-latest/release-manifest.json";
    private static final long MAX_APK_BYTES = 180L * 1024L * 1024L;
    private static final int MAX_REDIRECTS = 6;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private boolean isAllowedGitHubHttpsUrl(String rawUrl) {
        if (rawUrl == null) return false;
        try {
            URI uri = URI.create(rawUrl.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getUserInfo() != null) return false;
            String host = uri.getHost();
            if (host == null || host.isEmpty()) return false;
            String h = host.toLowerCase(Locale.ROOT);
            return h.equals("github.com")
                || h.equals("objects.githubusercontent.com")
                || h.equals("release-assets.githubusercontent.com")
                || h.equals("github-releases.githubusercontent.com")
                || h.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    private HttpURLConnection openSafeGitHubConnection(String rawUrl, int connectTimeoutMs, int readTimeoutMs) throws Exception {
        String current = rawUrl;
        for (int hops = 0; hops < MAX_REDIRECTS; hops++) {
            if (!isAllowedGitHubHttpsUrl(current)) {
                throw new SecurityException("Origen de descarga fuera de lista blanca HTTPS de GitHub.");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", "IndiServ-Analytica-Android");
            conn.setRequestProperty("Cache-Control", "no-cache");

            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.trim().isEmpty()) {
                    throw new IllegalStateException("Redirección sin destino válido.");
                }
                current = loc.trim();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IllegalStateException("HTTP " + code);
            }
            return conn;
        }
        throw new IllegalStateException("Demasiadas redirecciones al consultar actualización.");
    }

    private long getCurrentVersionCode(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return pi.getLongVersionCode();
            }
            //noinspection deprecation
            return pi.versionCode;
        } catch (Exception e) {
            return 1L;
        }
    }

    private String getCurrentVersionName(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return pi.versionName != null ? pi.versionName : "1.0";
        } catch (Exception e) {
            return "1.0";
        }
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }

    @PluginMethod
    public void getInstalledVersion(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("versionCode", getCurrentVersionCode(ctx));
        ret.put("versionName", getCurrentVersionName(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        final String manifestUrl = call.getString("manifestUrl", DEFAULT_MANIFEST_URL);
        final Context ctx = getContext();
        final long currentCode = getCurrentVersionCode(ctx);
        final String currentName = getCurrentVersionName(ctx);

        executor.execute(() -> {
            JSObject ret = new JSObject();
            ret.put("currentVersionCode", currentCode);
            ret.put("currentVersionName", currentName);
            ret.put("updateAvailable", false);
            ret.put("mandatory", false);
            ret.put("offline", false);

            HttpURLConnection conn = null;
            try {
                conn = openSafeGitHubConnection(manifestUrl, 6000, 8000);
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                try (InputStream is = new BufferedInputStream(conn.getInputStream())) {
                    byte[] buf = new byte[8192];
                    int read;
                    int total = 0;
                    while ((read = is.read(buf)) != -1) {
                        total += read;
                        if (total > 256 * 1024) break;
                        baos.write(buf, 0, read);
                    }
                }
                JSONObject manifest = new JSONObject(new String(baos.toByteArray(), StandardCharsets.UTF_8));
                long remoteCode = manifest.optLong("version_code", 0L);
                String remoteName = manifest.optString("version_name", "").trim();
                String apkUrl = manifest.optString("apk_url", "").trim();
                String sha256 = manifest.optString("sha256", "").trim().toLowerCase(Locale.ROOT);
                long size = manifest.optLong("size", 0L);
                String notes = manifest.optString("notes", "Mejoras de rendimiento y seguridad.").trim();
                boolean mandatory = manifest.optBoolean("mandatory", true);

                ret.put("ok", true);
                ret.put("latestVersionCode", remoteCode);
                ret.put("latestVersionName", remoteName);

                boolean validHash = sha256.matches("^[0-9a-f]{64}$");
                if (remoteCode > currentCode && validHash && isAllowedGitHubHttpsUrl(apkUrl)) {
                    ret.put("updateAvailable", true);
                    ret.put("mandatory", mandatory);
                    ret.put("apkUrl", apkUrl);
                    ret.put("sha256", sha256);
                    ret.put("size", size);
                    ret.put("notes", notes);
                }
                call.resolve(ret);
            } catch (Exception e) {
                // Fail-open offline: sin internet nunca se bloquea la aplicación
                ret.put("ok", false);
                ret.put("offline", true);
                call.resolve(ret);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        final String apkUrl = call.getString("url", "").trim();
        final String expectedSha = call.getString("sha256", "").trim().toLowerCase(Locale.ROOT);
        final Context ctx = getContext();

        if (!isAllowedGitHubHttpsUrl(apkUrl) || !expectedSha.matches("^[0-9a-f]{64}$")) {
            JSObject err = new JSObject();
            err.put("ok", false);
            err.put("error", "URL o firma SHA-256 de actualización inválida.");
            call.resolve(err);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !ctx.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(permIntent);
            } catch (Exception ignored) {
            }
            JSObject needPerm = new JSObject();
            needPerm.put("ok", false);
            needPerm.put("needsInstallPermission", true);
            needPerm.put("error", "Activa 'Permitir desde esta fuente' para IndiServ Analytica y vuelve a tocar Actualizar.");
            call.resolve(needPerm);
            return;
        }

        executor.execute(() -> {
            File updatesDir = new File(ctx.getCacheDir(), "updates");
            if (!updatesDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                updatesDir.mkdirs();
            }
            File outApk = new File(updatesDir, "IndiServ_Analytica.apk");
            if (outApk.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outApk.delete();
            }

            HttpURLConnection conn = null;
            try {
                JSObject startEvt = new JSObject();
                startEvt.put("stage", "downloading");
                startEvt.put("pct", 2);
                notifyListeners("updateProgress", startEvt);

                conn = openSafeGitHubConnection(apkUrl, 10000, 45000);
                long total = conn.getContentLengthLong();
                if (total > MAX_APK_BYTES) {
                    throw new IllegalStateException("El APK supera el límite seguro permitido.");
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long downloaded = 0L;
                int lastPct = 2;

                try (InputStream is = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream fos = new FileOutputStream(outApk)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        downloaded += n;
                        if (downloaded > MAX_APK_BYTES) {
                            throw new IllegalStateException("Descarga abortada por límite de tamaño.");
                        }
                        fos.write(buf, 0, n);
                        digest.update(buf, 0, n);
                        int pct = total > 0 ? (int) Math.min(92, (downloaded * 90L) / total) : 50;
                        if (pct >= lastPct + 2) {
                            lastPct = pct;
                            JSObject ev = new JSObject();
                            ev.put("stage", "downloading");
                            ev.put("pct", pct);
                            ev.put("downloadedMb", Math.round((downloaded / 1048576.0) * 10.0) / 10.0);
                            ev.put("totalMb", total > 0 ? Math.round((total / 1048576.0) * 10.0) / 10.0 : 0.0);
                            notifyListeners("updateProgress", ev);
                        }
                    }
                    fos.flush();
                }

                JSObject verEvt = new JSObject();
                verEvt.put("stage", "verifying");
                verEvt.put("pct", 95);
                notifyListeners("updateProgress", verEvt);

                String actualHex = bytesToHex(digest.digest());
                if (!MessageDigest.isEqual(
                    actualHex.getBytes(StandardCharsets.US_ASCII),
                    expectedSha.getBytes(StandardCharsets.US_ASCII)
                )) {
                    //noinspection ResultOfMethodCallIgnored
                    outApk.delete();
                    JSObject bad = new JSObject();
                    bad.put("ok", false);
                    bad.put("error", "Verificación SHA-256 fallida. Instalación cancelada por seguridad.");
                    call.resolve(bad);
                    return;
                }

                JSObject instEvt = new JSObject();
                instEvt.put("stage", "installing");
                instEvt.put("pct", 100);
                notifyListeners("updateProgress", instEvt);

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    outApk
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                ctx.startActivity(installIntent);

                JSObject ok = new JSObject();
                ok.put("ok", true);
                ok.put("installerOpened", true);
                call.resolve(ok);
            } catch (Exception e) {
                if (outApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outApk.delete();
                }
                JSObject err = new JSObject();
                err.put("ok", false);
                err.put("error", "Error descargando actualización: " + e.getMessage());
                call.resolve(err);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
