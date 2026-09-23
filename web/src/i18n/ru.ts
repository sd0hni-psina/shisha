// Every user-facing string lives here (tech.md §15). Each section has one owner feature:
// edit only your section, so parallel work on different features never collides.
export const ru = {
  common: {},
  ui: {},
  pwa: {},
  profile: {},
  ws: {},
  // One message per code of the closed list in tech.md §8. The client shows these by code
  // and never shows the server's debug message.
  errors: {
    validation_failed: 'Проверьте введённые данные',
    unauthorized: 'Сессия истекла. Войдите снова',
    forbidden: 'Не хватает прав для этого действия',
    not_found: 'Не нашли такой объект',
    invalid_join_code: 'Неверный код заведения',
    rate_limited: 'Слишком много попыток. Подождите и попробуйте снова',
    table_occupied: 'На этом месте уже есть активный кальян',
    table_busy: 'На этом месте идёт кальян. Сначала завершите его',
    partition_not_serviceable: 'На перегородку нельзя поставить кальян',
    hookah_finished: 'Этот кальян уже завершён',
    event_not_actionable: 'Эту задачу сейчас нельзя подтвердить',
    plan_invalid: 'План сервиса нарушает ограничения',
    push_subscription_invalid: 'Не удалось включить уведомления на этом устройстве',
    internal: 'Что-то пошло не так. Попробуйте ещё раз',
  },
} as const;
