package app.ducanh.billbox;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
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

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * In-app APK self-updater for private/self-hosted BillBox Android installs.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static final String EVENT_DOWNLOAD_PROGRESS = "downloadProgress";
    private static final long MAX_APK_BYTES = 100L * 1024L * 1024L;
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;
    private static final int BUFFER_SIZE = 32 * 1024;
    private static final long PROGRESS_THROTTLE_MS = 150L;

    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean DOWNLOADING = new AtomicBoolean(false);

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Không thể đọc thông tin ứng dụng Android.");
            return;
        }
        try {
            PackageManager pm = context.getPackageManager();
            String pkgName = context.getPackageName();
            PackageInfo info = pm.getPackageInfo(pkgName, 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            String versionName = info.versionName != null ? info.versionName : String.valueOf(versionCode);

            JSObject ret = new JSObject();
            ret.put("packageName", pkgName);
            ret.put("versionName", versionName);
            ret.put("versionCode", versionCode);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Không đọc được phiên bản ứng dụng: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Ứng dụng chưa sẵn sàng để cập nhật.");
            return;
        }

        String rawUrl = call.getString("downloadUrl");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("Thiếu địa chỉ tải file APK cập nhật.");
            return;
        }

        final String trimmedUrl = rawUrl.trim();
        final boolean isDebuggable = (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        try {
            validateDownloadUrl(trimmedUrl, isDebuggable);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }

        if (!DOWNLOADING.compareAndSet(false, true)) {
            call.reject("Đang tải bản cập nhật khác, vui lòng đợi hoàn tất.");
            return;
        }

        final Context appContext = context.getApplicationContext();
        IO_EXECUTOR.execute(() -> {
            File tmpFile = null;
            try {
                File updatesDir = new File(appContext.getCacheDir(), "updates");
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    throw new IOException("Không tạo được thư mục bộ nhớ đệm để lưu APK.");
                }
                tmpFile = new File(updatesDir, "billbox-update.apk.tmp");
                File apkFile = new File(updatesDir, "billbox-update.apk");
                if (tmpFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpFile.delete();
                }

                downloadApkWithRedirects(trimmedUrl, isDebuggable, tmpFile);

                if (apkFile.exists() && !apkFile.delete()) {
                    throw new IOException("Không thể ghi đè file APK cũ trong bộ nhớ đệm.");
                }
                if (!tmpFile.renameTo(apkFile)) {
                    throw new IOException("Không thể hoàn tất lưu file APK đã tải.");
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !appContext.getPackageManager().canRequestPackageInstalls()) {
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + appContext.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    appContext.startActivity(permIntent);

                    JSObject ret = new JSObject();
                    ret.put("status", "permission_required");
                    ret.put("filePath", apkFile.getAbsolutePath());
                    call.resolve(ret);
                    return;
                }

                Uri contentUri = FileProvider.getUriForFile(
                    appContext,
                    appContext.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                appContext.startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("status", "installer_launched");
                ret.put("filePath", apkFile.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Tải hoặc cài đặt bản cập nhật thất bại: " + e.getMessage());
            } finally {
                if (tmpFile != null && tmpFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpFile.delete();
                }
                DOWNLOADING.set(false);
            }
        });
    }

    private void downloadApkWithRedirects(String initialUrl, boolean isDebuggable, File destFile)
        throws IOException {
        String currentUrl = initialUrl;
        HttpURLConnection conn = null;

        try {
            for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                URL parsed = validateDownloadUrl(currentUrl, isDebuggable);
                conn = (HttpURLConnection) parsed.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");
                conn.setRequestProperty("User-Agent", "BillBox-AndroidUpdater");

                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (location == null || location.trim().isEmpty()) {
                        throw new IOException("Máy chủ chuyển hướng nhưng thiếu đích tải APK.");
                    }
                    currentUrl = new URL(parsed, location.trim()).toString();
                    continue;
                }

                if (code < 200 || code >= 300) {
                    throw new IOException("Máy chủ trả về mã HTTP " + code);
                }

                long totalBytes = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                    ? conn.getContentLengthLong()
                    : conn.getContentLength();
                if (totalBytes > MAX_APK_BYTES) {
                    throw new IOException("Kích thước APK vượt quá giới hạn an toàn 100 MB.");
                }

                streamVerifiedApk(conn.getInputStream(), totalBytes, destFile);
                return;
            }
            throw new IOException("Quá số lần chuyển hướng tối đa khi tải APK.");
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void streamVerifiedApk(InputStream rawIn, long totalBytes, File destFile) throws IOException {
        byte[] buffer = new byte[BUFFER_SIZE];
        long downloaded = 0L;
        long lastEmitMs = 0L;
        byte[] magic = new byte[4];
        int magicRead = 0;

        emitProgress(0L, totalBytes);

        try (InputStream in = new BufferedInputStream(rawIn);
             FileOutputStream out = new FileOutputStream(destFile, false)) {
            int n;
            while ((n = in.read(buffer)) != -1) {
                if (downloaded + n > MAX_APK_BYTES) {
                    throw new IOException("File tải xuống vượt quá giới hạn 100 MB.");
                }
                if (magicRead < 4) {
                    int copyLen = Math.min(4 - magicRead, n);
                    System.arraycopy(buffer, 0, magic, magicRead, copyLen);
                    magicRead += copyLen;
                    if (magicRead == 4 && !hasZipMagic(magic)) {
                        throw new IOException("Tệp tải về không đúng định dạng APK hợp lệ.");
                    }
                }

                out.write(buffer, 0, n);
                downloaded += n;

                long now = System.currentTimeMillis();
                if (now - lastEmitMs >= PROGRESS_THROTTLE_MS) {
                    lastEmitMs = now;
                    emitProgress(downloaded, totalBytes);
                }
            }
            out.flush();
        }

        if (magicRead < 4 || !hasZipMagic(magic)) {
            throw new IOException("Tệp tải về rỗng hoặc không đúng định dạng APK.");
        }
        emitProgress(downloaded, totalBytes > 0 ? totalBytes : downloaded);
    }

    private void emitProgress(long downloadedBytes, long totalBytes) {
        JSObject payload = new JSObject();
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        int percent = totalBytes > 0
            ? (int) Math.min(100L, (downloadedBytes * 100L) / totalBytes)
            : -1;
        payload.put("percent", percent);
        notifyListeners(EVENT_DOWNLOAD_PROGRESS, payload);
    }

    private static boolean hasZipMagic(byte[] b) {
        return b.length >= 4
            && b[0] == 0x50
            && b[1] == 0x4B
            && b[2] == 0x03
            && b[3] == 0x04;
    }

    private static URL validateDownloadUrl(String rawUrl, boolean isDebuggable) {
        URL parsed;
        try {
            parsed = new URL(rawUrl);
        } catch (Exception e) {
            throw new IllegalArgumentException("Đường dẫn tải APK không hợp lệ.");
        }

        String protocol = parsed.getProtocol() != null ? parsed.getProtocol().toLowerCase(Locale.US) : "";
        String host = parsed.getHost() != null ? parsed.getHost().toLowerCase(Locale.US) : "";
        if (host.isEmpty()) {
            throw new IllegalArgumentException("Đường dẫn tải APK thiếu tên máy chủ.");
        }

        if ("https".equals(protocol)) {
            return parsed;
        }
        if ("http".equals(protocol) && isDebuggable && isLocalOrPrivateHost(host)) {
            return parsed;
        }
        throw new IllegalArgumentException("Bản cài đặt chỉ cho phép tải APK qua HTTPS (hoặc HTTP nội bộ khi debug).");
    }

    private static boolean isLocalOrPrivateHost(String host) {
        if ("localhost".equals(host)
            || "127.0.0.1".equals(host)
            || "10.0.2.2".equals(host)
            || "::1".equals(host)
            || "[::1]".equals(host)) {
            return true;
        }
        if (host.startsWith("10.") || host.startsWith("192.168.")) {
            return true;
        }
        if (host.startsWith("172.")) {
            String[] parts = host.split("\\.");
            if (parts.length == 4) {
                try {
                    int second = Integer.parseInt(parts[1]);
                    return second >= 16 && second <= 31;
                } catch (NumberFormatException ignored) {
                    return false;
                }
            }
        }
        return false;
    }
}
