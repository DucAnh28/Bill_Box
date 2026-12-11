package httpapi

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/receipt"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

const multipartOverheadBytes int64 = 1 << 20

type receiptJobsResponse struct {
	Jobs []domain.ReceiptJob `json:"jobs"`
}

type receiptJobResponse struct {
	Job domain.ReceiptJob `json:"job"`
}

func requireReceipts(receiptSvc *receipt.Service) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			if receiptSvc == nil {
				writeError(w, http.StatusServiceUnavailable, "receipts_unavailable", "receipt service is not configured")
				return
			}
			next.ServeHTTP(w, req)
		})
	}
}

func handleUploadReceipt(receiptSvc *receipt.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		req.Body = http.MaxBytesReader(w, req.Body, storage.MaxReceiptBytes+multipartOverheadBytes)
		if err := req.ParseMultipartForm(storage.MaxReceiptBytes); err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "receipt file exceeds 10 MB limit")
				return
			}
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid multipart/form-data upload")
			return
		}
		if req.MultipartForm != nil {
			defer func() { _ = req.MultipartForm.RemoveAll() }()
		}

		file, header, err := req.FormFile("file")
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "multipart form field 'file' is required")
			return
		}
		defer file.Close()

		rawBytes, err := io.ReadAll(io.LimitReader(file, storage.MaxReceiptBytes+1))
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "receipt file exceeds 10 MB limit")
				return
			}
			writeError(w, http.StatusBadRequest, "invalid_request", "failed reading uploaded receipt file")
			return
		}
		if int64(len(rawBytes)) > storage.MaxReceiptBytes {
			writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "receipt file exceeds 10 MB limit")
			return
		}

		result, err := receiptSvc.UploadReceipt(
			req.Context(),
			caller.ID,
			header.Filename,
			header.Header.Get("Content-Type"),
			rawBytes,
		)
		if err != nil {
			writeReceiptError(w, err, "unable to store receipt upload")
			return
		}

		writeJSON(w, http.StatusAccepted, result)
	}
}

func handleListReceiptJobs(receiptSvc *receipt.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		var limit int
		if rawLimit := strings.TrimSpace(req.URL.Query().Get("limit")); rawLimit != "" {
			parsed, err := strconv.Atoi(rawLimit)
			if err != nil || parsed <= 0 {
				writeError(w, http.StatusBadRequest, "invalid_request", "invalid limit")
				return
			}
			limit = parsed
		}

		jobs, err := receiptSvc.ListJobs(req.Context(), caller.ID, limit)
		if err != nil {
			writeReceiptError(w, err, "unable to list receipt jobs")
			return
		}
		writeJSON(w, http.StatusOK, receiptJobsResponse{Jobs: jobs})
	}
}

func handleGetReceiptJob(receiptSvc *receipt.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		jobID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid receipt job id")
			return
		}

		job, err := receiptSvc.GetJob(req.Context(), caller.ID, jobID)
		if err != nil {
			writeReceiptError(w, err, "unable to load receipt job")
			return
		}
		writeJSON(w, http.StatusOK, receiptJobResponse{Job: job})
	}
}

func handleClearFailedJobs(s *receipt.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		caller, ok := userFromContext(r.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}
		count, err := s.ClearFailedJobs(r.Context(), caller.ID)
		if err != nil {
			writeReceiptError(w, err, "unable to clear failed receipt jobs")
			return
		}
		writeJSON(w, http.StatusOK, map[string]int64{"deleted": count})
	}
}

func handleRetryReceiptJob(receiptSvc *receipt.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		jobID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid receipt job id")
			return
		}

		job, err := receiptSvc.RetryJob(req.Context(), caller.ID, jobID)
		if err != nil {
			writeReceiptError(w, err, "unable to retry receipt job")
			return
		}
		writeJSON(w, http.StatusAccepted, receiptJobResponse{Job: job})
	}
}

func handleGetAttachmentFile(receiptSvc *receipt.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		attachmentID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid attachment id")
			return
		}

		resolved, err := receiptSvc.ResolveAttachmentFile(req.Context(), caller.ID, attachmentID)
		if err != nil {
			writeReceiptError(w, err, "unable to load attachment file")
			return
		}
		defer func() { _ = resolved.Content.Close() }()

		mimeType := strings.TrimSpace(resolved.MimeType)
		if mimeType == "" {
			mimeType = "application/octet-stream"
		}
		w.Header().Set("Content-Type", mimeType)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "private, max-age=300")
		w.Header().Set("Content-Disposition", "inline")
		if resolved.Size > 0 {
			w.Header().Set("Content-Length", strconv.FormatInt(resolved.Size, 10))
		}
		w.WriteHeader(http.StatusOK)
		_, _ = io.Copy(w, resolved.Content)
	}
}

func writeReceiptError(w http.ResponseWriter, err error, fallbackMessage string) {
	switch {
	case errors.Is(err, domain.ErrInvalidInput):
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
	case errors.Is(err, domain.ErrUnsupportedMediaType):
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", err.Error())
	case errors.Is(err, domain.ErrPayloadTooLarge):
		writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", err.Error())
	case errors.Is(err, domain.ErrReceiptJobNotRetryable), errors.Is(err, domain.ErrConflict):
		writeError(w, http.StatusConflict, "job_not_retryable", err.Error())
	case errors.Is(err, domain.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "resource not found")
	case errors.Is(err, domain.ErrAttachmentUnavailable):
		writeError(w, http.StatusServiceUnavailable, "attachment_unavailable", "attachment file is temporarily unavailable")
	default:
		writeError(w, http.StatusInternalServerError, "internal_error", fallbackMessage)
	}
}
