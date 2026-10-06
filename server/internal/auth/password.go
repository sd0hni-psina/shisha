package auth

import (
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
)

var b64 = base64.RawStdEncoding

// PasswordHasher hashes owner passwords in the format of tech.md §8 v4:
// pbkdf2-sha256$<iterations>$<salt>$<key>, standard library only.
type PasswordHasher struct {
	iterations int
}

func NewPasswordHasher(iterations int) *PasswordHasher {
	return &PasswordHasher{iterations: iterations}
}

// Hash returns the encoded hash of password with a fresh random salt.
func (h *PasswordHasher) Hash(password string) (string, error) {
	salt := make([]byte, passwordSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("password salt: %w", err)
	}
	key, err := derive(password, salt, h.iterations)
	if err != nil {
		return "", err
	}
	return passwordScheme + "$" + strconv.Itoa(h.iterations) + "$" + b64.EncodeToString(salt) + "$" + b64.EncodeToString(key), nil
}

// Verify reports whether password matches encoded. An empty encoded stands for an unknown account:
// it still costs one derivation, so the answer time does not reveal which emails exist.
// Malformed hashes never match.
func (h *PasswordHasher) Verify(encoded, password string) bool {
	if encoded == "" {
		h.burn(password)
		return false
	}
	parts := strings.Split(encoded, "$")
	if len(parts) != 4 || parts[0] != passwordScheme {
		return false
	}
	iterations, err := strconv.Atoi(parts[1])
	if err != nil || iterations < 1 || iterations > maxIterationsRead {
		return false
	}
	salt, err := b64.DecodeString(parts[2])
	if err != nil || len(salt) != passwordSaltLen {
		return false
	}
	want, err := b64.DecodeString(parts[3])
	if err != nil || len(want) != passwordKeyLen {
		return false
	}
	got, err := derive(password, salt, iterations)
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(want, got) == 1
}

func (h *PasswordHasher) burn(password string) {
	if _, err := derive(password, make([]byte, passwordSaltLen), h.iterations); err != nil {
		return
	}
}

func derive(password string, salt []byte, iterations int) ([]byte, error) {
	key, err := pbkdf2.Key(sha256.New, password, salt, iterations, passwordKeyLen)
	if err != nil {
		return nil, fmt.Errorf("derive password key: %w", err)
	}
	return key, nil
}
