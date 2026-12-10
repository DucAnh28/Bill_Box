package app.ducanh.billbox;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Receives Android ACTION_SEND image/* share intents (e.g. bank transfer screenshots,
 * gallery receipts) and delivers them atomically to the BillBox web layer.
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {
    private static final String TAG = "ShareIntentPlugin";
    private static final String EVENT_SHARE_RECEIVED = "shareReceived";
    private static final int MAX_SHARE_BYTES = 10 * 1024 * 1024; // 10 MiB hard cap
    private static final int READ_BUFFER_SIZE = 16 * 1024;

    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicReference<JSObject> PENDING_SHARE = new AtomicReference<>(null);
    private static volatile ShareIntentPlugin activeInstance = null;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void handleIntent(Intent intent) {
        ShareIntentPlugin plugin = activeInstance;
        if (plugin == null || plugin.getContext() == null) {
            Log.w(TAG, "ShareIntentPlugin context not ready; ignoring intent.");
            return;
        }
        handleIntent(plugin.getContext(), intent);
    }

    public static void handleIntent(Context context, Intent intent) {
        if (context == null || intent == null) {
            return;
        }
        if (!Intent.ACTION_SEND.equals(intent.getAction())) {
            return;
        }

        Uri uri = extractSharedUri(intent);
        if (uri == null) {
            return;
        }

        ContentResolver resolver = context.getContentResolver();
        String mimeType = resolveMimeType(resolver, uri, intent.getType());
        if (mimeType == null || !mimeType.toLowerCase(Locale.ROOT).startsWith("image/")) {
            return;
        }

        String fileName = resolveFileName(resolver, uri, mimeType);
        final InputStream openedStream;
        try {
            // Open synchronously while the Activity's temporary URI read grant is active.
            openedStream = resolver.openInputStream(uri);
        } catch (Exception ex) {
            Log.e(TAG, "Unable to open shared image stream", ex);
            deliverPayload(buildErrorPayload("Không thể đọc ảnh được chia sẻ từ ứng dụng khác."));
            return;
        }

        if (openedStream == null) {
            deliverPayload(buildErrorPayload("Ảnh được chia sẻ không hợp lệ hoặc đã bị xóa."));
            return;
        }

        // Prevent duplicate ingestion if the Activity is recreated for configuration changes.
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_STREAM);

        IO_EXECUTOR.execute(() -> {
            JSObject payload = readStreamToPayload(openedStream, mimeType, fileName);
            deliverPayload(payload);
        });
    }

    @PluginMethod
    public void getPendingShare(PluginCall call) {
        // Run on the same FIFO single-thread executor so any in-flight handleIntent read completes first.
        IO_EXECUTOR.execute(() -> {
            JSObject pending = PENDING_SHARE.getAndSet(null);
            if (pending != null) {
                call.resolve(pending);
                return;
            }
            JSObject empty = new JSObject();
            empty.put("hasFile", false);
            call.resolve(empty);
        });
    }

    private static void deliverPayload(JSObject payload) {
        ShareIntentPlugin plugin = activeInstance;
        if (plugin != null && plugin.hasListeners(EVENT_SHARE_RECEIVED)) {
            plugin.notifyListeners(EVENT_SHARE_RECEIVED, payload);
        } else {
            PENDING_SHARE.set(payload);
        }
    }

    private static JSObject readStreamToPayload(InputStream rawStream, String mimeType, String fileName) {
        try (InputStream in = rawStream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[READ_BUFFER_SIZE];
            int totalBytes = 0;
            int read;
            while ((read = in.read(buffer)) != -1) {
                totalBytes += read;
                if (totalBytes > MAX_SHARE_BYTES) {
                    return buildErrorPayload("Ảnh được chia sẻ vượt quá dung lượng tối đa 10 MB.");
                }
                out.write(buffer, 0, read);
            }

            if (totalBytes == 0) {
                return buildErrorPayload("Ảnh được chia sẻ trống hoặc không đọc được dữ liệu.");
            }

            String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            JSObject payload = new JSObject();
            payload.put("hasFile", true);
            payload.put("base64", base64);
            payload.put("mimeType", mimeType);
            payload.put("fileName", fileName);
            return payload;
        } catch (IOException ex) {
            Log.e(TAG, "Failed to read shared image stream", ex);
            return buildErrorPayload("Lỗi đọc dữ liệu ảnh hóa đơn được chia sẻ.");
        }
    }

    private static JSObject buildErrorPayload(String message) {
        JSObject payload = new JSObject();
        payload.put("hasFile", false);
        payload.put("error", message);
        return payload;
    }

    @SuppressWarnings("deprecation")
    private static Uri extractSharedUri(Intent intent) {
        Uri uri;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        } else {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (uri != null) {
            return uri;
        }
        ClipData clipData = intent.getClipData();
        if (clipData != null && clipData.getItemCount() > 0) {
            ClipData.Item item = clipData.getItemAt(0);
            if (item != null) {
                return item.getUri();
            }
        }
        return null;
    }

    private static String resolveMimeType(ContentResolver resolver, Uri uri, String intentType) {
        String resolved = null;
        try {
            resolved = resolver.getType(uri);
        } catch (Exception ex) {
            Log.w(TAG, "Failed to query MIME type from ContentResolver", ex);
        }
        if (resolved != null && !resolved.trim().isEmpty() && !resolved.equals("*/*")) {
            return resolved.trim();
        }
        if (intentType != null && !intentType.trim().isEmpty() && !intentType.equals("image/*")) {
            return intentType.trim();
        }
        if (intentType != null && intentType.trim().equalsIgnoreCase("image/*")) {
            return "image/jpeg";
        }
        return null;
    }

    private static String resolveFileName(ContentResolver resolver, Uri uri, String mimeType) {
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name.trim();
                    }
                }
            }
        } catch (Exception ex) {
            Log.w(TAG, "Failed to query display name for shared image", ex);
        }

        String lowerMime = mimeType.toLowerCase(Locale.ROOT);
        String ext = ".jpg";
        if (lowerMime.contains("png")) {
            ext = ".png";
        } else if (lowerMime.contains("webp")) {
            ext = ".webp";
        }
        return "shared-receipt" + ext;
    }
}
