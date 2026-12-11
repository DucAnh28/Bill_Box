package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
)

type contextKey string

const userCtxKey contextKey = "billbox_authenticated_user"

const maxJSONBodyBytes int64 = 64 << 10

type apiErrorResponse struct {
	Error   string `json:"error"`
	Message string `json:"message,omitempty"`
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, apiErrorResponse{
		Error:   code,
		Message: message,
	})
}

func userFromContext(ctx context.Context) (domain.User, bool) {
	u, ok := ctx.Value(userCtxKey).(domain.User)
	return u, ok
}

func capacitorCORS(next http.Handler) http.Handler {
	const capacitorOrigin = "https://localhost"
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		headers := w.Header()
		headers.Add("Vary", "Origin")
		if req.Method == http.MethodOptions {
			headers.Add("Vary", "Access-Control-Request-Method")
		}

		origins := req.Header.Values("Origin")
		if len(origins) == 1 && origins[0] == capacitorOrigin {
			headers.Set("Access-Control-Allow-Origin", capacitorOrigin)
			if req.Method == http.MethodOptions && req.Header.Get("Access-Control-Request-Method") != "" {
				headers.Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE")
				headers.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, req)
	})
}

func requireAuth(authSvc *auth.Service) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			if authSvc == nil {
				writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
				return
			}

			bearerToken, ok := parseBearerToken(req.Header.Get("Authorization"))
			if !ok {
				writeError(w, http.StatusUnauthorized, "unauthorized", "missing or invalid bearer token")
				return
			}

			user, err := authSvc.Authenticate(req.Context(), bearerToken)
			if err != nil {
				switch {
				case errors.Is(err, domain.ErrAccountDisabled):
					writeError(w, http.StatusUnauthorized, "account_disabled", "account has been disabled")
				case errors.Is(err, domain.ErrUnauthorized):
					writeError(w, http.StatusUnauthorized, "unauthorized", "invalid or expired session")
				case errors.Is(err, domain.ErrAuthNotConfigured):
					writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
				default:
					writeError(w, http.StatusInternalServerError, "internal_error", "unable to verify session")
				}
				return
			}

			ctx := context.WithValue(req.Context(), userCtxKey, user)
			next.ServeHTTP(w, req.WithContext(ctx))
		})
	}
}

func requireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		user, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}
		if user.Role != domain.RoleAdmin {
			writeError(w, http.StatusForbidden, "forbidden", "admin access required")
			return
		}
		next.ServeHTTP(w, req)
	})
}

func parseBearerToken(header string) (string, bool) {
	trimmed := strings.TrimSpace(header)
	if trimmed == "" {
		return "", false
	}
	parts := strings.SplitN(trimmed, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return "", false
	}
	tok := strings.TrimSpace(parts[1])
	if tok == "" {
		return "", false
	}
	return tok, true
}

func decodeJSON(w http.ResponseWriter, req *http.Request, dst any) error {
	req.Body = http.MaxBytesReader(w, req.Body, maxJSONBodyBytes)
	dec := json.NewDecoder(req.Body)
	dec.DisallowUnknownFields()

	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return fmt.Errorf("request body is required")
		}
		return fmt.Errorf("invalid JSON payload")
	}

	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		return fmt.Errorf("request body must contain a single JSON object")
	}
	return nil
}
