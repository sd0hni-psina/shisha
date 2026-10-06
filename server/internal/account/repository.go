// Package account owns owner accounts and the cookie-based session endpoints under /auth.
package account

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"shisha/server/internal/store"
)

// Repository is SQL and mapping only.
type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

// Account is what a login checks.
type Account struct {
	ID           string
	PasswordHash string
}

// Insert creates an account unless the email is taken; inserted is false then. The comparison is
// case-insensitive: the column is citext.
func (r *Repository) Insert(ctx context.Context, q store.Querier, email, passwordHash, displayName string, now time.Time) (id string, inserted bool, err error) {
	err = q.QueryRow(ctx, `
		insert into accounts (email, password_hash, display_name, created_at)
		values ($1, $2, $3, $4)
		on conflict (email) do nothing
		returning id`, email, passwordHash, displayName, now).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("insert account: %w", err)
	}
	return id, true, nil
}

// GetByEmail finds an account ignoring the case of the email.
func (r *Repository) GetByEmail(ctx context.Context, q store.Querier, email string) (Account, error) {
	var a Account
	err := q.QueryRow(ctx, `select id, password_hash from accounts where email = $1`, email).Scan(&a.ID, &a.PasswordHash)
	if err != nil {
		return Account{}, fmt.Errorf("get account by email: %w", store.NotFound(err))
	}
	return a, nil
}
