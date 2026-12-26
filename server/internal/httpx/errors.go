// Package httpx holds the HTTP plumbing shared by every handler: the error format of tech.md §8,
// JSON helpers, middleware and the router.
package httpx

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"shisha/server/internal/domain"
)

// Error codes: the closed list of tech.md §8. Nothing outside this list reaches a client.
const (
	CodeValidationFailed        = "validation_failed"
	CodeUnauthorized            = "unauthorized"
	CodeForbidden               = "forbidden"
	CodeNotFound                = "not_found"
	CodeInvalidJoinCode         = "invalid_join_code"
	CodeRateLimited             = "rate_limited"
	CodeTableOccupied           = "table_occupied"
	CodeTableBusy               = "table_busy"
	CodePartitionNotServiceable = "partition_not_serviceable"
	CodeHookahFinished          = "hookah_finished"
	CodeEventNotActionable      = "event_not_actionable"
	CodePlanInvalid             = "plan_invalid"
	CodePushSubscriptionInvalid = "push_subscription_invalid"
	CodeStaffPending            = "staff_pending"
	CodeInternal                = "internal"
)

// Messages are for logs and debugging; the client shows its own text per code from src/i18n/ru.ts.
var messages = map[string]string{
	CodeValidationFailed:        "Запрос не прошёл проверку",
	CodeUnauthorized:            "Нужен вход",
	CodeForbidden:               "Недостаточно прав",
	CodeNotFound:                "Объект не найден",
	CodeInvalidJoinCode:         "Неверный код заведения",
	CodeRateLimited:             "Слишком много попыток",
	CodeTableOccupied:           "На этом столе уже есть активный кальян",
	CodeTableBusy:               "На объекте живой кальян",
	CodePartitionNotServiceable: "Перегородка не обслуживается",
	CodeHookahFinished:          "Кальян уже завершён",
	CodeEventNotActionable:      "Задачу нельзя подтвердить сейчас",
	CodePlanInvalid:             "План сервиса нарушает ограничения",
	CodePushSubscriptionInvalid: "Подписка на уведомления неполная",
	CodeStaffPending:            "Действие ждёт подтверждения администратора",
	CodeInternal:                "Внутренняя ошибка сервера",
}

// Message returns the server-side text for a code. The WS layer reuses it for error events.
func Message(code string) string {
	if m, ok := messages[code]; ok {
		return m
	}
	return messages[CodeInternal]
}

var sentinels = []struct {
	err    error
	status int
	code   string
}{
	{domain.ErrValidation, http.StatusBadRequest, CodeValidationFailed},
	{domain.ErrUnauthorized, http.StatusUnauthorized, CodeUnauthorized},
	{domain.ErrForbidden, http.StatusForbidden, CodeForbidden},
	{domain.ErrNotFound, http.StatusNotFound, CodeNotFound},
	{domain.ErrInvalidJoinCode, http.StatusNotFound, CodeInvalidJoinCode},
	{domain.ErrRateLimited, http.StatusTooManyRequests, CodeRateLimited},
	{domain.ErrTableOccupied, http.StatusConflict, CodeTableOccupied},
	{domain.ErrTableBusy, http.StatusConflict, CodeTableBusy},
	{domain.ErrPartitionNotServiceable, http.StatusConflict, CodePartitionNotServiceable},
	{domain.ErrHookahFinished, http.StatusConflict, CodeHookahFinished},
	{domain.ErrEventNotActionable, http.StatusConflict, CodeEventNotActionable},
	{domain.ErrPlanInvalid, http.StatusUnprocessableEntity, CodePlanInvalid},
	{domain.ErrPushSubscriptionInvalid, http.StatusUnprocessableEntity, CodePushSubscriptionInvalid},
	{domain.ErrStaffPending, http.StatusForbidden, CodeStaffPending},
}

// ErrorBody is the wire format: {"error": {"code", "message", "details"}}.
type ErrorBody struct {
	Error ErrorPayload `json:"error"`
}

type ErrorPayload struct {
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Details map[string]any `json:"details,omitempty"`
}

// Classify maps an error to its HTTP status and body. Unknown errors become 500 internal.
func Classify(err error) (int, ErrorBody) {
	for _, s := range sentinels {
		if errors.Is(err, s.err) {
			return s.status, ErrorBody{Error: ErrorPayload{Code: s.code, Message: Message(s.code), Details: details(err)}}
		}
	}
	return http.StatusInternalServerError, ErrorBody{Error: ErrorPayload{Code: CodeInternal, Message: Message(CodeInternal)}}
}

func details(err error) map[string]any {
	var ve *domain.ValidationError
	if errors.As(err, &ve) && len(ve.Fields) > 0 {
		return map[string]any{"fields": ve.Fields}
	}
	var re *domain.RateLimitError
	if errors.As(err, &re) {
		return map[string]any{"retry_after_sec": re.RetryAfterSec}
	}
	var pe *domain.PlanError
	if errors.As(err, &pe) {
		return map[string]any{"reason": pe.Reason, "field": pe.Field}
	}
	var oe *domain.OccupiedError
	if errors.As(err, &oe) {
		return map[string]any{"table_id": oe.TableID}
	}
	return nil
}

// WriteError writes err in the unified format. 500s are logged with the request id and the real cause,
// which never reaches the client.
func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	status, body := Classify(err)
	if status == http.StatusInternalServerError {
		loggerFrom(r.Context()).ErrorContext(r.Context(), "request failed",
			"err", err, "request_id", RequestIDFrom(r.Context()), "method", r.Method, "path", r.URL.Path)
	}
	JSON(w, r, status, body)
}

// loggerFrom falls back to the default logger for handlers exercised without the Logger middleware.
func loggerFrom(ctx context.Context) *slog.Logger {
	if l, ok := ctx.Value(loggerKey{}).(*slog.Logger); ok {
		return l
	}
	return slog.Default()
}
