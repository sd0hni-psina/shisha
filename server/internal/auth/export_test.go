package auth

// SetDerive replaces the key derivation, so a test can watch how many derivations run at once.
func (h *PasswordHasher) SetDerive(f func(password string, salt []byte, iterations int) ([]byte, error)) {
	h.derive = f
}

// Derive is the real derivation, for a test that wraps it.
var Derive = derive
