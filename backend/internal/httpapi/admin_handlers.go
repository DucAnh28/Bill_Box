package httpapi

import (
	"errors"
	"net/http"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

type createInviteRequest struct {
	Email string `json:"email"`
}

type adminInviteResponse struct {
	Invite domain.UserInvite `json:"invite"`
}

type adminInvitesResponse struct {
	Invites []domain.UserInvite `json:"invites"`
}

type adminUserResponse struct {
	User domain.User `json:"user"`
}

type adminUsersResponse struct {
	Users []domain.User `json:"users"`
}

type patchAdminUserRequest struct {
	Status *domain.UserStatus `json:"status"`
	Role   *domain.Role       `json:"role"`
}

func handleAdminCreateInvite(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		var body createInviteRequest
		if err := decodeJSON(w, req, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		invite, err := authSvc.CreateInvite(req.Context(), caller, body.Email)
		if err != nil {
			switch {
			case errors.Is(err, domain.ErrInvalidInput):
				writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			case errors.Is(err, domain.ErrForbidden):
				writeError(w, http.StatusForbidden, "forbidden", "admin access required")
			case errors.Is(err, domain.ErrEmailAlreadyRegistered):
				writeError(w, http.StatusConflict, "email_already_registered", "user with this email already exists")
			case errors.Is(err, domain.ErrMailDeliveryFailed):
				writeError(w, http.StatusBadGateway, "mail_delivery_failed", "unable to send invite email")
			default:
				writeError(w, http.StatusInternalServerError, "internal_error", "unable to create invite")
			}
			return
		}

		writeJSON(w, http.StatusCreated, adminInviteResponse{Invite: invite})
	}
}

func handleAdminListInvites(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		invites, err := authSvc.ListInvites(req.Context(), caller)
		if err != nil {
			if errors.Is(err, domain.ErrForbidden) {
				writeError(w, http.StatusForbidden, "forbidden", "admin access required")
				return
			}
			writeError(w, http.StatusInternalServerError, "internal_error", "unable to list invites")
			return
		}

		writeJSON(w, http.StatusOK, adminInvitesResponse{Invites: invites})
	}
}

func handleAdminRevokeInvite(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		inviteID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid invite id")
			return
		}

		if err := authSvc.RevokeInvite(req.Context(), caller, inviteID); err != nil {
			switch {
			case errors.Is(err, domain.ErrForbidden):
				writeError(w, http.StatusForbidden, "forbidden", "admin access required")
			case errors.Is(err, domain.ErrNotFound):
				writeError(w, http.StatusNotFound, "not_found", "invite not found")
			case errors.Is(err, domain.ErrInviteAlreadyAccepted):
				writeError(w, http.StatusConflict, "invite_already_accepted", "cannot revoke an already accepted invite")
			default:
				writeError(w, http.StatusInternalServerError, "internal_error", "unable to revoke invite")
			}
			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

func handleAdminListUsers(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		users, err := authSvc.ListUsers(req.Context(), caller)
		if err != nil {
			if errors.Is(err, domain.ErrForbidden) {
				writeError(w, http.StatusForbidden, "forbidden", "admin access required")
				return
			}
			writeError(w, http.StatusInternalServerError, "internal_error", "unable to list users")
			return
		}

		writeJSON(w, http.StatusOK, adminUsersResponse{Users: users})
	}
}

func handleAdminUpdateUser(authSvc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		targetID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid user id")
			return
		}

		var body patchAdminUserRequest
		if err := decodeJSON(w, req, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		updated, err := authSvc.UpdateUser(req.Context(), caller, targetID, body.Status, body.Role)
		if err != nil {
			switch {
			case errors.Is(err, domain.ErrInvalidInput),
				errors.Is(err, domain.ErrCannotModifyOwnAdminAccess),
				errors.Is(err, domain.ErrLastActiveAdmin):
				writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			case errors.Is(err, domain.ErrForbidden):
				writeError(w, http.StatusForbidden, "forbidden", "admin access required")
			case errors.Is(err, domain.ErrNotFound):
				writeError(w, http.StatusNotFound, "not_found", "user not found")
			default:
				writeError(w, http.StatusInternalServerError, "internal_error", "unable to update user")
			}
			return
		}

		writeJSON(w, http.StatusOK, adminUserResponse{User: updated})
	}
}
