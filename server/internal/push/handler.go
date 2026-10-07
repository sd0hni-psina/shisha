package push

import (
	"fmt"
	"net/http"

	"shisha/server/internal/auth"
	"shisha/server/internal/domain"
	"shisha/server/internal/httpx"
)

// Handler serves the VAPID key and the device subscriptions. The key needs no auth: it is public by
// design, and the notification screen asks for it before any login exists (tech.md §8 v3).
type Handler struct {
	publicKey string
	svc       *Service
	guard     func(http.Handler) http.Handler
}

func NewHandler(publicKey string, svc *Service, guard func(http.Handler) http.Handler) *Handler {
	return &Handler{publicKey: publicKey, svc: svc, guard: guard}
}

type vapidKey struct {
	PublicKey string `json:"public_key"`
}

type unsubscribeBody struct {
	Endpoint string `json:"endpoint"`
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/push/vapid-key", func(w http.ResponseWriter, r *http.Request) {
		httpx.JSON(w, r, http.StatusOK, vapidKey{PublicKey: h.publicKey})
	})
	mux.Handle("POST /api/v1/push/subscriptions", h.guard(http.HandlerFunc(h.subscribe)))
	mux.Handle("DELETE /api/v1/push/subscriptions", h.guard(http.HandlerFunc(h.unsubscribe)))
	mux.Handle("GET /api/v1/push/subscriptions/current", h.guard(http.HandlerFunc(h.current)))
}

func (h *Handler) current(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("push state: no claims: %w", domain.ErrUnauthorized))
		return
	}
	st, err := h.svc.State(r.Context(), claims.SessionID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.JSON(w, r, http.StatusOK, st)
}

func (h *Handler) subscribe(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("subscribe: no claims: %w", domain.ErrUnauthorized))
		return
	}
	var in domain.PushSubscriptionInput
	if err := httpx.DecodeJSON(w, r, &in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := h.svc.Subscribe(r.Context(), claims.SessionID, in); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) unsubscribe(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFrom(r.Context())
	if !ok {
		httpx.WriteError(w, r, fmt.Errorf("unsubscribe: no claims: %w", domain.ErrUnauthorized))
		return
	}
	var body unsubscribeBody
	if err := httpx.DecodeJSON(w, r, &body); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := h.svc.Unsubscribe(r.Context(), claims.SessionID, body.Endpoint); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
