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

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Receives Android single and multiple image share intents (e.g. bank transfer screenshots,
 * gallery receipts) and delivers them atomically to the BillBox web layer.
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {
    private static final String TAG = "ShareIntentPlugin";
    private static final String EVENT_SHARE_RECEIVED = "shareReceived";
    private static final int MAX_IMAGES = 5;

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
        boolean multiple = Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction());
        if (!multiple && !Intent.ACTION_SEND.equals(intent.getAction())) {
            return;
        }
        List<Uri> uris;
        try {
            uris = extractSharedUris(intent, multiple);
        } catch (RuntimeException malformed) {
            deliverPayload(buildErrorPayload("Không đọc được danh sách ảnh được chia sẻ."));
            return;
        }
        if (uris.isEmpty() || uris.size() > MAX_IMAGES) {
            deliverPayload(buildErrorPayload("Mỗi giao dịch cần từ 1 đến 5 ảnh."));
            return;
        }
        String type = intent.getType();
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_STREAM);

        ContentResolver resolver = context.getContentResolver();
        List<InputStream> streams = new ArrayList<>();
        try {
            // Open while the Activity still holds its temporary URI grants.
            for (Uri uri : uris) {
                if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
                    throw new IOException("Invalid shared image URI");
                }
                InputStream stream = resolver.openInputStream(uri);
                if (stream == null) throw new IOException("Missing shared image");
                streams.add(stream);
            }
        } catch (Exception ex) {
            closeStreams(streams);
            deliverPayload(buildErrorPayload("Không thể mở một trong các ảnh được chia sẻ."));
            return;
        }
        IO_EXECUTOR.execute(() -> {
            try {
                JSArray files = new JSArray();
                int remaining = SharedImageReader.MAX_BYTES;
                for (int i = 0; i < streams.size(); i++) {
                    Uri uri = uris.get(i);
                    String mimeType = resolveMimeType(resolver, uri, type);
                    if (mimeType == null || !mimeType.toLowerCase(Locale.ROOT).startsWith("image/")) {
                        throw new IOException("Invalid image type");
                    }
                    byte[] bytes = SharedImageReader.read(streams.get(i), remaining);
                    remaining -= bytes.length;
                    JSObject file = new JSObject();
                    file.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    file.put("mimeType", mimeType);
                    file.put("fileName", resolveFileName(resolver, uri, mimeType));
                    files.put(file);
                }
                JSObject payload = new JSObject();
                payload.put("files", files);
                deliverPayload(payload);
            } catch (IOException | RuntimeException ex) {
                deliverPayload(buildErrorPayload("Không đọc được nhóm ảnh. Kiểm tra định dạng và tổng dung lượng tối đa 10 MB."));
            } finally {
                closeStreams(streams);
            }
        });
    }

    private static void closeStreams(List<InputStream> streams) {
        for (InputStream stream : streams) {
            try {
                stream.close();
            } catch (IOException ignored) {
                // Continue closing the other grants.
            }
        }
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
            call.resolve(new JSObject());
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

    private static JSObject buildErrorPayload(String message) {
        JSObject payload = new JSObject();
        payload.put("error", message);
        return payload;
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> extractSharedUris(Intent intent, boolean multiple) {
        List<Uri> result = new ArrayList<>();
        if (multiple) {
            List<Uri> items = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                    : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (items != null && !items.isEmpty()) return items;
        } else {
            Uri uri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                    : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) result.add(uri);
        }
        ClipData clip = intent.getClipData();
        if (result.isEmpty() && clip != null) {
            for (int i = 0; i < clip.getItemCount() && i <= MAX_IMAGES; i++) {
                result.add(clip.getItemAt(i).getUri());
            }
        }
        return result;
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
