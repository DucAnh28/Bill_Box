package domain

import "errors"

var (
	ErrNotFound                   = errors.New("resource not found")
	ErrUnauthorized               = errors.New("unauthorized")
	ErrForbidden                  = errors.New("forbidden")
	ErrAccountDisabled            = errors.New("account disabled")
	ErrInvalidCredentials         = errors.New("invalid email or password")
	ErrInvalidInput               = errors.New("invalid input")
	ErrConflict                   = errors.New("conflict")
	ErrEmailAlreadyRegistered     = errors.New("email already registered")
	ErrInviteInvalid              = errors.New("invite token is invalid")
	ErrInviteExpired              = errors.New("invite has expired")
	ErrInviteAlreadyAccepted      = errors.New("invite has already been accepted")
	ErrCannotModifyOwnAdminAccess = errors.New("cannot disable or demote your own admin account")
	ErrLastActiveAdmin            = errors.New("cannot disable or demote the last active admin")
	ErrAuthNotConfigured          = errors.New("authentication is not configured")
	ErrMailDeliveryFailed         = errors.New("failed to deliver email")
	ErrCategoryNameExists         = errors.New("category name already exists for this type")
	ErrCategoryNotFound           = errors.New("category not found")
	ErrInvalidStatusTransition    = errors.New("confirmed transactions cannot revert to draft_ai")
	ErrUnsupportedMediaType       = errors.New("unsupported media type")
	ErrPayloadTooLarge            = errors.New("payload too large")
	ErrReceiptJobNotRetryable     = errors.New("receipt job is not retryable")
	ErrAttachmentUnavailable      = errors.New("attachment file is unavailable")
	ErrAIExtractionFailed         = errors.New("ai receipt extraction failed")
)
