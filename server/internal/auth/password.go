package auth

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"fmt"
	"strconv"
	"strings"
)

// DefaultPasswordIterations is the OWASP figure for PBKDF2-HMAC-SHA256.
const DefaultPasswordIterations = 600_000

const (
	passwordScheme  = "pbkdf2-sha256" //nolint:gosec // an algorithm name, not a credential
	passwordSaltLen = 16
	passwordKeyLen  = 32
	// A stored count above this is corrupt data, not a hash worth spending minutes on.
	maxIterationsRead = 10_000_000
	// maxConcurrentHashes bounds the cores password hashing takes (tech.md §8 v10): one derivation holds a
	// core for tens of milliseconds, and a flood of logins must leave CPU to the scheduler of every venue.
	maxConcurrentHashes = 2
)

var b64 = base64.RawStdEncoding

// PasswordHasher hashes owner passwords in the format of tech.md §8 v4:
// pbkdf2-sha256$<iterations>$<salt>$<key>, standard library only. The process keeps one hasher, so its
// slots bound every derivation of the process.
type PasswordHasher struct {
	iterations int
	slots      chan struct{}
	derive     func(password string, salt []byte, iterations int) ([]byte, error)
}

func NewPasswordHasher(iterations int) *PasswordHasher {
	return &PasswordHasher{iterations: iterations, slots: make(chan struct{}, maxConcurrentHashes), derive: derive}
}

// Hash returns the encoded hash of password with a fresh random salt.
func (h *PasswordHasher) Hash(ctx context.Context, password string) (string, error) {
	salt := make([]byte, passwordSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("password salt: %w", err)
	}
	key, err := h.deriveInSlot(ctx, password, salt, h.iterations)
	if err != nil {
		return "", err
	}
	return passwordScheme + "$" + strconv.Itoa(h.iterations) + "$" + b64.EncodeToString(salt) + "$" + b64.EncodeToString(key), nil
}

// Verify reports whether password matches encoded. An empty encoded stands for an unknown account:
// it still costs one derivation, so the answer time does not reveal which emails exist.
// Malformed hashes never match. The error is a request that gave up waiting for a slot.
func (h *PasswordHasher) Verify(ctx context.Context, encoded, password string) (bool, error) {
	if encoded == "" {
		_, err := h.deriveInSlot(ctx, password, make([]byte, passwordSaltLen), h.iterations)
		return false, err
	}
	parts := strings.Split(encoded, "$")
	if len(parts) != 4 || parts[0] != passwordScheme {
		return false, nil
	}
	iterations, err := strconv.Atoi(parts[1])
	if err != nil || iterations < 1 || iterations > maxIterationsRead {
		return false, nil
	}
	salt, err := b64.DecodeString(parts[2])
	if err != nil || len(salt) != passwordSaltLen {
		return false, nil
	}
	want, err := b64.DecodeString(parts[3])
	if err != nil || len(want) != passwordKeyLen {
		return false, nil
	}
	got, err := h.deriveInSlot(ctx, password, salt, iterations)
	if err != nil {
		return false, err
	}
	return subtle.ConstantTimeCompare(want, got) == 1, nil
}

// deriveInSlot waits for one of the maxConcurrentHashes slots while the request lives, then derives.
func (h *PasswordHasher) deriveInSlot(ctx context.Context, password string, salt []byte, iterations int) ([]byte, error) {
	select {
	case h.slots <- struct{}{}:
	case <-ctx.Done():
		return nil, fmt.Errorf("wait for a password hash slot: %w", ctx.Err())
	}
	defer func() { <-h.slots }()
	return h.derive(password, salt, iterations)
}

func derive(password string, salt []byte, iterations int) ([]byte, error) {
	key, err := pbkdf2.Key(sha256.New, password, salt, iterations, passwordKeyLen)
	if err != nil {
		return nil, fmt.Errorf("derive password key: %w", err)
	}
	return key, nil
}
