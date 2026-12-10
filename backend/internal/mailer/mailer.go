package mailer

import (
	"context"
	"encoding/base64"
	"fmt"
	"log"
	"net/smtp"
	"os/exec"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
)

var vietnamTZ = time.FixedZone("UTC+7", 7*3600)

// InviteEmail carries the data required to deliver a 48-hour member activation invite.
type InviteEmail struct {
	To            string
	InviteURL     string
	InvitedByName string
	ExpiresAt     time.Time
}

// Mailer abstracts invite email delivery (gog gmail primary, SMTP fallback, or test stub).
type Mailer interface {
	SendInvite(ctx context.Context, msg InviteEmail) error
}

// FormatInviteEmail builds a Vietnamese plain-text subject and body for an invite email.
func FormatInviteEmail(msg InviteEmail) (subject, body string) {
	inviter := strings.TrimSpace(msg.InvitedByName)
	if inviter == "" {
		inviter = "Quản trị viên"
	}
	expiresStr := msg.ExpiresAt.In(vietnamTZ).Format("15:04 02/01/2006 (UTC+7)")

	subject = "[BillBox] Lời mời kích hoạt tài khoản sổ chi tiêu cá nhân"
	body = fmt.Sprintf(
		"Xin chào,\n\n"+
			"%s đã mời bạn tham gia BillBox — sổ thu chi cá nhân riêng tư.\n"+
			"Mỗi thành viên có không gian tài chính tách biệt hoàn toàn (Zero-Peek: quản trị viên không thể xem giao dịch hay hóa đơn của bạn).\n\n"+
			"Nhấn vào liên kết dưới đây để đặt tên hiển thị và mật khẩu:\n%s\n\n"+
			"Liên kết này có hiệu lực trong 48 giờ (hết hạn lúc %s) và chỉ dùng được một lần.\n"+
			"Nếu bạn không mong đợi email này, hãy bỏ qua.\n",
		inviter,
		msg.InviteURL,
		expiresStr,
	)
	return subject, body
}

// GogMailer delivers invite emails via the host `gog gmail send` CLI command.
type GogMailer struct {
	Bin    string
	runCmd func(ctx context.Context, name string, args ...string) ([]byte, error)
}

// NewGogMailer returns a GogMailer backed by os/exec.
func NewGogMailer(bin string) *GogMailer {
	if strings.TrimSpace(bin) == "" {
		bin = "gog"
	}
	return &GogMailer{
		Bin: bin,
		runCmd: func(ctx context.Context, name string, args ...string) ([]byte, error) {
			return exec.CommandContext(ctx, name, args...).CombinedOutput()
		},
	}
}

func (m *GogMailer) SendInvite(ctx context.Context, msg InviteEmail) error {
	if err := validateHeaderAddress(msg.To); err != nil {
		return fmt.Errorf("%w: %v", domain.ErrMailDeliveryFailed, err)
	}
	subject, body := FormatInviteEmail(msg)
	out, err := m.runCmd(ctx, m.Bin, "gmail", "send", "--to", msg.To, "--subject", subject, "--body", body)
	if err != nil {
		return fmt.Errorf("%w: gog gmail send failed: %v (%s)", domain.ErrMailDeliveryFailed, err, strings.TrimSpace(string(out)))
	}
	return nil
}

// SMTPMailer delivers invite emails using pure-Go net/smtp.
type SMTPMailer struct {
	Host     string
	Port     int
	User     string
	Pass     string
	From     string
	sendMail func(addr string, a smtp.Auth, from string, to []string, msg []byte) error
}

// NewSMTPMailer constructs a pure-Go SMTPMailer.
func NewSMTPMailer(host string, port int, user, pass, from string) *SMTPMailer {
	if strings.TrimSpace(from) == "" {
		from = user
	}
	return &SMTPMailer{
		Host:     strings.TrimSpace(host),
		Port:     port,
		User:     strings.TrimSpace(user),
		Pass:     pass,
		From:     strings.TrimSpace(from),
		sendMail: smtp.SendMail,
	}
}

