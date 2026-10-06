package store

import (
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"shisha/server/internal/domain"
)

// invalidTextRepresentation is what Postgres says to a malformed uuid literal.
const invalidTextRepresentation = "22P02"

// NotFound turns "no row" and a malformed id into domain.ErrNotFound, so a typo in a path
// parameter answers 404 not_found and never 500. Other errors pass through unchanged.
func NotFound(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("%w: %w", domain.ErrNotFound, err)
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == invalidTextRepresentation {
		return fmt.Errorf("%w: %w", domain.ErrNotFound, err)
	}
	return err
}

// uniqueViolation is what Postgres says when an insert or update hits a unique index.
const uniqueViolation = "23505"

// IsUniqueViolation reports whether err is a unique index violation, optionally of one named
// constraint. Repositories use it to turn a race lost to another row into a typed answer.
func IsUniqueViolation(err error, constraint string) bool {
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != uniqueViolation {
		return false
	}
	return constraint == "" || pgErr.ConstraintName == constraint
}
