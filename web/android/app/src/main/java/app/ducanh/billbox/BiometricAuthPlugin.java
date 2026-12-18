package app.ducanh.billbox;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Hardware-backed BIOMETRIC_STRONG vault encrypting BillBox's revocable biometric token inside AndroidKeyStore.
 */
@CapacitorPlugin(name = "BiometricAuth")
public class BiometricAuthPlugin extends Plugin {
    private static final String PREFS_NAME = "billbox_biometric_vault";
    private static final String PREF_CIPHERTEXT = "ciphertext";
    private static final String PREF_IV = "iv";
    private static final String PREF_SESSION_ID = "sessionId";
    private static final String PREF_USER_ID = "userId";
    private static final String PREF_EMAIL = "email";
    private static final String PREF_DISPLAY_NAME = "displayName";

    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "billbox_biometric_aes_v1";
    private static final String CIPHER_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    private final AtomicBoolean promptActive = new AtomicBoolean(false);

    static String mapAvailabilityReason(int code) {
        switch (code) {
            case BiometricManager.BIOMETRIC_SUCCESS:
                return "ready";
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED:
                return "none_enrolled";
            case BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE:
                return "hw_unavailable";
            default:
                return "no_hardware";
        }
    }

    static String mapPromptErrorCode(int errorCode, boolean isEnroll) {
        switch (errorCode) {
            case BiometricPrompt.ERROR_NEGATIVE_BUTTON:
                return isEnroll ? "cancelled" : "use_password";
            case BiometricPrompt.ERROR_USER_CANCELED:
            case BiometricPrompt.ERROR_CANCELED:
                return "cancelled";
            case BiometricPrompt.ERROR_LOCKOUT:
            case BiometricPrompt.ERROR_LOCKOUT_PERMANENT:
                return "lockout";
            default:
                return "biometric_error";
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("Ứng dụng chưa sẵn sàng để kiểm tra vân tay.", "biometric_error");
            return;
        }

        int code = BiometricManager.from(context).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        boolean available = code == BiometricManager.BIOMETRIC_SUCCESS;
        String reason = mapAvailabilityReason(code);

        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String ciphertextB64 = prefs.getString(PREF_CIPHERTEXT, "");
        String ivB64 = prefs.getString(PREF_IV, "");
        String sessionId = prefs.getString(PREF_SESSION_ID, "");
        String userId = prefs.getString(PREF_USER_ID, "");
        String email = prefs.getString(PREF_EMAIL, "");
        String displayName = prefs.getString(PREF_DISPLAY_NAME, "");

        boolean hasVault = !isBlank(ciphertextB64)
                && !isBlank(ivB64)
                && !isBlank(sessionId)
                && !isBlank(userId)
                && !isBlank(email);

        JSObject ret = new JSObject();
        ret.put("available", available);
        ret.put("reason", reason);

        if (!hasVault) {
            if (!prefs.getAll().isEmpty()) {
                wipeVault(context);
            }
            ret.put("enrolled", false);
            ret.put("invalidated", false);
            call.resolve(ret);
            return;
        }

        try {
            byte[] ivBytes = Base64.decode(ivB64, Base64.NO_WRAP);
            initDecryptCipher(ivBytes);
            ret.put("enrolled", true);
            ret.put("invalidated", false);
            ret.put("sessionId", sessionId);
            ret.put("userId", userId);
            ret.put("email", email);
            ret.put("displayName", displayName);
            call.resolve(ret);
        } catch (Exception e) {
            wipeVault(context);
            ret.put("enrolled", false);
            ret.put("invalidated", true);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void enroll(PluginCall call) {
        Context context = getContext();
        AppCompatActivity activity = getActivity();
        if (context == null || activity == null) {
            call.reject("Ứng dụng chưa sẵn sàng để bật vân tay.", "biometric_error");
            return;
        }

        String biometricToken = safeTrim(call.getString("biometricToken"));
        String sessionId = safeTrim(call.getString("sessionId"));
        String userId = safeTrim(call.getString("userId"));
        String email = safeTrim(call.getString("email"));
        String displayName = safeTrim(call.getString("displayName"));

        if (isBlank(biometricToken) || isBlank(sessionId) || isBlank(userId) || isBlank(email)) {
            call.reject("Thiếu thông tin phiên để lưu khoá vân tay.", "biometric_error");
            return;
        }

        int avail = BiometricManager.from(context).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        if (avail != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("Thiết bị chưa sẵn sàng xác thực vân tay mạnh.", mapAvailabilityReason(avail));
            return;
        }

        if (!promptActive.compareAndSet(false, true)) {
            call.reject("Đang chờ xác thực vân tay.", "prompt_busy");
            return;
        }

        try {
            SecretKey key = generateFreshBiometricKey();
            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key);

            BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Bật mở khoá vân tay BillBox")
                    .setSubtitle(email)
                    .setDescription("Chạm cảm biến vân tay để bảo vệ sổ thu chi trên thiết bị này.")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setNegativeButtonText("Huỷ")
                    .setConfirmationRequired(false)
                    .build();

            activity.runOnUiThread(() -> {
                try {
                    BiometricPrompt prompt = new BiometricPrompt(
                            activity,
                            ContextCompat.getMainExecutor(activity),
                            new BiometricPrompt.AuthenticationCallback() {
                                @Override
                                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                    try {
                                        BiometricPrompt.CryptoObject crypto = result.getCryptoObject();
                                        Cipher authedCipher = crypto != null ? crypto.getCipher() : null;
                                        if (authedCipher == null) {
                                            call.reject("Không khởi tạo được bộ mã hoá vân tay.", "biometric_error");
                                            return;
                                        }
                                        byte[] encrypted = authedCipher.doFinal(biometricToken.getBytes(StandardCharsets.UTF_8));
                                        byte[] iv = authedCipher.getIV();

                                        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                                        prefs.edit()
                                                .putString(PREF_CIPHERTEXT, Base64.encodeToString(encrypted, Base64.NO_WRAP))
                                                .putString(PREF_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                                                .putString(PREF_SESSION_ID, sessionId)
                                                .putString(PREF_USER_ID, userId)
                                                .putString(PREF_EMAIL, email)
                                                .putString(PREF_DISPLAY_NAME, displayName)
                                                .apply();

                                        JSObject ret = new JSObject();
                                        ret.put("enrolled", true);
                                        call.resolve(ret);
                                    } catch (Exception e) {
                                        wipeVault(context);
                                        call.reject("Không thể lưu khoá vân tay vào thiết bị.", "biometric_error");
                                    } finally {
                                        promptActive.set(false);
                                    }
                                }

                                @Override
                                public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                    promptActive.set(false);
                                    String mapped = mapPromptErrorCode(errorCode, true);
                                    String message = errString.length() > 0 ? errString.toString() : "Xác thực vân tay bị huỷ.";
                                    call.reject(message, mapped);
                                }
                            });
                    prompt.authenticate(promptInfo, new BiometricPrompt.CryptoObject(cipher));
                } catch (Exception e) {
                    promptActive.set(false);
                    call.reject("Không mở được hộp thoại vân tay.", "biometric_error");
                }
            });
        } catch (Exception e) {
            promptActive.set(false);
            wipeVault(context);
            call.reject("Không tạo được khoá bảo mật Android Keystore.", "biometric_error");
        }
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        Context context = getContext();
        AppCompatActivity activity = getActivity();
        if (context == null || activity == null) {
            call.reject("Ứng dụng chưa sẵn sàng để mở khoá vân tay.", "biometric_error");
            return;
        }

        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String ciphertextB64 = prefs.getString(PREF_CIPHERTEXT, "");
        String ivB64 = prefs.getString(PREF_IV, "");
        String sessionId = prefs.getString(PREF_SESSION_ID, "");
        String userId = prefs.getString(PREF_USER_ID, "");
        String email = prefs.getString(PREF_EMAIL, "");
        String displayName = prefs.getString(PREF_DISPLAY_NAME, "");

        if (isBlank(ciphertextB64) || isBlank(ivB64) || isBlank(sessionId) || isBlank(userId) || isBlank(email)) {
            call.reject("Chưa bật mở khoá vân tay.", "not_enrolled");
            return;
        }

        if (!promptActive.compareAndSet(false, true)) {
            call.reject("Đang chờ xác thực vân tay.", "prompt_busy");
            return;
        }

        try {
            byte[] ciphertext = Base64.decode(ciphertextB64, Base64.NO_WRAP);
            byte[] ivBytes = Base64.decode(ivB64, Base64.NO_WRAP);
            Cipher cipher = initDecryptCipher(ivBytes);

            String subtitle = isBlank(displayName) ? email : (displayName + " · " + email);
            BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Mở khoá sổ BillBox")
                    .setSubtitle(subtitle)
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .setNegativeButtonText("Dùng mật khẩu")
                    .setConfirmationRequired(false)
                    .build();

            activity.runOnUiThread(() -> {
                try {
                    BiometricPrompt prompt = new BiometricPrompt(
                            activity,
                            ContextCompat.getMainExecutor(activity),
                            new BiometricPrompt.AuthenticationCallback() {
                                @Override
                                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                    try {
                                        BiometricPrompt.CryptoObject crypto = result.getCryptoObject();
                                        Cipher authedCipher = crypto != null ? crypto.getCipher() : null;
                                        if (authedCipher == null) {
                                            call.reject("Không nhận được khoá giải mã vân tay.", "biometric_error");
                                            return;
                                        }
                                        byte[] plainBytes = authedCipher.doFinal(ciphertext);
                                        String biometricToken = new String(plainBytes, StandardCharsets.UTF_8);

                                        JSObject ret = new JSObject();
                                        ret.put("biometricToken", biometricToken);
                                        ret.put("sessionId", sessionId);
                                        ret.put("userId", userId);
                                        ret.put("email", email);
                                        ret.put("displayName", displayName);
                                        call.resolve(ret);
                                    } catch (Exception e) {
                                        call.reject("Không giải mã được phiên vân tay.", "biometric_error");
                                    } finally {
                                        promptActive.set(false);
                                    }
                                }

                                @Override
                                public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                    promptActive.set(false);
                                    String mapped = mapPromptErrorCode(errorCode, false);
                                    String message = errString.length() > 0 ? errString.toString() : "Xác thực vân tay bị huỷ.";
                                    if ("lockout".equals(mapped)) {
                                        message = "Cảm biến vân tay đang tạm khoá do thử quá nhiều lần. Vui lòng thử lại sau hoặc dùng mật khẩu.";
                                    }
                                    call.reject(message, mapped);
                                }
                            });
                    prompt.authenticate(promptInfo, new BiometricPrompt.CryptoObject(cipher));
                } catch (Exception e) {
                    promptActive.set(false);
                    call.reject("Không mở được hộp thoại vân tay.", "biometric_error");
                }
            });
        } catch (KeyPermanentlyInvalidatedException e) {
            promptActive.set(false);
            wipeVault(context);
            call.reject("Dữ liệu vân tay trên thiết bị đã thay đổi. Vui lòng đăng nhập lại bằng mật khẩu.", "key_invalidated");
        } catch (Exception e) {
            promptActive.set(false);
            wipeVault(context);
            call.reject("Khoá vân tay không còn hợp lệ. Vui lòng đăng nhập lại bằng mật khẩu.", "key_invalidated");
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        Context context = getContext();
        if (context != null) {
            wipeVault(context);
        }
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    private static SecretKey generateFreshBiometricKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            ks.deleteEntry(KEY_ALIAS);
        }

        KeyGenParameterSpec.Builder specBuilder = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            specBuilder.setInvalidatedByBiometricEnrollment(true);
        }

        KeyGenerator keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        keyGen.init(specBuilder.build());
        return keyGen.generateKey();
    }

    private static Cipher initDecryptCipher(byte[] ivBytes) throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        SecretKey secretKey = (SecretKey) ks.getKey(KEY_ALIAS, null);
        if (secretKey == null) {
            throw new IllegalStateException("Biometric key missing");
        }
        Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(GCM_TAG_BITS, ivBytes));
        return cipher;
    }

    private static void wipeVault(Context context) {
        try {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply();
        } catch (Exception ignored) {
        }
        try {
            KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
            ks.load(null);
            if (ks.containsAlias(KEY_ALIAS)) {
                ks.deleteEntry(KEY_ALIAS);
            }
        } catch (Exception ignored) {
        }
    }

    private static String safeTrim(String value) {
        return value == null ? "" : value.trim();
    }

    private static boolean isBlank(String value) {
        return value == null || value.trim().isEmpty();
    }
}
