package db

import (
	"context"
	"errors"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"strings"
)

func (s *Store) ListDeposits(ctx context.Context, userID domain.UserID) ([]domain.Deposit, error) {
	rows, err := s.Pool.Query(ctx, `SELECT id,reminder_id,bank,principal,rate_bps,to_char(start_date,'YYYY-MM-DD'),to_char(maturity,'YYYY-MM-DD'),coalesce(decision,''),actual_interest FROM bank_deposits WHERE user_id=$1 ORDER BY decision IS NOT NULL,maturity,id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []domain.Deposit{}
	for rows.Next() {
		var d domain.Deposit
		if err := rows.Scan(&d.ID, &d.ReminderID, &d.Bank, &d.Principal, &d.RateBps, &d.Start, &d.Maturity, &d.Decision, &d.ActualInterest); err != nil {
			return nil, err
		}
		result = append(result, d)
	}
	return result, rows.Err()
}

const insertTerm = `INSERT INTO bank_deposits(user_id,bank,principal,rate_bps,start_date,maturity) VALUES($1,$2,$3,$4,$5::text::date,$6::text::date)`

func (s *Store) CreateDeposit(ctx context.Context, userID domain.UserID, t domain.DepositTerm) error {
	if !t.Valid() {
		return domain.ErrInvalidInput
	}
	_, err := s.Pool.Exec(ctx, insertTerm, userID, strings.TrimSpace(t.Bank), t.Principal, t.RateBps, t.Start, t.Maturity)
	return err
}
func (s *Store) DecideDeposit(ctx context.Context, userID domain.UserID, id uuid.UUID, d domain.DepositDecision) error {
	if d.Actual == nil || *d.Actual < 0 || *d.Actual > domain.MaxDepositVND || (d.Choice != "close" && d.Choice != "compound" && d.Choice != "principal") {
		return domain.ErrInvalidInput
	}
	return pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		var bank, end, decision string
		var principal int64
		err := tx.QueryRow(ctx, `SELECT bank,principal,to_char(maturity,'YYYY-MM-DD'),coalesce(decision,'') FROM bank_deposits WHERE user_id=$1 AND id=$2 FOR UPDATE`, userID, id).Scan(&bank, &principal, &end, &decision)
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.ErrNotFound
		}
		if err != nil {
			return err
		}
		if decision != "" {
			return domain.ErrConflict
		}
		today := domain.DepositToday()
		if end > today {
			return domain.ErrInvalidInput
		}
		if d.Choice != "close" {
			if d.RateBps == nil {
				return domain.ErrInvalidInput
			}
			if d.Choice == "compound" {
				principal += *d.Actual
			}
			next := domain.DepositTerm{Bank: bank, Principal: principal, Start: today, Maturity: d.Maturity, RateBps: *d.RateBps}
			if !next.Valid() {
				return domain.ErrInvalidInput
			}
			if _, err := tx.Exec(ctx, insertTerm, userID, bank, principal, *d.RateBps, today, d.Maturity); err != nil {
				return err
			}
		}
		if *d.Actual > 0 {
			if _, err := tx.Exec(ctx, `INSERT INTO transactions(user_id,type,status,amount_vnd,merchant_or_counterparty,note,occurred_at) VALUES($1,'income','confirmed',$2,$3,'Lãi tiền gửi',now())`, userID, *d.Actual, bank); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE bank_deposits SET decision=$3,actual_interest=$4 WHERE user_id=$1 AND id=$2`, userID, id, d.Choice, *d.Actual)
		return err
	})
}
