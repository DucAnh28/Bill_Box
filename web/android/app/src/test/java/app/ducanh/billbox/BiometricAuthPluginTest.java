package app.ducanh.billbox;

import static org.junit.Assert.assertEquals;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;

import org.junit.Test;

public class BiometricAuthPluginTest {
    @Test
    public void mapsBiometricAvailabilityReasons() {
        assertEquals("ready", BiometricAuthPlugin.mapAvailabilityReason(BiometricManager.BIOMETRIC_SUCCESS));
        assertEquals("none_enrolled", BiometricAuthPlugin.mapAvailabilityReason(BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED));
        assertEquals("hw_unavailable", BiometricAuthPlugin.mapAvailabilityReason(BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE));
        assertEquals("no_hardware", BiometricAuthPlugin.mapAvailabilityReason(BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE));
    }

    @Test
    public void mapsPromptErrorsAcrossEnrollAndUnlock() {
        assertEquals("cancelled", BiometricAuthPlugin.mapPromptErrorCode(BiometricPrompt.ERROR_NEGATIVE_BUTTON, true));
        assertEquals("use_password", BiometricAuthPlugin.mapPromptErrorCode(BiometricPrompt.ERROR_NEGATIVE_BUTTON, false));
        assertEquals("cancelled", BiometricAuthPlugin.mapPromptErrorCode(BiometricPrompt.ERROR_USER_CANCELED, false));
        assertEquals("cancelled", BiometricAuthPlugin.mapPromptErrorCode(BiometricPrompt.ERROR_CANCELED, true));
        assertEquals("lockout", BiometricAuthPlugin.mapPromptErrorCode(BiometricPrompt.ERROR_LOCKOUT, false));
        assertEquals("lockout", BiometricAuthPlugin.mapPromptErrorCode(BiometricPrompt.ERROR_LOCKOUT_PERMANENT, false));
        assertEquals("biometric_error", BiometricAuthPlugin.mapPromptErrorCode(BiometricPrompt.ERROR_HW_UNAVAILABLE, false));
    }
}
