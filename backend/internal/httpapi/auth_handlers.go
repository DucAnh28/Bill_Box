package httpapi

import (
	"errors"
	"net/http"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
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
