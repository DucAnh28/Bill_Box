package receipt

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
)

// AIDestination identifies the configured server and model for a scan or retry.
// Queue entries only store the digest. A replacement key for the same endpoint is safe.
type AIDestination struct {
	ID     string `json:"id"`
	Origin string `json:"origin"`
	Model  string `json:"model"`
}

func (p *NineRouterProvider) Destination() AIDestination {
	u, _ := url.Parse(p.BaseURL)
	sum := sha256.Sum256([]byte(p.BaseURL + "\x00" + p.Model))
	return AIDestination{ID: hex.EncodeToString(sum[:]), Origin: u.Scheme + "://" + u.Host, Model: p.Model}
}

func (a *ConfiguredAI) Destination() *AIDestination {
	if a == nil {
		return nil
	}
	if p := a.current(); p != nil {
		d := p.Destination()
		return &d
	}
	return nil
}

// AISettings is the only representation sent back to the administrator.
type AISettings struct {
	BaseURL   string `json:"baseUrl"`
	Model     string `json:"model"`
	HasAPIKey bool   `json:"hasApiKey"`
}

type AISettingsInput struct {
	BaseURL string  `json:"baseUrl"`
	Model   string  `json:"model"`
	APIKey  *string `json:"apiKey"` // omitted keeps the secret, empty explicitly removes it
}

// ConfiguredAI keeps immutable provider snapshots so a settings change never
// changes the destination or credentials of an in-flight extraction.
type ConfiguredAI struct {
	mu       sync.RWMutex
	path     string
	seal     cipher.AEAD
	provider *NineRouterProvider
}

func OpenAISettings(uploadDir, schema, secret string) (*ConfiguredAI, error) {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("billbox/receipt-ai/v1/" + schema))
	block, err := aes.NewCipher(mac.Sum(nil))
	if err != nil {
		return nil, err
	}
	seal, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, err
	}
	a := &ConfiguredAI{path: filepath.Join(uploadDir, ".receipt-ai-"+schema+".enc"), seal: seal}
	data, err := os.ReadFile(a.path)
	if errors.Is(err, os.ErrNotExist) {
		return a, nil
	}
	if err != nil {
		return nil, err
	}
	plain, err := seal.Open(nil, nil, data, nil)
	if err != nil {
		return a, errors.New("cannot decrypt receipt AI settings, reconfigure in Settings")
	}
	var config AISettingsInput
	if err := json.Unmarshal(plain, &config); err != nil || config.APIKey == nil {
		return a, errors.New("invalid receipt AI settings, reconfigure in Settings")
	}
	a.provider = NewNineRouterProvider(config.BaseURL, config.Model, *config.APIKey, nil)
	return a, nil
}

func (a *ConfiguredAI) current() *NineRouterProvider {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.provider
}

func (a *ConfiguredAI) Ready() bool {
	return a.current() != nil
}

func (a *ConfiguredAI) Settings() AISettings {
	p := a.current()
	if p == nil {
		return AISettings{}
	}
	return AISettings{BaseURL: p.BaseURL, Model: p.Model, HasAPIKey: p.APIKey != ""}
}

func validGateway(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 1024 || u.Hostname() == "" || u.User != nil ||
		u.RawQuery != "" || u.ForceQuery || strings.ContainsAny(raw, `# \`) {
		return false
	}
	host := strings.ToLower(u.Hostname())
	ip := net.ParseIP(host)
	if ip != nil && (ip.IsLinkLocalUnicast() || ip.IsUnspecified() || ip.IsMulticast()) {
		return false
	}
	local := host == "localhost" || host == "host.docker.internal" || ip.IsLoopback() || ip.IsPrivate()
	return u.Scheme == "https" || (u.Scheme == "http" && local)
}

func (a *ConfiguredAI) Save(input AISettingsInput) error {
	input.BaseURL = strings.TrimRight(strings.TrimSpace(input.BaseURL), "/")
	input.Model = strings.TrimSpace(input.Model)
	if !validGateway(input.BaseURL) || len(input.Model) == 0 || len(input.Model) > 256 || strings.IndexFunc(input.Model, unicode.IsControl) >= 0 {
		return fmt.Errorf("%w: invalid gateway or model", domain.ErrInvalidInput)
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	key := ""
	if input.APIKey != nil {
		key = strings.TrimSpace(*input.APIKey)
		if len(key) > 4096 || strings.IndexFunc(key, unicode.IsControl) >= 0 {
			return fmt.Errorf("%w: invalid API key", domain.ErrInvalidInput)
		}
	} else if a.provider != nil {
		if a.provider.APIKey != "" && a.provider.BaseURL != input.BaseURL {
			return fmt.Errorf("%w: replace or remove the key when changing gateways", domain.ErrInvalidInput)
		}
		key = a.provider.APIKey
	}
	input.APIKey = &key
	plain, err := json.Marshal(input)
	if err != nil {
		return err
	}
	if err := storage.WriteFileAtomic(a.path, a.seal.Seal(nil, nil, plain, nil)); err != nil {
		return err
	}
	a.provider = NewNineRouterProvider(input.BaseURL, input.Model, key, nil)
	return nil
}

func (a *ConfiguredAI) Extract(ctx context.Context, images []Image, categories []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error) {
	p := a.current()
	if p == nil {
		return domain.ReceiptExtractionResult{}, nil, errors.New("Quản trị viên cần thiết lập AI đọc hóa đơn trong Cài đặt trước khi thử lại.")
	}
	return p.Extract(ctx, images, categories)
}