func (m *SMTPMailer) SendInvite(_ context.Context, msg InviteEmail) error {
	if m.Host == "" || m.Port <= 0 {
		return fmt.Errorf("%w: SMTP host/port is not configured", domain.ErrMailDeliveryFailed)
	}
	if err := validateHeaderAddress(m.From); err != nil {
		return fmt.Errorf("%w: invalid SMTP from address: %v", domain.ErrMailDeliveryFailed, err)
	}
	if err := validateHeaderAddress(msg.To); err != nil {
		return fmt.Errorf("%w: invalid recipient address: %v", domain.ErrMailDeliveryFailed, err)
	}

	subject, body := FormatInviteEmail(msg)
	encodedSubject := "=?UTF-8?B?" + base64.StdEncoding.EncodeToString([]byte(subject)) + "?="

	rawMsg := strings.Join([]string{
		fmt.Sprintf("From: %s", m.From),
		fmt.Sprintf("To: %s", msg.To),
		fmt.Sprintf("Subject: %s", encodedSubject),
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: 8bit",
		"",
		strings.ReplaceAll(body, "\n", "\r\n"),
	}, "\r\n")

	addr := fmt.Sprintf("%s:%d", m.Host, m.Port)
	var auth smtp.Auth
	if m.User != "" || m.Pass != "" {
		auth = smtp.PlainAuth("", m.User, m.Pass, m.Host)
	}

	if err := m.sendMail(addr, auth, m.From, []string{msg.To}, []byte(rawMsg)); err != nil {
		return fmt.Errorf("%w: smtp send failed: %v", domain.ErrMailDeliveryFailed, err)
	}
	return nil
}

// AutoMailer tries primary (gog gmail) then falls back to SMTP if configured.
// If neither is configured, it skips external delivery so local dev still works.
type AutoMailer struct {
	Primary  Mailer
	Fallback Mailer
	logf     func(format string, args ...any)
}

// NewAutoMailer selects available transports from runtime configuration.
func NewAutoMailer(cfg config.Config) Mailer {
	var primary, fallback Mailer

	if cfg.GogBin != "" {
		if _, err := exec.LookPath(cfg.GogBin); err == nil {
			primary = NewGogMailer(cfg.GogBin)
		}
	}
	if cfg.SMTPHost != "" && cfg.SMTPPort > 0 {
		fallback = NewSMTPMailer(cfg.SMTPHost, cfg.SMTPPort, cfg.SMTPUser, cfg.SMTPPass, cfg.SMTPFrom)
	}

	return &AutoMailer{
		Primary:  primary,
		Fallback: fallback,
		logf:     log.Printf,
	}
}

func (m *AutoMailer) SendInvite(ctx context.Context, msg InviteEmail) error {
	if m.Primary == nil && m.Fallback == nil {
		if m.logf != nil {
			m.logf("mailer: neither gog nor SMTP configured; skipping external invite delivery to %s", msg.To)
		}
		return nil
	}

	var primaryErr error
	if m.Primary != nil {
		if err := m.Primary.SendInvite(ctx, msg); err == nil {
			return nil
		} else {
			primaryErr = err
		}
	}

	if m.Fallback != nil {
		if err := m.Fallback.SendInvite(ctx, msg); err == nil {
			return nil
		} else if primaryErr != nil {
			return fmt.Errorf("%w: primary (%v) and fallback (%v)", domain.ErrMailDeliveryFailed, primaryErr, err)
		} else {
			return err
		}
	}

	return primaryErr
}

func validateHeaderAddress(addr string) error {
	trimmed := strings.TrimSpace(addr)
	if trimmed == "" {
		return fmt.Errorf("empty email address")
	}
	if strings.ContainsAny(trimmed, "\r\n\x00") {
		return fmt.Errorf("control characters are not allowed in email address")
	}
	return nil
}
