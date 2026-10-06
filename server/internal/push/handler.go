package push

import (
	"net/http"

	"shisha/server/internal/httpx"
)

// Handler serves GET /push/vapid-key. It needs no auth: the public key is public by design, and the
// notification screen asks for it before any login exists (tech.md §8 v3).
type Handler struct {
	publicKey string
}

func NewHandler(publicKey string) *Handler { return &Handler{publicKey: publicKey} }

type vapidKey struct {
	PublicKey string `json:"public_key"`
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/push/vapid-key", func(w http.ResponseWriter, r *http.Request) {
		httpx.JSON(w, r, http.StatusOK, vapidKey{PublicKey: h.publicKey})
	})
}
