package mailer

import (
	"context"
	"errors"
	"net/smtp"
	"strings"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
)

func TestFormatInviteEmail(t *testing.T) {
	expires := time.Date(2026, 12, 12, 3, 30, 0, 0, time.UTC)
	subject, body := FormatInviteEmail(InviteEmail{
		To:            "member@example.com",
		InviteURL:     "https://billbox.example.com/accept-invite?token=abc123",
		InvitedByName: "Đức Anh",
		ExpiresAt:     expires,
	})

	if !strings.Contains(subject, "BillBox") {
		t.Fatalf("expected subject to mention BillBox, got %q", subject)
	}
	for _, want := range []string{
		"Đức Anh",
		"https://billbox.example.com/accept-invite?token=abc123",
		"48 giờ",
		"10:30 12/12/2026 (UTC+7)",
	} {
		if !strings.Contains(body, want) {
			t.Errorf("expected body to contain %q, got %q", want, body)
		}
	}
}

func TestSMTPMailerRejectsHeaderInjection(t *testing.T) {
	called := false
	m := &SMTPMailer{
		Host: "smtp.example.com",
		Port: 587,
		From: "noreply@example.com",
		sendMail: func(string, smtp.Auth, string, []string, []byte) error {
			called = true
			return nil
		},
	}

	err := m.SendInvite(context.Background(), InviteEmail{
		To:        "victim@example.com\r\nBcc: evil@example.com",
		InviteURL: "https://billbox.example.com/accept-invite?token=secret",
		ExpiresAt: time.Now().Add(48 * time.Hour),
	})
	if !errors.Is(err, domain.ErrMailDeliveryFailed) {
		t.Fatalf("expected ErrMailDeliveryFailed, got %v", err)
	}
	if called {
		t.Fatalf("expected SMTP sendMail not to be invoked on header injection attempt")
	}

	m.From = "noreply@example.com\nInjected: bad"
	err = m.SendInvite(context.Background(), InviteEmail{
		To:        "valid@example.com",
		InviteURL: "https://billbox.example.com/accept-invite?token=secret",
		ExpiresAt: time.Now().Add(48 * time.Hour),
	})
	if !errors.Is(err, domain.ErrMailDeliveryFailed) {
		t.Fatalf("expected ErrMailDeliveryFailed on bad From header, got %v", err)
	}
}

func TestAutoMailerFallbackAndFailure(t *testing.T) {
	secretToken := "super-secret-raw-token"
	msg := InviteEmail{
		To:            "friend@example.com",
		InviteURL:     "https://billbox.example.com/accept-invite?token=" + secretToken,
		InvitedByName: "Admin",
		ExpiresAt:     time.Now().Add(48 * time.Hour),
	}

	t.Run("falls back to SMTP when gog fails", func(t *testing.T) {
		var smtpRecipient string
		auto := &AutoMailer{
			Primary: &GogMailer{
				Bin: "gog",
				runCmd: func(context.Context, string, ...string) ([]byte, error) {
					return []byte("auth expired"), errors.New("exit status 1")
				},
			},
			Fallback: &SMTPMailer{
				Host: "smtp.example.com",
				Port: 587,
				User: "bot@example.com",
				Pass: "pass",
				From: "bot@example.com",
				sendMail: func(addr string, _ smtp.Auth, from string, to []string, raw []byte) error {
					smtpRecipient = to[0]
					if addr != "smtp.example.com:587" || from != "bot@example.com" {
						t.Fatalf("unexpected smtp params: addr=%s from=%s", addr, from)
					}
					if !strings.Contains(string(raw), secretToken) {
						t.Fatalf("expected SMTP payload to include invite URL")
					}
					return nil
				},
			},
		}

		if err := auto.SendInvite(context.Background(), msg); err != nil {
			t.Fatalf("expected fallback to succeed, got %v", err)
		}
		if smtpRecipient != msg.To {
			t.Fatalf("expected recipient %q, got %q", msg.To, smtpRecipient)
		}
	})

	t.Run("returns ErrMailDeliveryFailed without fallback and never leaks token", func(t *testing.T) {
		auto := &AutoMailer{
			Primary: &GogMailer{
				Bin: "gog",
				runCmd: func(context.Context, string, ...string) ([]byte, error) {
					return []byte("network unreachable"), errors.New("exit status 1")
				},
			},
		}

		err := auto.SendInvite(context.Background(), msg)
		if !errors.Is(err, domain.ErrMailDeliveryFailed) {
			t.Fatalf("expected ErrMailDeliveryFailed, got %v", err)
		}
		if strings.Contains(err.Error(), secretToken) {
			t.Fatalf("error leaked secret invite token: %v", err)
		}
	})

	t.Run("unconfigured local dev skips delivery cleanly without logging token", func(t *testing.T) {
		var logged string
		m := NewAutoMailer(config.Config{
			GogBin: "definitely-nonexistent-gog-binary-xyz",
		})
		auto := m.(*AutoMailer)
		auto.logf = func(format string, args ...any) {
			logged = format + ":" + strings.Join(func() []string {
				out := make([]string, len(args))
				for i, a := range args {
					out[i], _ = a.(string)
				}
				return out
			}(), ",")
		}

		if err := auto.SendInvite(context.Background(), msg); err != nil {
			t.Fatalf("expected nil in unconfigured dev mode, got %v", err)
		}
		if strings.Contains(logged, secretToken) {
			t.Fatalf("log leaked invite token: %s", logged)
		}
	})
}
