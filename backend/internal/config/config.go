package config

import (
	"fmt"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
)

var validSchemaPattern = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)

// Config holds all runtime settings for the BillBox backend.
type Config struct {
	Port             string
	AppBaseURL       string
	DatabaseURL       string
	DBSchema          string
	DBSimpleProtocol  bool
	JWTSecret         string
	JWTTTLHours       int
	SeedAdminEmail    string
	SeedAdminPassword string
	SeedAdminName     string

	AIBaseURL string
	AIModel   string
	AIAPIKey  string

	UploadDir        string
	HotRetentionDays int
	GogBin           string
	GDriveRootFolder string

	SMTPHost string
	SMTPPort int
	SMTPUser string
	SMTPPass string
	SMTPFrom string

	AndroidLatestVersionCode int
	AndroidLatestVersionName string
	AndroidAPKDownloadURL    string
	AndroidReleaseNotes      string
	AndroidGitHubRepo        string
	AndroidGitHubToken       string
}

// ValidateSchemaName verifies that a PostgreSQL schema identifier is strictly safe
// for identifier quoting and search_path configuration.
func ValidateSchemaName(schema string) error {
	if !validSchemaPattern.MatchString(schema) {
		return fmt.Errorf("invalid DB_SCHEMA %q: must match ^[a-z_][a-z0-9_]{0,62}$", schema)
	}
	return nil
}

// Load reads runtime configuration from environment variables with safe defaults.
func Load() (Config, error) {
	cfg := Config{
		Port:             envOrDefault("PORT", "8095"),
		AppBaseURL:       envOrDefault("APP_BASE_URL", "http://127.0.0.1:8095"),
		DatabaseURL:       strings.TrimSpace(os.Getenv("DATABASE_URL")),
		DBSchema:          envOrDefault("DB_SCHEMA", "billbox_test"),
		JWTSecret:         strings.TrimSpace(os.Getenv("JWT_SECRET")),
		SeedAdminEmail:    strings.ToLower(strings.TrimSpace(os.Getenv("SEED_ADMIN_EMAIL"))),
		SeedAdminPassword: os.Getenv("SEED_ADMIN_PASSWORD"),
		SeedAdminName:     envOrDefault("SEED_ADMIN_NAME", "Admin"),
		AIBaseURL:        envOrDefault("AI_BASE_URL", "http://127.0.0.1:20128/v1"),
		AIModel:          envOrDefault("AI_MODEL", "gemini/gemini-3.5-flash-lite"),
		AIAPIKey:         strings.TrimSpace(os.Getenv("AI_API_KEY")),
		UploadDir:        envOrDefault("UPLOAD_DIR", "./data/uploads"),
		GogBin:           envOrDefault("GOG_BIN", "gog"),
		GDriveRootFolder: envOrDefault("GDRIVE_ROOT_FOLDER", "BillBox"),
		SMTPHost:         strings.TrimSpace(os.Getenv("SMTP_HOST")),
		SMTPUser:                 strings.TrimSpace(os.Getenv("SMTP_USER")),
		SMTPPass:                 strings.TrimSpace(os.Getenv("SMTP_PASS")),
		SMTPFrom:                 strings.TrimSpace(os.Getenv("SMTP_FROM")),
		AndroidLatestVersionName: strings.TrimSpace(os.Getenv("ANDROID_LATEST_VERSION_NAME")),
		AndroidAPKDownloadURL:    strings.TrimSpace(os.Getenv("ANDROID_APK_DOWNLOAD_URL")),
		AndroidReleaseNotes:      strings.TrimSpace(os.Getenv("ANDROID_RELEASE_NOTES")),
		AndroidGitHubRepo:        envOrDefault("ANDROID_GITHUB_REPO", "DucAnh28/Bill_Box"),
		AndroidGitHubToken:       strings.TrimSpace(os.Getenv("ANDROID_GITHUB_TOKEN")),
	}

	if err := ValidateSchemaName(cfg.DBSchema); err != nil {
		return Config{}, err
	}

	simpleProtocol, err := envBoolOrDefault("DB_SIMPLE_PROTOCOL", false)
	if err != nil {
		return Config{}, err
	}
	cfg.DBSimpleProtocol = simpleProtocol

	jwtTTLHours, err := envIntOrDefault("JWT_TTL_HOURS", 168)
	if err != nil {
		return Config{}, err
	}
	if jwtTTLHours <= 0 {
		return Config{}, fmt.Errorf("JWT_TTL_HOURS must be positive, got %d", jwtTTLHours)
	}
	cfg.JWTTTLHours = jwtTTLHours

	retentionDays, err := envIntOrDefault("HOT_RETENTION_DAYS", 90)
	if err != nil {
		return Config{}, err
	}
	if retentionDays <= 0 {
		return Config{}, fmt.Errorf("HOT_RETENTION_DAYS must be positive, got %d", retentionDays)
	}
	cfg.HotRetentionDays = retentionDays

	smtpPort, err := envIntOrDefault("SMTP_PORT", 0)
	if err != nil {
		return Config{}, err
	}
	cfg.SMTPPort = smtpPort

	androidVersionCode, err := envIntOrDefault("ANDROID_LATEST_VERSION_CODE", 0)
	if err != nil {
		return Config{}, err
	}
	if androidVersionCode < 0 {
		return Config{}, fmt.Errorf("ANDROID_LATEST_VERSION_CODE must be non-negative, got %d", androidVersionCode)
	}
	cfg.AndroidLatestVersionCode = androidVersionCode

	return cfg, nil
}

// ShouldUseSimpleProtocol returns true when explicitly requested or when DATABASE_URL
// targets port 6543 (Supabase Transaction Pooler).
func (c Config) ShouldUseSimpleProtocol() bool {
	if c.DBSimpleProtocol {
		return true
	}
	if c.DatabaseURL == "" {
		return false
	}
	parsed, err := url.Parse(c.DatabaseURL)
	if err != nil {
		return false
	}
	return parsed.Port() == "6543"
}

func envOrDefault(key, fallback string) string {
	val := strings.TrimSpace(os.Getenv(key))
	if val == "" {
		return fallback
	}
	return val
}

func envBoolOrDefault(key string, fallback bool) (bool, error) {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback, nil
	}
	v, err := strconv.ParseBool(raw)
	if err != nil {
		return false, fmt.Errorf("invalid boolean for %s=%q: %w", key, raw, err)
	}
	return v, nil
}

func envIntOrDefault(key string, fallback int) (int, error) {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return 0, fmt.Errorf("invalid integer for %s=%q: %w", key, raw, err)
	}
	return v, nil
}
