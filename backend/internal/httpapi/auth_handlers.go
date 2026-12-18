package httpapi

import (
	"errors"
	"net/http"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type acceptInviteRequest struct {
	Token       string `json:"token"`
	DisplayName string `json:"displayName"`
	Password    string `json:"password"`
}

type biometricEnrollRequest struct {
	DeviceLabel string `json:"deviceLabel"`
}

type biometricEnrollResponse struct {
	SessionID      uuid.UUID `json:"sessionId"`
	BiometricToken string    `json:"biometricToken"`
	ExpiresAt      time.Time `json:"expiresAt"`
}

type biometricLoginRequest struct {
	BiometricToken string `json:"biometricToken"`
}

type authSessionResponse struct {
	Token string      `json:"token"`
	User  domain.User `json:"user"`
}

type meResponse struct {
	User domain.User `json:"user"`
}

func handleLogin(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if authSvc == nil {
			writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			return
		}

		var body loginRequest
		if err := decodeJSON(w, req, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		token, user, err := authSvc.Login(req.Context(), body.Email, body.Password)
		if err != nil {
			switch {
			case errors.Is(err, domain.ErrInvalidCredentials):
				writeError(w, http.StatusUnauthorized, "invalid_credentials", "invalid email or password")
			case errors.Is(err, domain.ErrAccountDisabled):
				writeError(w, http.StatusForbidden, "account_disabled", "this account has been disabled")
			case errors.Is(err, domain.ErrAuthNotConfigured):
				writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			default:
				writeError(w, http.StatusInternalServerError, "internal_error", "login failed")
			}
			return
		}

		writeJSON(w, http.StatusOK, authSessionResponse{
			Token: token,
			User:  user,
		})
	}
}

func handleAcceptInvite(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if authSvc == nil {
			writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			return
		}

		var body acceptInviteRequest
		if err := decodeJSON(w, req, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		token, user, err := authSvc.AcceptInvite(req.Context(), body.Token, body.DisplayName, body.Password)
		if err != nil {
			switch {
			case errors.Is(err, domain.ErrInvalidInput), errors.Is(err, domain.ErrInviteInvalid):
				writeError(w, http.StatusBadRequest, "invalid_invite", err.Error())
			case errors.Is(err, domain.ErrInviteAlreadyAccepted):
				writeError(w, http.StatusConflict, "invite_already_accepted", "invite has already been used")
			case errors.Is(err, domain.ErrEmailAlreadyRegistered):
				writeError(w, http.StatusConflict, "email_already_registered", "an account with this email already exists")
			case errors.Is(err, domain.ErrInviteExpired):
				writeError(w, http.StatusGone, "invite_expired", "invite link has expired")
			case errors.Is(err, domain.ErrAuthNotConfigured):
				writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			default:
				writeError(w, http.StatusInternalServerError, "internal_error", "unable to accept invite")
			}
			return
		}

		writeJSON(w, http.StatusCreated, authSessionResponse{
			Token: token,
			User:  user,
		})
	}
}

func handleMe() http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		user, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}
		writeJSON(w, http.StatusOK, meResponse{User: user})
	}
}

func handleBiometricEnroll(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if authSvc == nil {
			writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			return
		}
		user, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		var body biometricEnrollRequest
		if err := decodeJSON(w, req, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		sess, rawToken, err := authSvc.EnrollBiometric(req.Context(), user.ID, body.DeviceLabel)
		if err != nil {
			switch {
			case errors.Is(err, domain.ErrInvalidInput):
				writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			case errors.Is(err, domain.ErrAccountDisabled):
				writeError(w, http.StatusForbidden, "account_disabled", "this account has been disabled")
			case errors.Is(err, domain.ErrUnauthorized):
				writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			case errors.Is(err, domain.ErrAuthNotConfigured):
				writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			default:
				writeError(w, http.StatusInternalServerError, "internal_error", "unable to enroll biometric session")
			}
			return
		}

		writeJSON(w, http.StatusCreated, biometricEnrollResponse{
			SessionID:      sess.ID,
			BiometricToken: rawToken,
			ExpiresAt:      sess.ExpiresAt,
		})
	}
}

func handleBiometricLogin(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if authSvc == nil {
			writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			return
		}

		var body biometricLoginRequest
		if err := decodeJSON(w, req, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		token, user, err := authSvc.LoginWithBiometric(req.Context(), body.BiometricToken)
		if err != nil {
			switch {
			case errors.Is(err, domain.ErrUnauthorized):
				writeError(w, http.StatusUnauthorized, "unauthorized", "invalid or expired biometric session")
			case errors.Is(err, domain.ErrAccountDisabled):
				writeError(w, http.StatusForbidden, "account_disabled", "this account has been disabled")
			case errors.Is(err, domain.ErrAuthNotConfigured):
				writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			default:
				writeError(w, http.StatusInternalServerError, "internal_error", "biometric login failed")
			}
			return
		}

		writeJSON(w, http.StatusOK, authSessionResponse{
			Token: token,
			User:  user,
		})
	}
}

func handleBiometricRevoke(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if authSvc == nil {
			writeError(w, http.StatusServiceUnavailable, "auth_unavailable", "authentication is not configured")
			return
		}
		user, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		sessionID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid biometric session id")
			return
		}

		if err := authSvc.RevokeBiometric(req.Context(), user.ID, sessionID); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "unable to revoke biometric session")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
