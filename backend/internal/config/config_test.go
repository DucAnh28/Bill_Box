package config

import (
	"strings"
	"testing"
)

func TestValidateSchemaName(t *testing.T) {
	validCases := []string{
		"billbox_test",
		"billbox_prod",
		"_internal_01",
		"a",
		strings.Repeat("a", 63),
	}
	for _, tc := range validCases {
		if err := ValidateSchemaName(tc); err != nil {
			t.Errorf("ValidateSchemaName(%q) returned unexpected error: %v", tc, err)
		}
	}

	invalidCases := []struct {
		name   string
		schema string
	}{
		{name: "empty string", schema: ""},
		{name: "sql injection semicolon", schema: "public; DROP SCHEMA billbox_prod; --"},
		{name: "uppercase letters", schema: "BillBox_Test"},
		{name: "hyphens", schema: "billbox-test"},
		{name: "leading digit", schema: "1billbox"},
		{name: "spaces", schema: "billbox test"},
		{name: "dot qualified", schema: "public.billbox"},
		{name: "quotes", schema: `"billbox"`},
		{name: "exceeds 63 chars", schema: strings.Repeat("a", 64)},
	}

	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if err := ValidateSchemaName(tc.schema); err == nil {
				t.Errorf("ValidateSchemaName(%q) expected error, got nil", tc.schema)
			}
		})
	}
}

func TestLoadDefaultsAndSimpleProtocolDetection(t *testing.T) {
	t.Setenv("PORT", "")
	t.Setenv("DB_SCHEMA", "")
	t.Setenv("DB_SIMPLE_PROTOCOL", "")
	t.Setenv("DATABASE_URL", "postgresql://user:pass@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres")
	t.Setenv("HOT_RETENTION_DAYS", "")
	t.Setenv("JWT_TTL_HOURS", "")
	t.Setenv("SEED_ADMIN_EMAIL", "  Admin@Example.COM ")
	t.Setenv("SEED_ADMIN_NAME", "")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() unexpected error: %v", err)
	}
	if cfg.Port != "8095" {
		t.Errorf("expected default Port 8095, got %q", cfg.Port)
	}
	if cfg.DBSchema != "billbox_test" {
		t.Errorf("expected default DBSchema billbox_test, got %q", cfg.DBSchema)
	}
	if cfg.HotRetentionDays != 90 {
		t.Errorf("expected default HotRetentionDays 90, got %d", cfg.HotRetentionDays)
	}
	if cfg.JWTTTLHours != 168 {
		t.Errorf("expected default JWTTTLHours 168, got %d", cfg.JWTTTLHours)
	}
	if cfg.SeedAdminEmail != "admin@example.com" {
		t.Errorf("expected normalized SeedAdminEmail admin@example.com, got %q", cfg.SeedAdminEmail)
	}
	if cfg.SeedAdminName != "Admin" {
		t.Errorf("expected default SeedAdminName Admin, got %q", cfg.SeedAdminName)
	}
	if !cfg.ShouldUseSimpleProtocol() {
		t.Errorf("expected ShouldUseSimpleProtocol() to be true for :6543 Supabase pooler URL")
	}
}

func TestLoadRejectsInvalidSchema(t *testing.T) {
	t.Setenv("DB_SCHEMA", "public; DROP TABLE users")
	if _, err := Load(); err == nil {
		t.Fatalf("expected Load() to fail on invalid DB_SCHEMA")
	}
}

func TestLoadRejectsNonPositiveJWTTTLHours(t *testing.T) {
	t.Setenv("DB_SCHEMA", "billbox_test")
	for _, val := range []string{"0", "-5", "abc"} {
		t.Run(val, func(t *testing.T) {
			t.Setenv("JWT_TTL_HOURS", val)
			if _, err := Load(); err == nil {
				t.Fatalf("expected Load() to reject JWT_TTL_HOURS=%q", val)
			}
		})
	}
}

func TestLoadAndroidReleaseConfig(t *testing.T) {
	t.Setenv("DB_SCHEMA", "billbox_test")
	t.Setenv("ANDROID_LATEST_VERSION_CODE", "10100")
	t.Setenv("ANDROID_LATEST_VERSION_NAME", "1.1.0")
	t.Setenv("ANDROID_APK_DOWNLOAD_URL", "https://example.com/billbox.apk")

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load() unexpected error: %v", err)
	}
	if cfg.AndroidLatestVersionCode != 10100 || cfg.AndroidLatestVersionName != "1.1.0" || cfg.AndroidGitHubRepo != "DucAnh28/Bill_Box" {
		t.Fatalf("unexpected android config: %+v", cfg)
	}

	t.Setenv("ANDROID_LATEST_VERSION_CODE", "-1")
	if _, err := Load(); err == nil {
		t.Fatalf("expected error for negative ANDROID_LATEST_VERSION_CODE")
	}
}
