# tech.md — Кальянный таймер

**Версия ядра: v15** (2026-12-26)

Changelog:

- v1 — первая версия. Стек, схема БД, доменные правила, HTTP и WS контракты, UI-кит, стратегия тестов, дорожная карта из 6 слайсов.
- v2 — клиент переведён с Expo на PWA. Заменены: раздел 3 (стек клиента), 5 (структура), 10 (уведомления, Web Push вместо Expo Push), 12 (дизайн-система «Дым» из макета), 13 (Vitest и Playwright вместо Jest), 14 (раздача статики и VAPID), слайсы 0, 1, 2, 4, 5. Схема БД: `staff_sessions.expo_push_token` удалён, добавлена таблица `push_subscriptions`; refresh-токен переехал в httpOnly cookie; `tables.kind` (стол, барное место, перегородка); `halls.field_w`, `halls.field_h`; `staff.theme`; вид события `bowl`. Добавлены экраны «Задачи», альбомная раскладка зала и мини-карта.
- v3 — контракты слайса 0. Раздел 11: типы `Staff`, `Venue`, `Hall`, `Me`, `HallState`. Раздел 9: `seq` считается на зал, ответ одному соединению не двигает `seq`, тип `echo`. Раздел 12: токены отступов, кеглей, пилюли, подложки и размеров. Раздел 3: зависимости сборки и тестов клиента, части Workbox. Разделы 5, 7, 8, 14: подкоманды бинаря, уточнения планировщика, `/healthz`, `X-Request-Id`, публичный `/push/vapid-key`, dev-токен и тестовый пуш до слайса 1, заголовки Caddy, раскладка сида.
- v4 — контракты слайса 1. Раздел 8: правила регистрации, входа, обновления и выхода, `POST /join` с поиском мастера по имени и лимитом попыток, проверка сотрудника и сессии на каждом запросе, `PATCH /me`, подписки на пуши, ротация кода только владельцем, `unauthorized` на неверный пароль, `validation_failed` на занятый email. Раздел 11: типы ответов входа и тела подписки. Раздел 12: экраны `/login` и `/register`, поведение `/`, `/install` и `/join`, тема после входа, пропсы `Input`, иконка `share`. Разделы 3, 5, 7, 14: хэш пароля без новых зависимостей, новые файлы, правила кода входа, пароль владельца в сиде, Playwright против живого API.
- v5 — контракты слайса 2. Раздел 8: правила залов и объектов, роли, границы поля, причина `range`, батч `PUT /layout` в одной транзакции, архивация и удаление зала с `table_busy`. Раздел 9: `layout.updated` несёт полный список объектов и `hall`. Раздел 11: типы тел планировки и `LayoutUpdated`. Раздел 12: черновик редактора с сохранением по кнопке, шит залов, `ToolButton`, `IconButton.disabled`, новые пропсы `HallMap`, токены панели и инспектора, простой `/hall/:hallId`, `/` ведёт в зал. Разделы 5, 17: новые файлы, фикстура `layout.json`.
- v6 — контракты слайса 3. Раздел 11: `Hookah.warn_before_sec` и `Hookah.grace_sec` из `plan_snapshot`, типы `TransferInput` и `FinishInput`. Раздел 8: запуск с `Idempotency-Key` (201, на повтор 200, `fields.idempotency_key`), перенос в любой зал заведения, завершение с причиной, `details.table_id` у `table_occupied`, `GET /halls/{id}/state` со `staff_online` из хаба. Раздел 9: пустой `hookah.events` в `hookah.started`, перенос между залами в обе комнаты, события о неизвестном кальяне. Раздел 7: время старта, общая блокировка мутаций кальянов и планировщика, задачи зала, счётчики и подписи на карте. Раздел 12: `HallMap.badges`, `TaskCard.onClick`, `TaskRow.onClick`, главный экран в портрете и альбоме, `/hall/:hallId/tasks`, шит объекта с запуском, переносом и завершением. Разделы 5, 6, 17: новые файлы, схема без изменений, фикстура `hookah.json`, тест подтверждения переезжает в слайс 4.
- v7 — контракты слайса 4. Раздел 7: правила `claim` и `confirm`, событие `expire` берут, но не подтверждают, четвёртый шаг планировщика с повторами пушей, повторы доставки через 5, 15 и 45 секунд. Раздел 6: миграция `0002` с `push_deliveries.retries`, `retry_at` и `sent_at`. Раздел 8: ответы `claim` и `confirm`, `GET /push/subscriptions/current`. Раздел 9: клиент применяет `service.claimed` и `service.confirmed`. Раздел 10: пуш `expire` без «Выполнено», уведомление при открытом приложении, кнопки Android через service worker под Web Lock, время получения пуша на устройстве, бейдж, звук. Раздел 11: тип `PushState`. Раздел 12: «Беру» и «Выполнено» в полосе и в шите, баннер, профиль. Разделы 5, 14, 17: новые файлы, форма `VAPID_SUBJECT`, фикстуры `service_event.json` и `push.json`.
- v8 — контракты слайса 5. Раздел 7: пределы плана для `title`, `missed_after_sec`, `push_repeat_sec`, `push_max_attempts`, `version`, порядок проверок, причины и поля `plan_invalid`, правила персонала. Раздел 8: `GET` и `PUT /venues/current/service-plan`, `GET /venues/current/staff`, `PATCH /staff/{staff_id}`, `details.reason` и `details.field` у `plan_invalid`. Раздел 9: `plan.updated` во все комнаты заведения, код закрытия 4403 для заблокированного, смена зала на одном соединении. Раздел 11: типы `StaffPatch`, `PlanInvalidReason`, `PlanInvalidDetails`. Раздел 12: `AppBar.onTitleClick`, `Stepper.error`, иконка `chevron`, экраны `/settings/plan` и `/settings/staff`, переключатель залов, баннер «Нет связи», стартовые экраны iOS. Разделы 3, 5, 6, 17: новые файлы, схема без изменений, фикстуры `plan_invalid_cases.json` и `settings.json`.
- v9 — план релиза v2 по аудиту `docs/audit-v1.md`. Раздел 19: релизы и ветки (`release/v1` заморожен от тега `v1.0.0`, `main` ведёт релиз v2, staging на втором инстансе Oracle Always Free), решения владельца от 2026-10-08, исправление v1.0.1, эксплуатация релиза v1 до перехода, слайсы 6-11 с целью, составом и критериями приёмки, процедура перехода на v2.0. Контракты не меняются: каждый слайс дописывает свои контракты своей версией ядра после раунда CONTRACT GAP.
- v10 — исправление v1.0.1, перебор кода заведения и паролей владельца (T2 и T3 из `docs/audit-v1.md` в `main`). Раздел 7: лимит неудачных `POST /join` на адрес клиента, общий потолок с предупреждением в лог, счётчики в памяти процесса. Раздел 8: адрес клиента из `X-Forwarded-For` только от доверенного прокси, лимиты `POST /auth/login` по адресу и по email, `POST /auth/register` по адресу, не больше двух хэшей пароля одновременно. Разделы 3, 5, 14: новых зависимостей нет, новые файлы, переменные `TRUSTED_PROXY` и `ADDR_LIMITS`. Номер v9 занят планом релиза v2 в `main`, номер версии общий для обеих веток.
- v11 — слайс 6: защита, эксплуатация и staging. Раздел 6: миграция `0003` с индексом `push_deliveries(subscription_id, sent_at)` (T24). Раздел 7: шаги планировщика идут от живых кальянов, не от всех исторических `due` (T24); суточная уборка `join_attempts`, `push_deliveries` и мёртвых сессий (T30). Раздел 8: `GET /healthz` отдаёт 503 с разбивкой по проверкам, когда тик планировщика или push-воркера старше 10 секунд (T28). Раздел 9: `subscribe` не заводит комнату хаба для непроверенного зала и чистит опустевшие (T4), лимит 30 входящих сообщений за 10 секунд на соединение закрывает нарушителя кодом 1008 (T4), `echo` недоступен при `APP_ENV=prod` (T32). Раздел 14: `CLEANUP_TICK`, заголовки безопасности и `caddy reload` в деплое (T5), команда `seed` отказывает в prod целиком (T1), откат деплоя через `shisha-api:prev` и `rollback.yml`, дамп перед миграцией (T21), автодеплой `main` на staging через `deploy-staging.yml`, лимиты памяти, ротация логов и закреплённые версии образов в `docker-compose.yml` (T29), бэкап, восстановление и подъём чистой машины через `ops/*.sh` (T27, T31 без переезда в РК). Контракты клиента не меняются: слайс только серверный и инфраструктурный.
- v12 — слайс 7: надёжность смены на телефоне. Раздел 6: миграция `0004` с `prev_refresh_hash` у `staff_sessions` (T14). Раздел 7: офсет часов двигается только вперёд от одностороннего `ts` (T22), дедлайн шага тика 5 секунд с `warn` дольше 500 мс (T13), короткая аренда доставок через `retry_at` и пул отправки вместо отправки по одной в транзакции (T12). Раздел 8: окно прощения ротации refresh 60 секунд одним условным `UPDATE` (T14). Раздел 9: пинг ждёт pong 10 секунд и сокет живёт не дольше 45 секунд без единого сообщения (T10), первый ping сразу после открытия (T22), конверт с распознанными `v`, `type` и `seq`, но непонятным значением внутри, даёт «Обновите приложение», а не разрыв связи (T17), возврат из фона ждёт свежий токен и после 20 секунд в фоне честно показывает загрузку, `subscribe` не чаще раза в 5 секунд (T16), сокет и стор зала живут на уровне приложения, пока есть сессия, маршрут зала больше не останавливает их при уходе (T26). Раздел 10: баннер, звук и бейдж смонтированы в корне приложения и работают на любом экране с сессией (T9), `notificationclick` ведёт открытое окно через `postMessage` и роутер, `WindowClient.navigate` остаётся запасным путём (T15), подписка на пуш пересохраняется при каждом возврате из фона не чаще раза в 10 минут, обработчик `pushsubscriptionchange`, чип «Пуши выключены» в баре зала (T11), баннер держится до тапа и копит «ещё N», вибрация на Android, режим «Станция» с Wake Lock, в `localStorage`, не на сервере (P6). Раздел 12: `TaskCard.claimedByMe`, `TaskCard.onConfirm`, `TaskCard.confirmDisabled` (P5), невидимая цель касания объекта не меньше `--target` с выбором по ближайшему центру, стартовый масштаб остаётся ×1 (P7), блок «Диагностика» на `/settings/profile` только для owner, кнопка эхо скрыта в production-сборке (T32), обновление применяется молча при возврате из фона без открытого шита и запроса в полёте, иначе бейдж в баре вместо модального окна (T20). Раздел 14: `PUSH_WORKERS`, `DB_POOL_SIZE`, `DB_STATEMENT_TIMEOUT`, `DB_LOCK_TIMEOUT`, `DB_IDLE_TX_TIMEOUT` (T12, T13), `paths-ignore` для `*.md` и `docs/` в `deploy-staging.yml` (T20).
- v13 — слайс 8: смены и ответственность. Раздел 6: миграция `0005` — таблица `shifts` (P2), `service_events.escalated_at` (P3), `hookahs.started_offset_sec` (P8), `staff.confirmed_at` и `staff.merged_into` (P10), существующие строки получают `confirmed_at = created_at`. Раздел 7: пуши по первому срабатыванию и по повторам идут только мастерам на смене либо тому, кто взял задачу, `owner` и `admin` их больше не получают (P2, P4); новый порог плана `escalate_after_sec`, отсчитываемый от момента, когда задача покраснела: без «Беру» — пуш администратору на смене, с «Беру» без подтверждения — снятие взятия (P3, P4); запуск кальяна со сдвигом `started_offset_sec` от 0 до 10 минут двигает только `started_at`, `expires_at` и `due_at`, план и его пороги не трогает (P8); новый сотрудник из `/join` ждёт подтверждения администратора, до него видит зал, но не мутирует его (P10); объединение сотрудников переносит ссылки `started_by`, `finished_by`, `claimed_by`, `confirmed_by`, `moved_by` и `shifts.staff_id`/`ended_by` на оставшуюся запись (P10); блокировка и новое действие «завершить сессии» отзывают сессии сотрудника (T6). Раздел 8: `POST /shifts/start`, `POST /shifts/end`, `POST /staff/{staff_id}/shift/end` (P2), `POST /staff/{staff_id}/confirm`, `POST /staff/{staff_id}/merge` (P10), `GET /staff/{staff_id}/sessions`, `POST /staff/{staff_id}/sessions/revoke` (T6), `PATCH /staff/{staff_id}` принимает `display_name` (P10), `POST /objects/{object_id}/hookah` читает тело с `started_offset_sec` (P8), код `staff_pending` (P10), `Venue.join_code` в `GET /me` пустой у мастера (T6). Раздел 9: `service.unclaimed` (P3, P4). Раздел 11: типы `Shift`, `StaffSession`, `MergeInput`, `StartHookahInput`, поля `Staff.confirmed`, `Staff.merged_into`, `Staff.merged_into_name`, `Hookah.started_offset_sec`, `Plan.escalate_after_sec`, причина `escalate_after_range`. Раздел 12: бейдж смены и бейдж «Пропущено N» в баре зала через существующий `Badge.onClick`, группа «Пропущено» из `TaskRow` в списке задач, `SegmentedControl` «Сейчас»/«2 мин назад»/«5 мин назад» в шите свободного объекта, `/settings/staff` — карточка «Ожидают подтверждения», переименование, объединение и список устройств сотрудника. Новых компонентов нет.
- v14 — слайс 8, исправления до мёржа. Раздел 6: миграция `0006` дописывает `escalate_after_sec` в сохранённые планы заведений, без него запуск кальяна отвергал план. Раздел 7: срок снятия взятия считается от покраснения или от самого «Беру», что позже; объединение в уже объединённую запись отдаёт `forbidden`, вход по коду пропускает объединённые записи; `on_shift` и `shift_started_at` приходят в каждом ответе с `Staff`. Раздел 9: событие `staff.updated`, клиент перечитывает `GET /me` по нему и после каждого снапшота. Раздел 12: бейдж смены и «Закрыть смену» в карточке персонала, объединённая запись не ждёт подтверждения.
- v15 — удобство главного экрана по решению владельца. Раздел 12, «Экраны v15»: бар зала освобождён под название зала, баннеры начала смены, ожидания подтверждения и «Пуши выключены» с кнопкой, «Беру» в списках задач, вопрос перед сменой роли. Контракт сервера, схема, компоненты и токены не меняются.

Правила работы с этим файлом:

- Файл — единственный источник истины по контрактам: схема БД, формат эндпоинтов, payload WS-событий, общие типы, дизайн-токены, перечень UI-компонентов, структура папок, конвенции.
- Правки только append-only. Любое изменение контракта (поле, тип, эндпоинт, событие, таблица, токен) бампает версию ядра и добавляет строку в changelog.
- Сессия, которой не хватает контракта, выдаёт блок `CONTRACT GAP` и не пишет код с выдуманным типом. Протокол описан в `CLAUDE.md`.

---

## 1. Проект

Мобильное веб-приложение (PWA) для кальянных мастеров в заведениях с большой посадкой. Заменяет память мастера общим синхронизированным таймером на каждый кальян.

Проблема: при 20+ занятых столах мастер забывает проверить кальян, стряхнуть или заменить угли. Когда на смене несколько мастеров, один поставил кальян, а второй не знает, когда этому столу нужен следующий сервис.

Пользователи:

- **Мастер** — работает в зале, ставит кальяны, получает уведомления, подтверждает действия. Держит телефон одной рукой, смотрит в экран по 3 секунды, в полутьме.
- **Администратор** — рисует планировку зала, правит интервалы сервиса, управляет персоналом.
- **Владелец** — то же плюс создание заведения и залов, ротация кода входа.

Цель v1: мастер за несколько секунд с главного экрана понимает, какие кальяны работают, сколько они работают, какой стол требует внимания, какое действие нужно и кто уже взял задачу.

Почему PWA, а не сборка в магазинах: App Store отклоняет приложения, связанные с кальянами, по гайдлайну 1.4.3, а членство в Apple Developer Program стоит 99 USD в год и не гарантирует прохождение ревью. Google Play дешевле (25 USD однократно), но персональный аккаунт требует закрытого теста с 12 тестировщиками в течение 14 дней подряд. PWA снимает оба барьера: мастера ставят приложение на главный экран по ссылке, обновления выходят мгновенно, платить за распространение не нужно. Ограничения iOS, которые это накладывает, перечислены в разделе 10 и обязательны к учёту.

Границы v1. Не делаем: оплаты, склад табака, интеграции с POS, чаты, аналитику и отчёты по смене, веб-панель администратора (планировка редактируется в том же приложении), офлайн-запуск кальяна без сети (мутации требуют сети, чтение работает из кэша).

---

## 2. Сценарии

**Установка.** Мастер открывает ссылку в Safari или Chrome, приложение показывает экран установки с инструкцией «Поделиться → На экран „Домой“». Пуши включаются только у установленного приложения, поэтому установка — часть входа, а не опция.

**Вход мастера.** Ввёл 4-значный код заведения и своё имя, выбрал зал. Видит схему зала со столами.

**Запуск кальяна.** Поставил кальян на стол 15, тапнул по столу 15 в приложении, подтвердил. Стол стал зелёным, на нём пошёл счётчик времени жизни.

**Сервис по интервалам.** На 5 минуте приходит уведомление «Стол 15. Проверьте кальян и узнайте у гостя, всё ли хорошо». Стол жёлтый, задача поднялась в полосу «Требуют внимания». Мастер тапнул «Беру» — второй мастер видит, что задачу взяли. Подошёл, проверил, нажал «Выполнено». Стол снова зелёный, таймер кальяна продолжает идти с той же отметки. То же на 15, 30 минуте и дальше по плану заведения.

**Синхронизация.** Мастер 1 запустил кальян на столе 15. У мастера 2 этот кальян появился сразу. Через 15 минут оба получили уведомление. Мастер 1 подтвердил — у мастера 2 задача отмечена выполненной без его действий.

**Перенос.** Гость пересел со стола 15 на стол 22 на 20 минуте. Мастер: стол 15 → Перенести → стол 22. Кальян продолжает с 20 минуты, все будущие интервалы сохраняют свои абсолютные дедлайны.

**Исчерпание ресурса.** На 1:20 стол становится красным для всех мастеров. Кальян не завершается сам, красный держится, пока мастер не завершит его или не заменит.

**Завершение.** Гость ушёл, мастер нажал «Завершить кальян». Таймер остановлен, будущие задачи отменены, стол свободен.

---

## 3. Стек

Сервер:

- Go 1.22+, `net/http` + `http.ServeMux` из стандартной библиотеки (роутинг с методами и путевыми параметрами), без веб-фреймворка.
- PostgreSQL 16, драйвер `github.com/jackc/pgx/v5` + `pgxpool`. SQL руками в репозиториях, без ORM.
- Миграции: `github.com/pressly/goose/v3`, только вперёд, применяются в деплой-шаге.
- WebSocket: `github.com/coder/websocket`.
- JWT: `github.com/golang-jwt/jwt/v5`.
- Web Push: `github.com/SherClockHolmes/webpush-go` (шифрование payload и VAPID).
- Валидация: руками в слое сервиса, отдельной библиотеки нет.
- Логи: `log/slog`, JSON-хендлер, уровень из конфига.
- Тесты: `testing` (table-driven), `github.com/stretchr/testify/require`. Интеграционные идут против эфемерного Postgres по `TEST_DATABASE_URL`.
- Property-based: `pgregory.net/rapid` на чистой доменной логике.

Клиент (PWA):

- React 19 + TypeScript в strict, сборка Vite.
- Маршрутизация: `react-router` в режиме hash-free history, приложение однопользовательское и без SSR.
- Состояние: `zustand` (один стор на зал) + свой WS-клиент.
- Service worker: `vite-plugin-pwa` (Workbox). Стратегии: precache оболочки и шрифтов, network-first для `/api`, обработчик `push` и `notificationclick`.
- Уведомления: Push API + Notifications API с VAPID. Бейдж на иконке — Badging API (`navigator.setAppBadge`), с проверкой наличия.
- Схема зала: инлайновый SVG, жесты — `@use-gesture/react`, без сторонней канвы.
- Шрифты: Onest и IBM Plex Mono, подключаются локально из `public/fonts` и прекешируются service worker. Google Fonts по сети не используем: в зале интернет может быть медленным, а шрифт нужен сразу.
- Хранение: access-токен в памяти, refresh — httpOnly cookie, настройки интерфейса — `localStorage`.
- Тесты: `vitest` для чистой логики и стора, `@testing-library/react` для компонентов, `playwright` для сценариев в реальном браузере, включая установку service worker и доставку пуша.

Инфраструктура:

- Docker + docker-compose для локальной разработки (postgres, api).
- Caddy: TLS, раздача статики PWA, прокси `/api` и `/ws` на Go-сервер. Один домен на всё, поэтому CORS не нужен, а cookie работает как same-origin.
- GitHub Actions: гейт на PR, деплой на мёрдж в main.
- Тестовый VPS: docker-compose, автодеплой из main.

Запрет: новая зависимость добавляется только после записи в этот файл с бампом версии ядра.

Дополнения v3, версии зафиксированы точно в `package.json` и `go.mod`:

- `react-dom` 19 — рендер React в DOM.
- `react-router` фиксируется на ветке 7, `typescript` на 6.0: `typescript-eslint` 8 поддерживает TypeScript ниже 6.1.
- `@vitejs/plugin-react` — JSX и быстрый перезапуск модулей в Vite.
- Части Workbox: `workbox-precaching` (precache оболочки), `workbox-routing` (навигация на `index.html`), `workbox-build` и `workbox-window` (обязательные peer-зависимости `vite-plugin-pwa`).
- `jsdom` и `@testing-library/dom` — DOM-окружение для Vitest и peer-зависимость `@testing-library/react`.
- `@playwright/test` — раннер Playwright. Он же рендерит PNG-иконки скриптом `web/scripts/icons.mjs`.
- Типы: `@types/react`, `@types/react-dom`, `@types/node`.
- Конфигурация ESLint: `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, `globals`.
- Go: новых прямых модулей нет. `jackc/puddle/v2` и `go.yaml.in/yaml/v3` приходят транзитивно от `pgx` и `goose`.

Дополнения v4: новых зависимостей нет. Хэш пароля считает `crypto/pbkdf2` из стандартной библиотеки Go, формат в разделе 8.

Дополнения v5: новых зависимостей нет.

Дополнения v6: новых зависимостей нет.

Дополнения v7: новых зависимостей нет. Сериализация обновления токена идёт через Web Locks API браузера, время получения пуша хранит Cache Storage, звук играет `HTMLAudioElement`.

Дополнения v8: новых зависимостей нет. Состояние сети браузера берётся из `navigator.onLine` и событий `online` и `offline`. Стартовые экраны iOS рендерит тот же `scripts/icons.mjs` через Chromium из `@playwright/test`.

Дополнения v10: новых зависимостей нет. Имя доверенного прокси резолвит `net.Resolver` из стандартной библиотеки Go.

---

## 4. Архитектура

Монорепо, два приложения и общие контракты:

```
/server     Go API, WS-хаб, планировщик, отправка Web Push
/web        PWA
/contracts  golden-фикстуры контрактов, общие для Go- и TS-тестов
```

Сервер — слоистый, зависимости направлены внутрь:

```
handler (HTTP/WS)  →  service (сценарии, транзакции)  →  repository (SQL)
                              ↓
                        domain (чистые правила, без БД и HTTP)
```

- **handler** парсит запрос, зовёт сервис, сериализует ответ и ошибку. Не знает про SQL и про бизнес-правила.
- **service** держит сценарий целиком: валидация входа, транзакция, вызовы репозиториев, вычисление доменных решений, публикация событий в хаб и постановка пушей.
- **repository** — только SQL и маппинг в структуры. Никаких бизнес-правил, никаких ветвлений по ролям.
- **domain** — чистые функции и типы: материализация плана сервиса, вычисление статуса стола, инварианты переходов состояний. Без импортов `pgx`, `net/http`, без `time.Now()` (время приходит аргументом).

Три фоновых компонента:

- **realtime.Hub** — реестр подключений, комнаты по `hall_id`, монотонный `seq` на заведение, рассылка событий. Интерфейс `Broadcaster` — шов: в v1 хаб в процессе, горизонтальное масштабирование потребует Postgres LISTEN/NOTIFY за тем же интерфейсом.
- **scheduler** — тикер 1 секунда: переводит созревшие `service_events` из `pending` в `due`, помечает просроченные как `missed`, переводит кальян в `expired`, публикует события в хаб и ставит пуши.
- **push.Sender** — интерфейс с двумя реализациями: `webpush` (VAPID, реальная отправка) и `fake` (пишет в `push_deliveries` и в лог). Разработка идёт против `fake` с первого дня.

Клиент — вертикальные фичи вокруг общего ядра:

```
src/api       REST-клиент, типы запросов и ответов
src/ws        WS-клиент, реконнект, разбор конверта, синхронизация времени
src/push      подписка, разрешения, определение standalone-режима
src/store     zustand-стор зала, редьюсер WS-событий
src/domain    чистая логика: статус стола, форматирование таймера, план сервиса
src/ui        примитивы и токены
src/features  одна папка на фичу
sw.ts         обработчики push и notificationclick
```

---

## 5. Структура папок

```
/server
  cmd/api/main.go                 сборка зависимостей, graceful shutdown
  internal/config/config.go       чтение env, дефолты, валидация
  internal/httpx/                 router.go, middleware.go, errors.go, respond.go
  internal/auth/                  jwt.go, password.go, cookie.go, context.go, guard.go
  internal/domain/                plan.go, status.go, state.go, errors.go
  internal/account/               service.go, repository.go, handler.go
  internal/venue/                 service.go, repository.go, handler.go
  internal/layout/                service.go, repository.go, handler.go
  internal/staff/                 service.go, repository.go, handler.go
  internal/hookah/                service.go, repository.go, handler.go
  internal/realtime/              hub.go, client.go, envelope.go, handler.go
  internal/scheduler/             scheduler.go
  internal/push/                  sender.go, webpush.go, fake.go, worker.go, repository.go
  internal/store/                 pool.go, tx.go
  migrations/                     0001_init.sql, ...
  seed/seed.go                    общие фикстуры для разработки и тестов
  testdata/                       golden JSON для контрактных тестов
/web
  index.html
  public/manifest.webmanifest, public/icons/*, public/fonts/*
  src/main.tsx, src/routes.tsx, src/sw.ts
  src/api/                        client.ts, endpoints.ts, types.ts, errors.ts
  src/ws/                         client.ts, envelope.ts, reconnect.ts, clock.ts
  src/push/                       subscribe.ts, permission.ts, standalone.ts
  src/store/                      hall.ts, reducer.ts, selectors.ts
  src/domain/                     status.ts, plan.ts, countdown.ts
  src/ui/                         tokens.css, tokens.ts, Button.tsx, ...
  src/features/install/           экран установки на главный экран
  src/features/hall/              карта зала, полоса задач, мини-карта
  src/features/hookah/            шит стола, действия
  src/features/tasks/             список задач зала
  src/features/layout-editor/
  src/features/settings/
  tests/e2e/                      playwright
/contracts
  fixtures/plan_cases.json        вход плана и ожидаемые события
  fixtures/status_cases.json      состояние кальяна и ожидаемый цвет стола
  fixtures/ws_events.json         примеры конвертов каждого типа
docker-compose.yml
Caddyfile
Makefile
.env.example
tech.md
CLAUDE.md
```

Файлы в `/contracts/fixtures` читают и Go-тесты, и Vitest-тесты. Один набор кейсов держит серверную и клиентскую реализацию доменных правил в согласии.

Дополнения v3:

```
/server
  cmd/api/                        один бинарь, подкоманды: serve (по умолчанию), migrate, seed, devtoken, pushtest
  migrations/embed.go             встраивание SQL-файлов для goose
  internal/domain/types.go        общие типы раздела 11
  internal/push/handler.go        GET /push/vapid-key
  internal/store/storetest/       временная БД на тест поверх TEST_DATABASE_URL
  Dockerfile, .golangci.yml
/web
  src/store/me.ts                 стор ответа GET /me
  src/push/registration.ts        регистрация service worker, проверка обновления, бейдж
  src/features/update/            экран «доступна новая версия»
  src/features/kitchen-sink/      роут /kitchen-sink
/contracts
  fixtures/me.json                пример ответа GET /me для контрактных тестов
.github/workflows/                pr.yml (гейт на PR), deploy.yml (деплой из main)
```

Дополнения v4:

```
/server
  internal/domain/join.go         лимит попыток входа по коду
  internal/account/               регистрация, вход, обновление и выход: service.go, repository.go, handler.go
  internal/staff/                 плюс вход мастера по коду, PATCH /me, проверка сессии для guard
  internal/venue/                 плюс service.go и handler.go: создание заведения, ротация кода
  internal/push/service.go        подписка и отписка устройства
  internal/apitest/               API-тесты: сид, настоящие сессии и токены, управляемые часы
/web
  src/api/token.ts                срок действия access-токена из клейма exp
  src/store/session.ts            сессия: автологин по cookie, вход, выход, обновление токена
  src/store/prefs.ts              device_id и выбранный зал в localStorage
  src/push/install.ts             определение браузера и beforeinstallprompt
  src/push/sync.ts                подписка на пуши после входа
  src/features/install/           экран /install
  src/features/join/              экран /join
  src/features/account/           экраны /login и /register
  src/features/gate/              точка входа / и обёртки, которые требуют установки и сессии
  tests/e2e/login.spec.ts         полный вход против живого API
/contracts
  fixtures/auth.json              ответы register, login, refresh и join
```

Дополнения v5:

```
/server
  internal/domain/layout.go       правила зала и объекта: имя, размер поля, номер, границы
  internal/layout/                плюс service.go и handler.go: залы, объекты, батч, layout.updated
/web
  src/domain/layout.ts            черновик редактора, пересечения, следующий номер, шаг поворота
  src/ui/ToolButton.tsx           кнопка инструмента редактора
  src/features/hall/              экран /hall/:hallId, в слайсе 2 только карта
  src/features/layout-editor/     экран /settings/layout, шит залов, отправка черновика
  tests/e2e/layout.spec.ts        владелец правит планировку, мастер во втором контексте видит её
/contracts
  fixtures/layout.json            ответы POST /halls, POST /halls/{id}/objects, PUT /halls/{id}/layout
```

Дополнения v6:

```
/server
  internal/domain/hookah.go       запуск, перенос, завершение: решения, ключ идемпотентности, тела запросов
  internal/hookah/                плюс handler.go: запуск, перенос, завершение, GET /halls/{id}/state
/web
  src/domain/tasks.ts             задачи зала, группа «Дальше», счётчики Stat, подписи объектов на карте
  src/features/hall/              плюс маршрут зала со связью, полоса задач, таб-бар, альбомная раскладка
  src/features/hookah/            шит объекта: запуск, кольцо, таймлайн, перенос, завершение
  src/features/tasks/             экран /hall/:hallId/tasks
  tests/e2e/hookah.spec.ts        два мастера: запуск, перенос, завершение, сдвиг часов, поворот
/contracts
  fixtures/hookah.json            ответы POST /objects/{id}/hookah, transfer и finish
```

Дополнения v7:

```
/server
  migrations/0002_push_retries.sql  повторы доставки и время отправки в push_deliveries
  internal/domain/state.go        плюс DecideClaim, DecideConfirm по правилам v7
  internal/domain/push.go         исход отправки: отправлено, повтор через 5, 15, 45 секунд, сдача, подписка истекла
  internal/hookah/                плюс claim и confirm: репозиторий, сервис, хендлер
  internal/push/                  плюс GET /push/subscriptions/current, повторы доставки в воркере
  internal/scheduler/             плюс четвёртый шаг: повторы пушей по push_repeat_sec
/web
  public/sounds/task.wav          звук задачи, генерирует scripts/sound.mjs
  src/push/lock.ts                Web Locks: одно обновление токена на страницу и service worker
  src/push/action.ts              кнопки «Беру» и «Выполнено» в уведомлении на Android
  src/push/notifications.ts       открытые уведомления, сообщения service worker странице
  src/push/receipt.ts             время последнего полученного пуша на устройстве
  src/push/sound.ts               звук задачи после первого жеста
  src/domain/tasks.ts             плюс взявший мастер и события, которые можно подтвердить
  src/features/hall/alerts.ts     баннер, звук, бейдж и уборка уведомлений зала
  src/features/hookah/            плюс «Беру» и «Выполнено»
  tests/e2e/notify.spec.ts        два мастера: «Беру», «Выполнено», кнопка уведомления, баннер
/contracts
  fixtures/service_event.json     ответы claim и confirm
  fixtures/push.json              payload пуша и ответ GET /push/subscriptions/current
```

Дополнения v8:

```
/server
  internal/domain/plan.go         плюс пределы v8, причины и поля plan_invalid
  internal/domain/staff.go        DecideStaffPatch: кто кому меняет роль и блокировку
  internal/venue/                 плюс GET и PUT /venues/current/service-plan, рассылка plan.updated
  internal/staff/                 плюс GET /venues/current/staff и PATCH /staff/{staff_id}
  internal/realtime/              плюс отключение заблокированного сотрудника с кодом 4403
/web
  public/splash/                  стартовые экраны iOS, генерирует scripts/icons.mjs
  src/ws/online.ts                состояние сети браузера
  src/domain/plan.ts              плюс validatePlan по общей фикстуре
  src/features/offline/           баннер «Нет связи» и правило, когда связи нет
  src/features/hall/HallPicker.tsx  шит переключения залов
  src/features/plan/              экран /settings/plan: черновик, проверка, предпросмотр
  src/features/staff/             экран /settings/staff: роли, блокировка, код заведения
  tests/e2e/settings.spec.ts      план, блокировка, смена зала, офлайн
/contracts
  fixtures/plan_invalid_cases.json  планы и ожидаемые reason и field
  fixtures/settings.json          ответы плана, списка персонала и PATCH /staff
```

Дополнения v10:

```
/server
  internal/domain/limit.go        скользящие окна лимитов, окна адреса, входа и регистрации, ключ адреса
  internal/ratelimit/             limiter.go: попытки по ключу в памяти; ceiling.go: потолок с предупреждением
  internal/httpx/clientip.go      адрес клиента и доверенный прокси
  internal/auth/password.go       плюс очередь: не больше двух хэшей одновременно
```

Дополнения v11:

```
/server
  migrations/0003_push_delivery_index.sql  индекс push_deliveries(subscription_id, sent_at)
  internal/cleanup/               repository.go, service.go: суточная уборка служебных таблиц
/ops
  backup-db.sh                    часовой дамп, age, rclone, хранение 48ч/30д
  restore-db.sh                   восстановление последней копии на чистую базу
  bootstrap.sh                    подъём чистой машины: docker, релиз, restore-db.sh, migrate, up
  shisha-backup.service, .timer   systemd-юнит часового бэкапа, устанавливает bootstrap.sh
.github/workflows/
  deploy-staging.yml              автодеплой main на staging
  rollback.yml                    возврат на shisha-api:prev и прежнюю статику
```

Дополнения v12:

```
/server
  migrations/0004_refresh_grace.sql  prev_refresh_hash у staff_sessions (T14)
  internal/account/                  плюс окно прощения ротации refresh в repository.go и service.go
  internal/push/worker.go            плюс короткая аренда через retry_at и пул отправки горутинами
  internal/store/pool.go             плюс statement_timeout, lock_timeout, idle_in_transaction_session_timeout, DB_POOL_SIZE
  internal/scheduler/                плюс дедлайн и warn шага тика, пробуждение push-воркера после тика
/web
  src/push/vibration.ts           обёртка navigator.vibrate с проверкой наличия
  src/push/wakelock.ts            обёртка Wake Lock API с проверкой наличия
  src/push/notifications.ts       плюс сообщение service worker'а странице {type: 'navigate', url}
  src/features/shell/             AppShell: корневой layout-роут, баннер пушей, звук и бейдж обновления на любом экране
  src/store/prefs.ts              плюс режим «Станция» в localStorage
  tests/e2e/reliability.spec.ts   мёртвый сокет без pong, баннер вне маршрута зала, тап по уведомлению без перезагрузки
```

---

## 6. Схема БД

Postgres 16. Все `id` — `uuid` (`gen_random_uuid()` из `pgcrypto`). Все временные поля — `timestamptz`, хранятся в UTC.

```sql
create extension if not exists pgcrypto;
create extension if not exists citext;

-- Аккаунты владельцев и администраторов
create table accounts (
  id            uuid primary key default gen_random_uuid(),
  email         citext not null unique,
  password_hash text   not null,
  display_name  text   not null,
  created_at    timestamptz not null default now()
);

-- Заведение. service_plan — активный план сервиса, см. раздел 7
create table venues (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references accounts(id) on delete restrict,
  name         text not null,
  join_code    char(4) not null,
  timezone     text not null default 'Asia/Atyrau',
  service_plan jsonb not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index venues_join_code_key on venues (join_code);

-- Зал. field_w и field_h — размер поля планировки в условных единицах
create table halls (
  id         uuid primary key default gen_random_uuid(),
  venue_id   uuid not null references venues(id) on delete cascade,
  name       text not null,
  field_w    int  not null default 160 check (field_w between 40 and 400),
  field_h    int  not null default 100 check (field_h between 40 and 400),
  sort_order int  not null default 0,
  created_at timestamptz not null default now(),
  unique (venue_id, name)
);

-- Объекты планировки: столы, барные места, перегородки
create table tables (
  id          uuid primary key default gen_random_uuid(),
  hall_id     uuid not null references halls(id) on delete cascade,
  kind        text not null check (kind in ('table','bar_seat','partition')),
  label       text not null,
  shape       text not null check (shape in ('rect','circle')),
  x           int  not null,
  y           int  not null,
  w           int  not null check (w between 1 and 60),
  h           int  not null check (h between 1 and 60),
  rotation    int  not null default 0 check (rotation between 0 and 359),
  seats       int  not null default 4 check (seats between 0 and 30),
  archived_at timestamptz,
  created_at  timestamptz not null default now()
);
create unique index tables_hall_label_key on tables (hall_id, label)
  where archived_at is null and kind <> 'partition';
create index tables_hall_idx on tables (hall_id) where archived_at is null;
```

`kind` разделяет три сущности на одной карте:

- `table` — обычный стол, держит кальян.
- `bar_seat` — барное место (Б1, Б2, Б3). Ведёт себя как стол: свой кальян, свой статус, свой таймер.
- `partition` — перегородка или стена. Кальян на ней не запускается, в задачи и в перенос не попадает, номер не требуется. Сервис отдаёт `partition_not_serviceable` на попытку запуска.

```sql
-- Персонал заведения. Мастер создаётся при входе по коду
create table staff (
  id           uuid primary key default gen_random_uuid(),
  venue_id     uuid not null references venues(id) on delete cascade,
  account_id   uuid references accounts(id) on delete set null,
  display_name text not null,
  role         text not null check (role in ('owner','admin','master')),
  theme        text not null default 'dark' check (theme in ('dark','light')),
  blocked_at   timestamptz,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz
);
create index staff_venue_idx on staff (venue_id) where blocked_at is null;

-- Сессия устройства
create table staff_sessions (
  id                 uuid primary key default gen_random_uuid(),
  staff_id           uuid not null references staff(id) on delete cascade,
  device_id          text not null,
  user_agent         text,
  refresh_token_hash text not null,
  revoked_at         timestamptz,
  created_at         timestamptz not null default now(),
  last_seen_at       timestamptz not null default now(),
  unique (staff_id, device_id)
);

-- Подписка Web Push. Одна сессия может иметь одну активную подписку
create table push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references staff_sessions(id) on delete cascade,
  endpoint    text not null,
  p256dh      text not null,
  auth        text not null,
  standalone  bool not null default true,
  created_at  timestamptz not null default now(),
  expired_at  timestamptz,
  unique (endpoint)
);
create index push_subscriptions_session_idx on push_subscriptions (session_id)
  where expired_at is null;

-- Попытки входа по коду, для rate limit
create table join_attempts (
  id         bigserial primary key,
  device_id  text not null,
  code       char(4) not null,
  success    bool not null,
  created_at timestamptz not null default now()
);
create index join_attempts_device_idx on join_attempts (device_id, created_at desc);

-- Кальян. plan_snapshot фиксирует план на момент старта
create table hookahs (
  id              uuid primary key default gen_random_uuid(),
  venue_id        uuid not null references venues(id) on delete cascade,
  hall_id         uuid not null references halls(id) on delete cascade,
  table_id        uuid not null references tables(id) on delete restrict,
  state           text not null check (state in ('active','expired','finished')),
  started_at      timestamptz not null,
  expires_at      timestamptz not null,
  finished_at     timestamptz,
  finish_reason   text check (finish_reason in ('guest_left','replaced','mistake','shift_end')),
  plan_snapshot   jsonb not null,
  started_by      uuid not null references staff(id) on delete restrict,
  finished_by     uuid references staff(id) on delete set null,
  idempotency_key text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index hookahs_active_table_key on hookahs (table_id)
  where state in ('active','expired');
create unique index hookahs_idempotency_key on hookahs (venue_id, idempotency_key)
  where idempotency_key is not null;
create index hookahs_hall_live_idx on hookahs (hall_id) where state in ('active','expired');

-- Задачи сервиса. Материализуются целиком при старте кальяна
create table service_events (
  id              uuid primary key default gen_random_uuid(),
  hookah_id       uuid not null references hookahs(id) on delete cascade,
  seq             int  not null,
  kind            text not null check (kind in ('check','shake','replace','bowl','expire','custom')),
  title           text not null,
  due_at          timestamptz not null,
  state           text not null check (state in ('pending','due','confirmed','missed','cancelled')),
  fired_at        timestamptz,
  claimed_by      uuid references staff(id) on delete set null,
  claimed_at      timestamptz,
  confirmed_by    uuid references staff(id) on delete set null,
  confirmed_at    timestamptz,
  confirmed_early bool not null default false,
  push_attempts   int  not null default 0,
  last_push_at    timestamptz,
  unique (hookah_id, seq)
);
create index service_events_pending_idx on service_events (due_at) where state = 'pending';
create index service_events_due_idx on service_events (state, due_at) where state = 'due';
create index service_events_hookah_idx on service_events (hookah_id, seq);

create table hookah_transfers (
  id            uuid primary key default gen_random_uuid(),
  hookah_id     uuid not null references hookahs(id) on delete cascade,
  from_table_id uuid not null references tables(id) on delete restrict,
  to_table_id   uuid not null references tables(id) on delete restrict,
  moved_by      uuid not null references staff(id) on delete restrict,
  moved_at      timestamptz not null default now()
);

-- Дедупликация и аудит отправки пушей
create table push_deliveries (
  id               uuid primary key default gen_random_uuid(),
  service_event_id uuid not null references service_events(id) on delete cascade,
  subscription_id  uuid not null references push_subscriptions(id) on delete cascade,
  attempt          int  not null,
  status           text not null check (status in ('queued','sent','failed','expired')),
  http_status      int,
  error            text,
  created_at       timestamptz not null default now(),
  unique (service_event_id, subscription_id, attempt)
);
create index push_deliveries_queued_idx on push_deliveries (created_at) where status = 'queued';
```

Владение схемой: миграции пишет только ведущая сессия скелета, применённый файл не редактируется. Новое изменение — новый файл.

Уточнение v6: схема не меняется, слайсу 3 миграции не нужны. `hookahs.idempotency_key` хранит ключ в каноническом виде UUID: строчные буквы и дефисы.

Миграция v7, `0002_push_retries.sql`:

```sql
alter table push_deliveries
  add column retries  int not null default 0 check (retries between 0 and 3),
  add column retry_at timestamptz,
  add column sent_at  timestamptz;
```

- `retries`: сколько раз доставку уже повторяли после 429, 5xx или отсутствия ответа.
- `retry_at`: момент, раньше которого воркер доставку снова не берёт. При `null` берёт сразу.
- `sent_at`: когда push-сервис принял доставку, ответил 2xx. Профиль показывает по нему последний отправленный пуш.
- `service_events.push_attempts` считает раунды рассылки события, `last_push_at` хранит время последнего раунда. Оба поля есть с `0001`, слайс 4 начинает их писать.

Уточнение v8: схема не меняется, слайсу 5 миграции не нужны. Сохранение плана пишет `venues.service_plan` и `venues.updated_at`, правка персонала пишет `staff.role` и `staff.blocked_at`.

Миграция v11, `0003_push_delivery_index.sql`:

```sql
create index push_deliveries_subscription_idx on push_deliveries (subscription_id, sent_at);
```

`GET /push/subscriptions/current` берёт `max(sent_at)` по подписке (раздел 8 v7): без индекса запрос сканирует все доставки со `status = 'sent'`, и со временем, когда их накопятся сотни тысяч, ответ профиля замедлится.

Миграция v12, `0004_refresh_grace.sql`:

```sql
alter table staff_sessions
  add column prev_refresh_hash text;
```

- `prev_refresh_hash`: хэш, который последняя ротация заменила. `null`, пока сессия не прошла ни одной ротации после миграции, после `register`, `login` или `join`.
- Отдельная колонка под момент ротации не нужна: `staff_sessions.last_seen_at` уже хранит его с v4 («last_seen_at хранит момент последней ротации», раздел 8 v4). Окно прощения раздела 8 v12 считает от него же.

Миграция v13, `0005_shifts_and_accountability.sql`:

```sql
-- Смены персонала (раздел 7 v13, P2)
create table shifts (
  id         uuid primary key default gen_random_uuid(),
  venue_id   uuid not null references venues(id) on delete cascade,
  staff_id   uuid not null references staff(id) on delete restrict,
  started_at timestamptz not null,
  ended_at   timestamptz,
  ended_by   uuid references staff(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index shifts_open_staff_key on shifts (staff_id) where ended_at is null;
create index shifts_venue_idx on shifts (venue_id, started_at desc);

alter table service_events add column escalated_at timestamptz;

alter table hookahs add column started_offset_sec int not null default 0
  check (started_offset_sec between 0 and 600);

alter table staff
  add column confirmed_at timestamptz,
  add column merged_into  uuid references staff(id) on delete set null;
update staff set confirmed_at = created_at;
```

- `shifts_open_staff_key` держит не больше одной открытой смены на сотрудника: второй `POST /shifts/start` того же сотрудника не вставляет вторую строку (раздел 7 v13).
- `service_events.escalated_at`: момент, когда пятый шаг тика один раз поставил пуш эскалации администратору; `null`, пока это не случилось.
- `hookahs.started_offset_sec`: сколько секунд `started_at` сдвинут в прошлое кнопкой «2 мин назад» или «5 мин назад» (раздел 7 v13, P8). 0 у кальяна, запущенного «Сейчас», и у каждого кальяна, запущенного до этой миграции.
- `staff.confirmed_at`: `null` у нового мастера, которого вход по коду не нашёл среди существующих (раздел 8 v4) и который ждёт подтверждения администратора. `update` этой миграции ставит его всем существующим строкам, чтобы правило не задело персонал, заведённый до слайса 8.
- `staff.merged_into`: id записи, в которую объединили эту (раздел 7 v13, P10). `null`, пока сотрудника не объединили.

Миграция v14, `0006_backfill_escalate_after.sql`, меняет только данные:

- `venues.service_plan` без `escalate_after_sec` получает 180, а если в `missed_after_sec - grace_sec` столько не помещается, наибольшее допустимое значение, но не меньше 30. Когда не помещается и 30, `missed_after_sec` поднимается до `grace_sec + 31`: иначе план не пройдёт проверку раздела 7 v13 и заведение не запустит ни одного кальяна.
- `hookahs.plan_snapshot` не меняется: кальян живёт по снапшоту. У кальяна, запущенного до слайса 8, порога нет, поэтому шаги 5 и 6 тика его пропускают.

---

## 7. Доменные правила и инварианты

### План сервиса

`venues.service_plan` и `hookahs.plan_snapshot` держат один JSON:

```json
{
  "version": 1,
  "steps": [
    { "kind": "check",   "title": "Проверьте кальян и узнайте у гостя, всё ли хорошо", "offset_sec": 300 },
    { "kind": "shake",   "title": "Стряхните угли",  "offset_sec": 900,  "repeat_every_sec": 900 },
    { "kind": "replace", "title": "Замените угли",   "offset_sec": 1800, "repeat_every_sec": 1800 },
    { "kind": "bowl",    "title": "Замените чашу",   "offset_sec": 3600 },
    { "kind": "expire",  "title": "Кальян отработал ресурс", "offset_sec": 4800 }
  ],
  "warn_before_sec": 60,
  "grace_sec": 120,
  "missed_after_sec": 600,
  "push_repeat_sec": 120,
  "push_max_attempts": 3
}
```

Ограничения плана, проверяет сервис при сохранении:

- Ровно один шаг с `kind = "expire"`, у него нет `repeat_every_sec`, его `offset_sec` строго больше всех остальных.
- `offset_sec` от 60 до 86400, `repeat_every_sec` от 120 до 86400 либо отсутствует.
- Шагов от 1 до 12. `title` до 120 символов.
- `grace_sec` от 30 до 900, `warn_before_sec` от 0 до 300, `missed_after_sec` больше `grace_sec`.

### Материализация плана

Чистая функция `domain.MaterializePlan(plan Plan, startedAt time.Time) []Event`. Правила:

1. Каждый шаг даёт события на `startedAt + offset_sec`, дальше через `repeat_every_sec`, пока `due_at` строго меньше момента `expire`.
2. Событие `expire` — последнее, всегда ровно одно.
3. Если два события попадают в одну секунду, остаётся одно, с приоритетом `expire > bowl > replace > shake > check > custom`.
4. События сортируются по `due_at`, затем по приоритету. `seq` присваивается с 1 по порядку.
5. Функция детерминирована: тот же вход даёт тот же выход, включая `seq`.

Кейсы и ожидаемые выходы лежат в `/contracts/fixtures/plan_cases.json`. Go-тест и Vitest-тест читают один файл.

### Статус стола

Чистая функция, одинаковая на сервере (`domain.TableStatus`) и на клиенте (`src/domain/status.ts`). Вход: кальян, его события, `now`, поля плана. Выход: `free | green | yellow | red`.

Порядок проверок, первый сработавший выигрывает:

1. Кальяна нет или `state = finished` → `free`.
2. Существует событие в `due` с `now >= due_at + grace_sec` → `red`.
3. `hookah.state = expired` → `red`.
4. Существует событие в `due` → `yellow`.
5. Существует событие в `pending` с `due_at - now <= warn_before_sec` → `yellow`.
6. Иначе → `green`.

`claimed_by` цвет не меняет, добавляет бейдж с именем мастера. Кейсы — `/contracts/fixtures/status_cases.json`.

Сервер кладёт вычисленный `status` в снапшот и в события. Клиент пересчитывает статус локально между сообщениями (дедлайн проходит без входящего события) и при следующем сообщении берёт серверный. Расхождение двух реализаций ловит общая фикстура.

Цвет не единственный носитель смысла. Статус дублируется формой значка на карте и словом в списке: `green` — круг, «Идёт»; `yellow` — ромб, «Скоро»; `red` — треугольник, «Просрочен»; `free` — без значка, «Свободен».

### Переходы состояний

Кальян:

```
active ──expire fired──> expired ──finish──> finished
   └────────finish──────────────────────────> finished
```

Событие:

```
pending ──due_at достигнут──> due ──confirm──> confirmed
   │                           └──missed_after_sec──> missed
   ├──confirm раньше срока──> confirmed (confirmed_early = true)
   └──кальян завершён──> cancelled
```

Инварианты, которые держит сервис в одной транзакции:

- **Один живой кальян на объект.** Обеспечивает partial unique index, сервис ловит нарушение и отдаёт `table_occupied`. Правило одинаково для `table` и `bar_seat`.
- **Перегородка не обслуживается.** Запуск кальяна на объекте `kind = 'partition'` отдаёт `partition_not_serviceable`. Перегородки не попадают в список задач, в перенос и в статистику зала.
- **Подтверждение не сдвигает таймер.** `due_at` будущих событий и `expires_at` кальяна неизменны после старта. Подтверждение пишет только `confirmed_at` и `confirmed_by`.
- **Перенос сохраняет время.** Меняется `table_id` и `hall_id`, запись в `hookah_transfers`. `started_at`, `expires_at`, все `due_at` остаются. Перенос между столом и барным местом разрешён, на перегородку запрещён.
- **Завершение отменяет будущее.** Все события в `pending` уходят в `cancelled`, события в `due` остаются как есть для истории, очередь пушей по ним останавливается.
- **Раннее подтверждение разрешено** только для ближайшего события каждого `kind` в состоянии `pending`. Флаг `confirmed_early = true`.
- **Смена плана заведения не влияет на живые кальяны.** Новый план применяется к кальянам, запущенным после сохранения. Живые продолжают по своему `plan_snapshot`.
- **Объект с живым кальяном нельзя архивировать.** Отдаёт `table_busy`.
- **Гонка подтверждения.** Два мастера жмут подтверждение одновременно: обновление идёт с условием `state = 'due' and confirmed_at is null`, проигравший получает 200 и текущее состояние события, не 409.

### Планировщик

Тикер 1 секунда, каждый тик три запроса, каждый идемпотентен по состоянию:

```sql
-- 1. Созревшие события
update service_events set state = 'due', fired_at = now()
where id in (
  select e.id from service_events e
  join hookahs h on h.id = e.hookah_id
  where e.state = 'pending' and e.due_at <= now() and h.state != 'finished'
  order by e.due_at
  for update skip locked
  limit 200
)
returning *;

-- 2. Просроченные
update service_events set state = 'missed'
where state = 'due' and due_at + (:missed_after_sec * interval '1 second') <= now()
returning *;

-- 3. Исчерпавшие ресурс кальяны
update hookahs set state = 'expired', updated_at = now()
where state = 'active' and expires_at <= now()
returning *;
```

Переход состояния служит защитой от повторной обработки: второй прогон того же тика не найдёт строк. Тест идемпотентности обязателен для каждого из трёх запросов.

Уточнение v12 (T13): каждый шаг тика идёт под дедлайном 5 секунд (контекст с таймаутом). Шаг дольше 500 мс пишет в лог предупреждение `warn` с именем шага и длительностью: признак того, что индекс или план запроса просел и пора смотреть `EXPLAIN`, раньше, чем дедлайны начнут реально плыть. Пул соединений и таймауты самого Postgres-соединения — раздел 14 v12.

После каждого запроса сервис публикует WS-события и вставляет строки `push_deliveries` со `status = 'queued'`. Отправку делает отдельный воркер (тикер 5 секунд) через `push.Sender`.

Уточнения v3:

- Время тика приходит в запросы параметром вместо `now()`. Семантика та же, а тест управляет временем.
- Запрос 2 берёт `missed_after_sec` из `plan_snapshot` своего кальяна, а не общим параметром: кальян живёт по снапшоту. События завершённого кальяна запрос 2 не трогает, они остаются в `due` для истории.
- Строки `push_deliveries` ставятся на каждую подписку с `expired_at is null`, чья сессия не отозвана, а сотрудник заведения не заблокирован. Вставка идёт с `on conflict do nothing` по `(service_event_id, subscription_id, attempt)`.
- В слайсе 0 воркер делает одну попытку: 2xx → `sent`, 404 и 410 → `expired` плюс `expired_at` у подписки, остальное → `failed`. Доставку по событию, которое уже не в `due`, воркер не отправляет и помечает `failed` с `error = 'event_not_due'`. Повторы и задержки 5, 15, 45 секунд приходят в слайсе 4.

### Время

Сервер — единственный источник времени. `now` в домен передаётся аргументом, `time.Now()` живёт только в слое сервиса и планировщика.

Клиент при подключении получает `server_time`, считает `offset = server_time - Date.now()` и дальше использует только `serverNow()`. Счётчики и цвета считаются от `serverNow()`. Прямой `Date.now()` в отсчётах запрещён.

Уточнение v12 (T22): оценка `offset` из `pong` (двусторонняя, по середине round trip) и оценка из одностороннего `ts` любого другого конверта не равны по доверию. Односторонняя оценка принимается, только если она двигает `offset` вперёд (делает `serverNow()` больше, чем сейчас): так сообщение, которое в сети задержалось дольше обычного, не тянет смещение назад и не красит два телефона в разные цвета на одном дедлайне. Двусторонняя оценка `pong` принимается всегда, в любую сторону: round trip меньше подвержен асимметрии сети, чем догадка по одному сообщению.

### Код входа

4 цифры, уникальны среди всех заведений. Риск подбора закрывается тремя мерами: rate limit 5 попыток в минуту и 20 в час на `device_id` (таблица `join_attempts`), вход создаёт запись `staff` с именем и требует подтверждения администратором для доступа к настройкам, владелец может сменить код одной кнопкой.

Уточнения v4:

- Код — 4 случайные цифры из `crypto/rand` с ведущими нулями. Совпадение с кодом другого заведения даёт новую попытку, до 20 попыток, дальше `internal`.
- Ротацию делает только `owner`, как сказано в разделе 1 и выше. Пометка «роли owner, admin» над группой «Настройки» раздела 8 к `rotate-code` не относится. Новый код отличается от текущего, старый перестаёт работать сразу, выданные сессии остаются.
- Попытка — каждый `POST /join` с кодом из 4 цифр, верным или неверным. Код другого формата отдаёт `validation_failed` и попыткой не считается: такой запрос не угадает код. Запрос, отклонённый лимитом, в `join_attempts` не пишется.
- Окна лимита скользящие: 5 попыток за последние 60 секунд и 20 за последние 3600 секунд. `retry_after_sec` — целые секунды с округлением вверх до момента, когда место освободится в обоих окнах. Решение принимает чистая функция `domain.JoinRetryAfter(attempts, now)`. Параллельные запросы одного устройства сериализуются advisory-блокировкой по `device_id`, иначе гонка пропустит шестую попытку.

Уточнения v10:

- Лимит на `device_id` перебор не держит: идентификатор устройства придумывает клиент. Поэтому действует второй лимит, на адрес клиента: 10 неудачных попыток за последние 60 секунд и 30 за последние 3600 секунд. Адрес клиента определяет раздел 8 v10.
- Неудачная попытка: `POST /join`, который отдал `invalid_join_code`. Верный код в счёт адреса не идёт, даже если дальше запрос получил `forbidden` или `validation_failed` на имя. Код другого формата и запрос, отклонённый любым лимитом, тоже не идут.
- IPv4 считается по адресу целиком, IPv6 по префиксу /64: один хост держит целую сеть /64 и меняет в ней адрес без ограничений. IPv4 в записи IPv6 (`::ffff:a.b.c.d`) считается как IPv4.
- Порядок проверок `POST /join`: тело, лимит адреса, лимит устройства, заведение по коду, сотрудник. `retry_after_sec` даёт тот лимит, который отказал, по правилу v4: целые секунды с округлением вверх до момента, когда место освободится во всех его окнах.
- Проверка лимита адреса сразу записывает попытку как неудачную, а верный код её снимает. Так параллельные запросы одного адреса не проскакивают лимит пачкой.
- Общий потолок: 60 неудачных попыток `POST /join` за последние 60 секунд на весь сервер. Достижение потолка пишет в лог запись уровня `warn` с сообщением `join failures over ceiling`, не чаще раза в 60 секунд. Запросы потолок не отклоняет: иначе перебор с многих адресов закрыл бы вход мастерам всех заведений.
- Счётчики адресов и потолка живут в памяти процесса api, а не в БД: исправление релиза v1 не добавляет миграций. Рестарт api их обнуляет. Каждый лимит помнит не больше 100 000 адресов, при переполнении он сначала забывает адреса без попыток в окнах, затем произвольные.
- Окна решает чистая функция `domain.RetryAfter(windows, attempts, now)`. `domain.JoinRetryAfter` зовёт её с окнами устройства.
- `ADDR_LIMITS=off` выключает лимиты по адресу (раздел 14 v10). Лимит устройства и потолок работают всегда.

### Система координат планировки

Поле зала — прямоугольник `field_w × field_h` условных единиц (по умолчанию 160×100), начало в левом верхнем углу, шаг привязки 1 единица. Объект задаётся `x, y` (левый верхний угол), `w, h`, `rotation`. Поворот в редакторе привязан к шагу 15 градусов. Клиент масштабирует поле под экран, сохраняя пропорцию, и разрешает pan и zoom. Пересечение объектов сервер не запрещает, редактор подсвечивает его предупреждением с номерами объектов.

### Кальяны, v6

- Запуск берёт план заведения на момент запроса. `plan_snapshot` копирует его, `started_at` равен времени сервера, усечённому до микросекунд (точность `timestamptz`), `expires_at = started_at + offset_sec` шага `expire`. Все события плана вставляются в той же транзакции в состоянии `pending`. Сохранённый план, который не проходит проверку раздела 7, даёт `internal`: мастер его не исправит.
- `Hookah.warn_before_sec` и `Hookah.grace_sec` повторяют поля `plan_snapshot`. Сервер и клиент считают статус кальяна по ним, а не по плану заведения.
- Порядок событий. Мутации кальянов и каждый из трёх шагов планировщика выполняются по одному в процессе: общая блокировка держится от начала транзакции до публикации. Порядок событий в комнате совпадает с порядком коммитов, и событие о завершении не обгонит запуск того же кальяна. Горизонтальное масштабирование заменит блокировку вместе с хабом (раздел 4).

### Задачи зала, v6

Чистые функции `src/domain/tasks.ts`. Время приходит из `serverNow()`, пороги из кальяна.

- Задачи дают живые кальяны на столах и барных местах. Активный кальян даёт задачу на каждое событие в `due` и на каждое событие в `pending`, до дедлайна которого осталось не больше `warn_before_sec`. Кальян в `expired` даёт одну задачу с названием шага `expire` и дедлайном `expires_at`, остальные его события задач не дают: кальян нужно завершить или заменить.
- Тон задачи `red` у события в `due` при `now >= due_at + grace_sec` и у истёкшего кальяна, иначе `yellow`. Время до дедлайна показывается остатком «мм:сс», после дедлайна «+мм:сс».
- Порядок по срочности: по дедлайну, при равенстве по номеру объекта. Это список полосы «Требуют внимания», счётчик таб-бара равен его длине.
- Группа «Дальше» на `/hall/:hallId/tasks` и в альбоме: по одной строке на активный кальян без задач в списке, его ближайшее событие в `pending`, по `due_at`.
- `Stat`: «Занято» показывает живые кальяны и число столов и барных мест зала как «N/M», «Скоро» считает объекты в `yellow`, «Просрочено» объекты в `red`. Перегородки не считаются.
- Подпись объекта на карте (`HallMap.badges`) в целых минутах с округлением вниз. Красный объект показывает «+Nм» от самого раннего дедлайна среди событий в `due` и `expires_at` истёкшего кальяна, прочий живой кальян «Nм» от старта. У свободного объекта подписи нет.

### Взятие и подтверждение задач, v7

Решения принимают чистые функции `domain.DecideClaim` и `domain.DecideConfirm`. Обе первым делом отказывают событию завершённого кальяна с `hookah_finished`.

«Беру», `claim`:

- Событие в `pending` или `due` без `claimed_by` получает `claimed_by` и `claimed_at`. Цвет, состояние и дедлайны не меняются.
- Событие уже взято, кем угодно, в том числе тем же мастером, или уже `confirmed`: ответ 200 с текущим событием, без записи и без WS-события. Первый взявший остаётся, второй видит его имя.
- `missed` и `cancelled` отдают `event_not_actionable`.
- Взять можно и событие `expire` истёкшего кальяна: мастер сообщает остальным, что заменит или завершит его.

«Выполнено», `confirm`:

- Уже `confirmed`: ответ 200 с текущим событием, без записи и без WS-события. Проигравший в гонке двух подтверждений и повтор запроса с потерянным ответом получают одно и то же.
- Событие вида `expire` не подтверждается, `event_not_actionable`: истёкший кальян закрывают завершением или заменой, подтверждение оставило бы его красным.
- `due` подтверждается с `confirmed_early = false`.
- `pending` подтверждается раньше срока с `confirmed_early = true`, только если это ближайшее событие своего вида в `pending`: самый ранний `due_at`, при равенстве меньший `seq`.
- Остальное, то есть `missed`, `cancelled` и не ближайший `pending`, отдаёт `event_not_actionable`.
- Подтверждение пишет `state`, `confirmed_by`, `confirmed_at` и `confirmed_early`. `claimed_by` остаётся как был, взятие для подтверждения не нужно. Подтверждение останавливает повторы пушей по событию для всех мастеров, подтвердившего тоже.

Гонки и порядок:

- Запись идёт с условием в `WHERE`: `claim` с `claimed_by is null and state in ('pending', 'due')`, подтверждение в срок с `state = 'due' and confirmed_at is null`, раннее с `state = 'pending'`. Ноль строк значит, что соседний запрос успел раньше: сервис перечитывает событие, `confirmed` отдаёт 200 с ним, прочее `event_not_actionable`.
- Кальян читается `for share`. Перенос и завершение берут его `for update`, поэтому подтверждение не перемешается с ними.
- `claim` и `confirm` тоже мутации кальяна: они держат общую блокировку v6 от транзакции до публикации, как запуск, перенос, завершение и шаги планировщика.

### Повторы пушей, v7

Шаг 1 планировщика при переводе события в `due` пишет `push_attempts = 1` и `last_push_at` равным времени тика и ставит доставки с `attempt = 1`.

Четвёртый шаг тика ставит следующий раунд:

```sql
-- 4. Повторы неподтверждённых задач
update service_events e set push_attempts = e.push_attempts + 1, last_push_at = :now
from hookahs h
where h.id = e.hookah_id
  and e.state = 'due'
  and (h.state = 'active' or (h.state = 'expired' and e.kind = 'expire'))
  and e.push_attempts < (h.plan_snapshot->>'push_max_attempts')::int
  and e.last_push_at + make_interval(secs => (h.plan_snapshot->>'push_repeat_sec')::int) <= :now
returning e.id, e.hookah_id, e.push_attempts;
```

- Каждая возвращённая строка ставит доставки с `attempt = push_attempts` по правилу v3: на каждую живую подписку персонала заведения. WS-события шаг не публикует.
- Шаг идемпотентен по `last_push_at`: второй прогон того же тика строк не найдёт.
- Пороги берутся из `plan_snapshot` кальяна. Истёкший кальян повторяет только своё `expire`: остальные его события задач уже не дают.
- Подтверждение, переход в `missed` и завершение кальяна останавливают повторы: событие выходит из `due` или кальян из живых.

### Доставка пушей, v7

Решение по ответу push-сервиса принимает `domain.DecideDelivery`, воркер его записывает. Заменяет правило слайса 0 из уточнений v3.

- Воркер берёт доставки `queued`, у которых `retry_at` пуст или наступил.
- 2xx → `sent`, `sent_at` равен времени отправки.
- 404 и 410 → `expired`, подписка получает `expired_at` и больше не используется. Остальным подпискам отправка идёт дальше.
- 429, 5xx и отсутствие ответа (таймаут 10 секунд, обрыв соединения) при `retries < 3` → доставка остаётся `queued`, `retries` растёт на 1, `retry_at` сдвигается на 5, 15 и 45 секунд после ответа. Четвёртая такая неудача → `failed`. `http_status` и `error` хранят последний ответ.
- Прочие 4xx → `failed` без повторов: такой запрос нужно чинить, а не повторять.
- Событие не в `due` или кальян завершён к моменту отправки → `failed` с `error = 'event_not_due'`, как в v3. Так же уходит повтор доставки, если задачу успели подтвердить.

Уточнение v12 (T12), заменяет «воркер шлёт доставки по одной внутри открытой транзакции»: воркер забирает партию доставок `queued`, у которых `retry_at` пуст или наступил, короткой транзакцией — `for update skip locked`, аренда через `retry_at = now() + lease`, коммит сразу после аренды, без удержания строк на время сетевого вызова. Отправка идёт вне транзакции пулом из `PUSH_WORKERS` горутин (раздел 14 v12, по умолчанию 12): медленный или молчащий `endpoint` задерживает только свою горутину, остальные доставки партии уходят по готовности. Воркер повторяет забор, пока очередь не опустеет, и планировщик будит его сразу после своего тика целиком, когда оба шага, ставящие доставки (первый и четвёртый), уже закоммичены, а не ждёт до следующего `PUSH_TICK`.

### План сервиса, v8

Ограничения плана дополняются пределами для полей, у которых их не было:

- `title` после обрезки пробелов от 1 до 120 символов. Сервер хранит и отдаёт обрезанный `title`.
- `missed_after_sec` больше `grace_sec` и не больше 3600.
- `push_repeat_sec` от 60 до 900: при нуле повтор уходил бы на каждом тике планировщика.
- `push_max_attempts` от 1 до 10.
- `version` равен 1. Другое значение отдаёт `validation_failed` с `details.fields.version = "format"`, оно проверяется до правил ниже: это версия формата, а не нарушение плана.

Решение принимает чистая функция `domain.ValidatePlan`. Она отдаёт первую нарушенную причину и поле, которое её несёт. Порядок проверок фиксирован, поэтому один план всегда даёт одну пару:

| порядок | `reason` | `field` | когда |
|---|---|---|---|
| 1 | `steps_count` | `steps` | шагов меньше 1 или больше 12 |
| 2 | `step_kind_invalid` | `steps[i].kind` | вид шага вне `EventKind` |
| 2 | `step_title_length` | `steps[i].title` | `title` пустой после обрезки или длиннее 120 символов |
| 2 | `step_offset_range` | `steps[i].offset_sec` | `offset_sec` вне 60–86400 |
| 2 | `step_repeat_range` | `steps[i].repeat_every_sec` | `repeat_every_sec` вне 120–86400 |
| 3 | `expire_missing` | `steps` | шага `expire` нет |
| 4 | `expire_duplicate` | `steps[i].kind` | второй шаг `expire`, `i` указывает на него |
| 5 | `expire_repeat` | `steps[i].repeat_every_sec` | у шага `expire` есть `repeat_every_sec` |
| 6 | `expire_not_last` | `steps[i].offset_sec` | первый по списку шаг, чей `offset_sec` не меньше `offset_sec` шага `expire` |
| 7 | `grace_range` | `grace_sec` | `grace_sec` вне 30–900 |
| 8 | `warn_before_range` | `warn_before_sec` | `warn_before_sec` вне 0–300 |
| 9 | `missed_after_range` | `missed_after_sec` | `missed_after_sec` не больше `grace_sec` или больше 3600 |
| 10 | `push_repeat_range` | `push_repeat_sec` | `push_repeat_sec` вне 60–900 |
| 11 | `push_attempts_range` | `push_max_attempts` | `push_max_attempts` вне 1–10 |

- Шаги проверяются по списку, у каждого шага поля идут в порядке строк 2: вид, `title`, `offset_sec`, `repeat_every_sec`. `i` означает индекс шага в списке с нуля.
- `repeat_every_sec: null` в теле равен отсутствию поля.
- Клиент проверяет черновик той же функцией `validatePlan` из `src/domain/plan.ts`. Кейсы и ожидаемые пары лежат в `/contracts/fixtures/plan_invalid_cases.json`, Go-тест и Vitest-тест читают один файл.
- Сохранение плана не трогает живые кальяны: они живут по `plan_snapshot`. Запуск берёт план в своей транзакции, поэтому запуск рядом с сохранением получает старый или новый план целиком.

### Персонал, v8

Решение по `PATCH /staff/{staff_id}` принимает чистая функция `domain.DecideStaffPatch(actor, target, patch)`.

- Экран персонала открывают `owner` и `admin`. Мастер получает `forbidden` на чтение и на правку.
- Роль `owner` не выдаётся и не снимается: `role` принимает только `master` и `admin`, запись владельца никто не правит.
- Свою запись не правит никто: ни роль, ни блокировку.
- `owner` меняет роль между `master` и `admin` и ставит или снимает блокировку любому сотруднику, кроме себя.
- `admin` ставит и снимает блокировку только мастерам. Поле `role` в запросе администратора и запрос на администратора отдают `forbidden`.
- Тело без полей или с `null` в обоих полях ничего не меняет и отдаёт сотрудника, правила выше к нему не применяются.
- Блокировка ставит `blocked_at` один раз: повтор сохраняет первое время. Снятие пишет `null`. Сессии и подписки остаются: guard отказывает заблокированному на каждом запросе, планировщик не ставит ему пушей (раздел 7, v3), вход по коду отдаёт `forbidden` (раздел 8, v4).
- Вход по коду не выдаёт роль выше мастера (раздел 8, v4), поэтому администратор, потерявший сессию, не войдёт по коду под своим именем. Владелец понижает его до мастера, тот входит по коду, владелец повышает снова.

### Планировщик, v11

Завершение оставляет события `due` навсегда, для истории (раздел 7 выше). Шаги 2 и 4 тика при большом числе завершённых кальянов не сканируют все исторические строки `due`: оба идут от живых кальянов (`hookahs.state in ('active', 'expired')`), затем по ним ищут события через индекс `service_events_hookah_idx`. Переход состояния остаётся условием идемпотентности, как в разделе выше, запрос только переписан ради плана выполнения.

### Суточная уборка, v11

Четвёртый фоновый компонент, `internal/cleanup`, со своим тикером `CLEANUP_TICK` (раздел 14), по умолчанию 24 часа. Первый прогон идёт сразу при старте процесса, не ждёт первого интервала: иначе свежий деплой час за часом копит мусор до первого тика. Каждый прогон — три отдельных `DELETE`, каждый идемпотентен сам по себе через условие в `WHERE`, повторный прогон того же интервала не находит лишних строк:

- `join_attempts` старше 24 часов от момента прогона: таблица нужна только скользящим окнам лимита раздела 7 v10, а они не смотрят дальше часа.
- `push_deliveries` старше 30 дней от `created_at`: дедупликация и аудит доставки не нужны дольше месяца, профиль читает только `max(sent_at)` живых подписок.
- `staff_sessions`, у которых `revoked_at` не `null`, либо `last_seen_at` старше `REFRESH_TTL`: такая сессия не продлится эндпоинтом `/auth/refresh` (раздел 8, v4) и не держит пуш.

Уборка не трогает `hookahs`, `service_events` и `hookah_transfers`: на этой истории стоит будущий отчёт владельца (раздел 18). Уборка работает без транзакции между тремя `DELETE`: порядок между ними не важен, а частичный прогон перед рестартом безопасно повторяется на следующем тике.

### Смены и ответственность, v13

Смена, P2. Таблица `shifts` хранит, кто и когда работал: `shifts_open_staff_key` держит не больше одной открытой смены на сотрудника. Смену открывают и закрывают `master` и `admin`; `owner` в ней не участвует.

- `Staff` получает `on_shift: bool` и `shift_started_at: timestamptz | null`: холодный старт приложения иначе не знает, открыта ли смена, пока мастер не нажмёт кнопку сам. Поле живёт на `GET /me` рядом с `confirmed` и `blocked`, которые туда уже носит та же запись; отдельного эндпоинта на чтение смены нет.
- `POST /shifts/start` открывает смену сотруднику из токена. Открытая смена уже есть → ответ 200 с ней же, без новой строки: конфликт по частичному индексу делает старт идемпотентным.
- `POST /shifts/end` закрывает открытую смену сотрудника из токена, `ended_by` остаётся `null`. Открытой смены нет → ответ 200 с последней закрытой сменой сотрудника, а если сотрудник ни разу не открывал смену — `not_found`: оба исхода идемпотентны при повторе с потерянным ответом.
- `POST /staff/{staff_id}/shift/end`, роли `owner` и `admin`: закрывает забытую смену другого сотрудника, `ended_by` хранит, кто закрыл. Открытой смены нет → те же правила идемпотентности, что у `/shifts/end`.
- Закрытие смены, своей или чужой, в той же транзакции снимает `claimed_by` и `claimed_at` у каждого события этого сотрудника в `pending` или `due`: смена закончилась, взятые задачи возвращаются всем на смене. Каждое снятое событие публикует `service.unclaimed` (раздел 9).

Маршрутизация пушей, заменяет для шагов 1 и 4 планировщика правило раздела 7 v3 «push_deliveries ставятся на каждую подписку с expired_at is null, чья сессия не отозвана, а сотрудник заведения не заблокирован» (P2, P4):

- Событие без `claimed_by`: доставки ставятся на подписки сотрудников с `role = 'master'` и открытой сменой. Касается и первого раунда при переходе в `due` (шаг 1), и каждого повторного раунда (шаг 4).
- Событие с `claimed_by`: доставки ставятся только на подписки этого сотрудника, независимо от роли и смены — взятие само по себе сигнал ответственности.
- `owner` и `admin` эти пуши больше не получают, даже на смене: шум раздела 2.1 аудита `docs/audit-v1.md` касался в первую очередь их. Администратор получает отдельный пуш эскалации ниже.

Эскалация и снятие просроченного взятия, новое поле `escalate_after_sec` в `Plan` (P3, P4). Отсчитывается не от `due_at`, а от момента, когда задача покраснела (`due_at + grace_sec`), и ограничен так, чтобы сработать раньше, чем планировщик переведёт событие в `missed`:

- `escalate_after_range`: `escalate_after_sec` вне 30–3600 либо `grace_sec + escalate_after_sec >= missed_after_sec`. Добавляется в таблицу раздела 7 v8 порядком 12, после `push_attempts_range`.
- Пятый шаг тика: событие в `due` без `claimed_by`, у которого `escalated_at` ещё `null`, и `now >= due_at + grace_sec + escalate_after_sec`, получает `escalated_at = now`. Условие `escalated_at is null` делает шаг идемпотентным, как остальные. Каждое такое событие ставит пуш эскалации на подписки сотрудников `role = 'admin'` с открытой сменой, тем же payload, что обычная задача (раздел 10): отдельный текст администратору не нужен, чтобы понять, что стол просрочен.
- Шестой шаг тика: событие в `due` с `claimed_by`, не подтверждённое, у которого `now >= due_at + grace_sec + escalate_after_sec`, теряет `claimed_by` и `claimed_at`. Условие `claimed_by is not null` делает шаг идемпотентным: повторный тик не находит уже снятое взятие. Публикует `service.unclaimed`.
- Оба шага читают только живые кальяны (`hookahs.state in ('active', 'expired')`), как шаги 2 и 4 раздела 7 v11.

Запуск задним числом, новое поле тела `started_offset_sec` (P8). `POST /objects/{object_id}/hookah` читает тело `{started_offset_sec?: int}`, по умолчанию 0, диапазон 0–600 секунд, вне диапазона — `validation_failed` с `details.fields.started_offset_sec = "range"`. `domain.ScheduleHookah` вычитает смещение из времени сервера перед усечением до микросекунд: `started_at = now - started_offset_sec`, `expires_at` и все `due_at` считаются от сдвинутого `started_at`, как и раньше. Событие, чей `due_at` после сдвига попадает в прошлое, материализуется как обычно и дожидается следующего тика планировщика, который сразу видит его созревшим. Хранится в `hookahs.started_offset_sec`: план и его пороги сдвиг не трогает, а будущий отчёт (раздел 18) отличит запуск с опозданием по значению поля, а не по разнице во времени, которую сдвиг иначе бы спрятал. Повтор с тем же `Idempotency-Key` отдаёт существующий кальян и игнорирует тело, как и раньше (раздел 8 v6): смещение действует только при первом создании.

Личность мастера, P10. Поле `staff.confirmed_at`: `null` у нового мастера, которого вход по коду не нашёл среди существующих (раздел 8 v4, ветка создания в `masterNamed`), иначе момент создания.

- Неподтверждённый сотрудник читает `GET /me`, `GET /halls/{id}/state` и подписывается по WS как обычно: зал виден. `POST /objects/{id}/hookah`, `/transfer`, `/finish`, `/service-events/{id}/claim` и `/confirm` отдают ему `staff_pending` (раздел 8): действий нет, пока его не подтвердили.
- `POST /staff/{staff_id}/confirm`, роли `owner` и `admin`, ставит `confirmed_at = now()`, если он ещё `null`. Уже подтверждённый сотрудник → ответ 200 без записи, идемпотентно.
- Объединение сотрудников, `POST /staff/{staff_id}/merge` `{into_staff_id}`, роли `owner` и `admin`, обе стороны — мастера заведения, не объединённые ранее. В одной транзакции переносит `hookahs.started_by`, `hookahs.finished_by`, `service_events.claimed_by`, `service_events.confirmed_by`, `hookah_transfers.moved_by`, `shifts.staff_id` и `shifts.ended_by` с `staff_id` на `into_staff_id`, отзывает сессии `staff_id` (ниже), ставит ему `blocked_at` (если не стоит) и `merged_into = into_staff_id`. Запись `staff_id` остаётся — внешние ключи истории не допускают удаления — но пропадает из активного списка персонала и больше не находится входом по коду. Повтор с тем же `into_staff_id` отдаёт `into_staff_id` как он есть, без повторного переноса. Разные роли сторон или сторона, которая уже объединена с кем-то другим, отдают `forbidden`; `into_staff_id`, равный `staff_id`, или не мастер заведения — `validation_failed` с `details.fields.into_staff_id`.
- Переименование: `PATCH /staff/{staff_id}` принимает `display_name` по тем же правилам, что `POST /join` (обрезка пробелов, 1–40 символов, уникальность без учёта регистра среди мастеров заведения, не объединённых, иначе `details.fields.display_name = "taken"`), и по тем же правам, что остальные поля патча (раздел 7 v8): не себе, не владельцу.

Сессии и устройства, T6. `PATCH /staff/{staff_id}` с `blocked: true`, которое меняет состояние, в той же транзакции отзывает все сессии сотрудника (`revoked_at = now()`), не только закрывает его сокеты. `POST /staff/{staff_id}/sessions/revoke`, роли `owner` и `admin`, делает то же самое без блокировки и без следа в `staff.blocked_at`: сотрудник выходит со всех устройств и возвращается по коду. Повтор на уже отозванных сессиях — 204 без изменений. `GET /staff/{staff_id}/sessions` отдаёт список сессий сотрудника новыми вперёд по `last_seen_at`, без `refresh_token_hash`. Код заведения в `GET /me` (`Venue.join_code`) заменяется пустой строкой для `role = 'master'`, заменяет правило раздела 11 v3 «join_code видят все роли»: только `owner` и `admin` видят настоящий код.

### Смены и ответственность, v14

- **Срок взятия (P4), заменяет условие шестого шага тика v13.** Событие в `due` с `claimed_by` теряет взятие, когда `now >= max(due_at + grace_sec, claimed_at) + escalate_after_sec`. Взявший всегда получает полный срок, даже если нажал «Беру» после эскалации. Пятый шаг тика не меняется.
- **Смена в `Staff` (P2), заменяет «Поле живёт на `GET /me`» v13.** `on_shift` и `shift_started_at` заполнены в каждом ответе с `Staff`: `GET /me`, `PATCH /me`, `GET /venues/current/staff`, `PATCH /staff/{staff_id}`, `/confirm`, `/merge`.
- **Объединение (P10).** `into_staff_id`, который сам уже объединён с кем-то, отдаёт `forbidden`. Поиск мастера по имени в `POST /join` пропускает объединённые записи: их имя свободно, вход под ним создаёт нового неподтверждённого мастера.

---

## 8. HTTP API

База: `/api/v1`. Формат — JSON, `snake_case` в полях. Авторизация — заголовок `Authorization: Bearer <access_token>`.

Токены: access — JWT на 30 минут с клеймами `sub` (staff_id), `venue_id`, `role`, `session_id`, живёт в памяти вкладки. Refresh — opaque строка 32 байта в cookie `hk_rt` с флагами `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/api/v1/auth`, срок 90 дней, ротация при каждом обновлении, хэш в `staff_sessions.refresh_token_hash`. Cookie работает, потому что Caddy отдаёт статику и API с одного домена.

### Ошибки

Единый формат, HTTP-код плюс машинный код:

```json
{ "error": { "code": "table_occupied", "message": "На этом столе уже есть активный кальян", "details": { "table_id": "..." } } }
```

Закрытый список кодов:

| code | HTTP | когда |
|---|---|---|
| `validation_failed` | 400 | тело или параметры не прошли валидацию, `details.fields` |
| `unauthorized` | 401 | нет или истёк access-токен |
| `forbidden` | 403 | роль не позволяет действие |
| `not_found` | 404 | объект не найден или не принадлежит заведению |
| `invalid_join_code` | 404 | кода нет среди активных заведений |
| `rate_limited` | 429 | превышен лимит попыток входа, `details.retry_after_sec` |
| `table_occupied` | 409 | на объекте живой кальян |
| `table_busy` | 409 | попытка архивировать объект с живым кальяном |
| `partition_not_serviceable` | 409 | попытка запустить или перенести кальян на перегородку |
| `hookah_finished` | 409 | действие над завершённым кальяном |
| `event_not_actionable` | 409 | подтверждение события не в `due` и не ближайшего `pending` |
| `plan_invalid` | 422 | план сервиса нарушает ограничения раздела 7, `details.reason` |
| `push_subscription_invalid` | 422 | подписка не содержит `endpoint`, `p256dh` или `auth` |
| `staff_pending` | 403 | действие сотрудника, которого ещё не подтвердил администратор (раздел 7 v13) |
| `internal` | 500 | всё остальное |

### Эндпоинты

Аккаунты и заведение:

```
POST   /auth/register            {email, password, display_name, venue_name} → {access_token, venue} + cookie hk_rt
POST   /auth/login               {email, password} → {access_token, venue} + cookie hk_rt
POST   /auth/refresh             cookie hk_rt → {access_token} + новая cookie
POST   /auth/logout              → 204, cookie сброшена
```

Вход мастера:

```
POST   /join                     {code, display_name, device_id} → {access_token, venue, halls} + cookie hk_rt
GET    /push/vapid-key           → {public_key}
POST   /push/subscriptions       {endpoint, keys: {p256dh, auth}, standalone} → 204
DELETE /push/subscriptions       {endpoint} → 204
```

Бутстрап и снапшот:

```
GET    /me                       → {staff, venue, halls}
PATCH  /me                       {theme?} → Staff
GET    /halls/{hall_id}/state    → HallState (тот же тип, что в state.snapshot)
```

Планировка (роли owner, admin):

```
POST   /halls                    {name, field_w, field_h, sort_order} → Hall
PATCH  /halls/{hall_id}          {name?, field_w?, field_h?, sort_order?} → Hall
DELETE /halls/{hall_id}          → 204
POST   /halls/{hall_id}/objects  {kind, label, shape, x, y, w, h, rotation, seats} → Table
PATCH  /objects/{object_id}      частичное обновление → Table
DELETE /objects/{object_id}      архивация → 204
PUT    /halls/{hall_id}/layout   {objects: [{id, x, y, w, h, rotation}]} → [Table]   батч после перетаскивания
```

Настройки (роли owner, admin):

```
GET    /venues/current/service-plan       → Plan
PUT    /venues/current/service-plan       Plan → Plan
POST   /venues/current/rotate-code        → {join_code}
GET    /venues/current/staff              → [Staff]
PATCH  /staff/{staff_id}                  {role?, blocked?} → Staff
```

Кальяны (все роли):

```
POST   /objects/{object_id}/hookah    заголовок Idempotency-Key обязателен → Hookah
POST   /hookahs/{hookah_id}/transfer  {to_object_id} → Hookah
POST   /hookahs/{hookah_id}/finish    {reason} → Hookah
POST   /service-events/{event_id}/claim    → ServiceEvent
POST   /service-events/{event_id}/confirm  → ServiceEvent
```

`Idempotency-Key` — UUID, генерирует клиент перед запросом и переиспользует при ретраях. Повтор с тем же ключом отдаёт 200 и тот же кальян.

Служебное, v3:

- `GET /healthz` лежит вне `/api/v1` и не требует авторизации: 200 `{"status":"ok"}` при живой БД, иначе 500 `internal`. Caddy проксирует его на api. Уточнение v11 ниже добавляет третий ответ.
- Каждый ответ несёт заголовок `X-Request-Id`. Сервер переиспользует входящий, если это до 64 символов `[A-Za-z0-9-]`, иначе генерирует новый. Тот же id пишется в лог запроса.
- `GET /push/vapid-key` не требует авторизации: публичный ключ VAPID не секретен, а экран уведомлений запрашивает его до входа.
- Путь без маршрута и маршрут с неподходящим методом отдают 404 `not_found`.

Уточнения v4. Колонка «когда» у `unauthorized` расширяется: нет или истёк access-токен, сессия отозвана, неверная пара email и пароль в `/auth/login`, нет или не действует refresh-cookie в `/auth/refresh`. Новых кодов нет.

Сессии и токены, v4:

- Refresh — 32 случайных байта в base64url без паддинга, в `staff_sessions.refresh_token_hash` лежит hex SHA-256. Cookie `hk_rt`: `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`, `Max-Age` из `REFRESH_TTL`. `Secure` ставится всегда при `APP_ENV=prod`, а в dev и test только при `https` в `PUBLIC_ORIGIN`. `Domain` берётся из `COOKIE_DOMAIN`, если в имени есть точка; при `localhost` cookie привязана к хосту. Причина: WebKit на Linux (libsoup), на котором Playwright работает в CI, отбрасывает `Secure` по http и `Domain=localhost`. Прод с https и настоящим доменом получает оба флага.
- Сессия мастера одна на пару (`staff_id`, `device_id`), `device_id` присылает клиент. Сессия владельца из `register` и `login` получает `device_id` от сервера: `account-` и 16 случайных hex-символов. В телах этих запросов поля нет, каждый вход владельца создаёт новую сессию.
- `POST /auth/refresh` ищет неотозванную сессию по хэшу cookie. Нет cookie, нет сессии, сессия отозвана или с последней ротации прошло больше `REFRESH_TTL` → 401 `unauthorized` и сброс cookie. Сотрудник заблокирован → 403 `forbidden`. Ротация идёт с условием на старый хэш в `WHERE`: из двух параллельных обновлений одной cookie второе получает `unauthorized`. `staff_sessions.last_seen_at` хранит момент последней ротации.
- `POST /auth/logout` не требует access-токена: отзывает сессию по cookie, если она есть, и всегда отдаёт 204 со сброшенной cookie. Подписки сессии остаются в БД, отозванная сессия пушей не получает (раздел 7, v3).
- Guard на каждом защищённом эндпоинте и на рукопожатии WS проверяет по БД: сотрудник существует в заведении из токена, сессия из `session_id` принадлежит ему и не отозвана, иначе 401 `unauthorized`. Сотрудник заблокирован → 403 `forbidden`. Роль берётся из БД: смена роли действует сразу, без нового токена.
- Клиент обрабатывает 401 на запрос с access-токеном одним вызовом `/auth/refresh` и повтором запроса. Параллельные запросы ждут одно обновление. Неудачное обновление завершает сессию и ведёт на `/join`. Клиент читает клейм `exp` и обновляет токен за минуту до истечения, чтобы реконнект WS не шёл с просроченным токеном.

Регистрация и вход владельца, v4:

- `POST /auth/register` → 201. Создаёт аккаунт, заведение с планом по умолчанию из раздела 7, часовым поясом по умолчанию и новым кодом, сотрудника `owner` с `account_id` и именем `display_name`, сессию. Валидация после обрезки пробелов: `email` от 3 до 254 символов с `@` не на краю, `password` от 8 до 128 символов без обрезки, `display_name` от 1 до 40 символов, `venue_name` от 1 до 80. Занятый email → 400 `validation_failed` с `details.fields.email = "taken"`.
- `POST /auth/login` → 200. Неизвестный email и неверный пароль отдают одинаковый 401 `unauthorized`, неизвестный email тоже проходит проверку хэша, чтобы время ответа не выдавало аккаунт. Сотрудник владельца заблокирован → 403 `forbidden`. В v1 у аккаунта одно заведение.
- Пароль хранится как `pbkdf2-sha256$<итерации>$<соль>$<ключ>`, соль и ключ в base64 без паддинга: PBKDF2-HMAC-SHA256, 600000 итераций, соль 16 байт, ключ 32 байта. Проверка читает число итераций из строки, поэтому его можно поднять без миграции.

Вход мастера, v4:

- `POST /join` → 200. Валидация: `code` ровно 4 цифры, `display_name` после обрезки пробелов от 1 до 40 символов, `device_id` от 8 до 64 символов `[A-Za-z0-9_-]`. Порядок проверок: лимит попыток, заведение по коду (`invalid_join_code`, неудачная попытка записана), сотрудник.
- Сотрудник ищется среди мастеров заведения по имени без учёта регистра. Найден → та же запись, заблокирован → 403 `forbidden`. Не найден → новый мастер. Имя владельца или администратора → 400 `validation_failed` с `details.fields.display_name = "taken"`: вход по коду не выдаёт роль выше мастера.
- Повтор с тем же `device_id` и именем отдаёт того же мастера и ту же сессию с новым refresh. Параллельные входы в одно заведение сериализуются advisory-блокировкой заведения, гонка не создаёт двух мастеров с одним именем.
- `halls` — все залы заведения в порядке `sort_order`, как в `GET /me`.

Профиль, подписки и код, v4:

- `PATCH /me` с `{}` или `{"theme": null}` ничего не меняет и отдаёт текущего `Staff`. Тема вне списка → `validation_failed`.
- `POST /push/subscriptions` → 204, upsert по `endpoint`: подписка переходит к сессии из токена, ключи и `standalone` обновляются, `expired_at` сбрасывается. Остальные активные подписки этой сессии получают `expired_at`: у сессии одна активная подписка (раздел 6). Пустые или отсутствующие `endpoint`, `keys.p256dh`, `keys.auth` и `endpoint` не на `https` → 422 `push_subscription_invalid`. Отсутствующий `standalone` → 400 `validation_failed`.
- `DELETE /push/subscriptions` ставит `expired_at` подписке с этим `endpoint`, если она принадлежит сессии из токена, и всегда отдаёт 204.
- `POST /venues/current/rotate-code` → 200 `{join_code}`, только `owner`, остальным 403 `forbidden`.

Планировка, v5:

- Все эндпоинты планировки доступны `owner` и `admin`. Мастер получает 403 `forbidden`, роль берётся из БД, как в guard v4.
- `POST /halls` → 201 `Hall`. Все поля обязательны. `name` после обрезки пробелов от 1 до 40 символов и уникально в заведении, иначе `validation_failed` с `details.fields.name = "taken"`. `field_w` и `field_h` от 40 до 400, `sort_order` от 0 до 999. События нет: в комнате нового зала никого.
- `PATCH /halls/{hall_id}` → 200 `Hall`. Переданные поля проверяются по тем же правилам, `{}` ничего не меняет. Поле, после уменьшения которого неархивный объект выходит за край, отдаёт `validation_failed` с `fields.field_w` или `fields.field_h` = `"range"`. Изменение публикует `layout.updated`.
- `DELETE /halls/{hall_id}` → 204. Живой кальян в зале → 409 `table_busy`. Иначе зал удаляется вместе с объектами, архивными тоже, завершёнными кальянами зала, их событиями и записями переносов, которые ссылаются на объекты зала. Историю смены v1 не хранит (раздел 18). События нет: клиент этой комнаты узнает об удалении при следующей подписке по `not_found`.
- `POST /halls/{hall_id}/objects` → 201 `HallObject`. Все поля обязательны, `kind` и `shape` из своих списков. `label` после обрезки пробелов: у `table` и `bar_seat` от 1 до 8 символов и уникален среди неархивных столов и барных мест зала по точному совпадению (`fields.label = "taken"`), у `partition` от 0 до 8 символов без уникальности. `w` и `h` от 1 до 60, `rotation` от 0 до 359, `seats` от 0 до 30, `0 <= x <= field_w - w`, `0 <= y <= field_h - h`. Границы считаются по прямоугольнику без поворота. Публикует `layout.updated`.
- `PATCH /objects/{object_id}` → 200 `HallObject`. Принимает `label`, `shape`, `x`, `y`, `w`, `h`, `rotation`, `seats` по тем же правилам, итоговый объект проверяется целиком. `kind` после создания не меняется: поле в теле отдаёт `validation_failed`, как любое неизвестное поле. `{}` отдаёт объект без изменений и без события. Архивный объект → `not_found`.
- `DELETE /objects/{object_id}` → 204, ставит `archived_at`. Живой кальян на объекте → 409 `table_busy`. Уже архивный объект → 204 без события, повтор запроса безопасен. Номер архивного объекта свободен: восстановление — это новый `POST` с тем же номером, отдельного эндпоинта нет.
- `PUT /halls/{hall_id}/layout` → 200 `[HallObject]`: обновлённые объекты в порядке запроса. Каждый элемент требует `id, x, y, w, h, rotation` по правилам выше. Объект другого зала или архивный → 404 `not_found`. Повтор `id` → `validation_failed` с `fields["objects[i].id"] = "taken"`. Ошибка любого элемента откатывает весь батч. Пустой список → 200 `[]` без события. Запрос публикует одно `layout.updated`.
- Причины в `details.fields` пополняются `range`: число вне диапазона, в том числе объект за краем поля. Поля элемента батча называются `objects[i].x`.
- Гонки. Архивация и удаление зала сначала берут блокировку строки (`for update`), потом проверяют живой кальян: вставка кальяна держит `for key share` на объекте и зале через внешний ключ, поэтому архивация видит кальян, вставленный раньше неё. Старт кальяна в слайсе 3 читает объект `for share` и проверяет `archived_at`, так что кальян не встанет на объект, архивированный раньше старта. Мутации объектов берут строку зала `for share`, `PATCH /halls` берёт её `for update`: параллельное уменьшение поля не пропустит объект за край.
- Порядок событий. Сервис публикует `layout.updated` после коммита и выполняет мутации планировки по одной в процессе, поэтому порядок событий в комнате совпадает с порядком коммитов. Горизонтальное масштабирование заменит это вместе с хабом (раздел 4).

Кальяны, v6:

- Эндпоинты кальянов доступны `owner`, `admin` и `master`. Кальян или объект другого заведения отдаёт 404 `not_found`.
- `POST /objects/{object_id}/hookah`. Тело не читается. `Idempotency-Key` обязателен, это UUID в любом регистре. Нет заголовка → 400 `validation_failed` с `details.fields.idempotency_key = "required"`, не UUID → `"format"`.
- Сначала сервис ищет кальян заведения с этим ключом. Нашёл → 200 и этот кальян в текущем состоянии, даже если его перенесли или завершили, а путь называет другой объект. Событие не публикуется.
- Иначе объект читается `for share`. Архивный или несуществующий объект → 404 `not_found`, `partition` → 409 `partition_not_serviceable`, живой кальян на объекте → 409 `table_occupied`. Успех → 201 `Hookah` со всеми событиями и публикация `hookah.started` в комнату зала объекта.
- `table_occupied` несёт `details.table_id` с id занятого объекта, как в примере формата ошибки выше. Так же отвечает перенос на занятый объект.
- Гонки запуска. Два запуска на один объект с разными ключами: partial unique index пропускает один, второй получает `table_occupied`. Два запроса с одним ключом отдают один кальян, 201 и 200: вставка идёт с `on conflict do nothing` по `(venue_id, idempotency_key)` и дочитывает строку соседа.
- `POST /hookahs/{hookah_id}/transfer` `{to_object_id}` → 200 `Hookah`. Пустой или отсутствующий `to_object_id` → `validation_failed` с `fields.to_object_id = "required"`. Порядок проверок: кальян заведения (`not_found`), не завершён (`hookah_finished`), цель среди неархивных объектов заведения в любом зале (`not_found`), не перегородка (`partition_not_serviceable`), свободна (`table_occupied`).
- Цель совпадает с текущим объектом → 200 с кальяном, без записи переноса и без события: повтор запроса с потерянным ответом безопасен.
- Перенос меняет `table_id`, `hall_id`, `updated_at` и пишет `hookah_transfers` с `moved_by` и `moved_at`. `started_at`, `expires_at`, `due_at` и состояния событий не меняются. Кальян в `expired` переносится так же, как `active`. Кальян читается `for update`, цель `for share`: перенос и завершение одного кальяна идут по очереди, а цель не архивируется посреди переноса.
- `POST /hookahs/{hookah_id}/finish` `{reason}` → 200 `Hookah`. Отсутствующий `reason` → `validation_failed` с `fields.reason = "required"`, вне списка `FinishReason` → `"format"`. Завершённый кальян → 409 `hookah_finished`, в том числе у второго из двух параллельных завершений.
- Завершение пишет `state = finished`, `finished_at`, `finished_by`, `finish_reason`, переводит события `pending` в `cancelled` и оставляет `due` для истории. Ответ: кальян со `status = free` и событиями после отмены. Публикует `hookah.finished`.
- `GET /halls/{hall_id}/state` → 200 `HallState`, `server_time` равен времени ответа, `staff_online` берётся из хаба, как в `state.snapshot`. Разрыв `seq` клиент закрывает повторным `subscribe`, а не этим эндпоинтом: у ответа нет `seq`, после которого применять события. Эндпоинт читает состояние другого зала, например для выбора цели переноса.

Задачи, v7:

- `POST /service-events/{event_id}/claim` и `POST /service-events/{event_id}/confirm` доступны `owner`, `admin` и `master`, тело не читают, отвечают 200 `ServiceEvent` после записи, с `claimed_by_name` и `confirmed_by_name`. Правила и гонки в разделе 7 v7.
- Порядок проверок: событие кальяна заведения (`not_found`, в том числе на id не в формате UUID и на событие другого заведения), кальян не завершён (`hookah_finished`), правила раздела 7 (`event_not_actionable`).
- Запрос, который записал изменение, публикует после коммита `service.claimed` или `service.confirmed` в комнату зала кальяна. Ответ без записи события не публикует.

Подписки, v7:

- `GET /push/subscriptions/current` → 200 `PushState`. `subscribed` равен `true`, если у сессии из токена есть подписка с `expired_at is null`. `last_sent_at` равен наибольшему `sent_at` среди доставок со `status = 'sent'` на любую подписку этой сессии, иначе `null`. Эндпоинт доступен всем ролям.

Настройки, v8:

- `plan_invalid` несёт `details.reason` и `details.field` из таблицы раздела 7 v8: `{"reason": "missed_after_range", "field": "missed_after_sec"}`. Других ключей в `details` нет.
- `GET /venues/current/service-plan` → 200 `Plan`, текущий план заведения. Доступен `owner` и `admin`, мастер получает 403 `forbidden`.
- `PUT /venues/current/service-plan` с телом `Plan` → 200 `Plan` в сохранённом виде: `title` обрезаны, `repeat_every_sec` отсутствует у неповторяемых шагов. Доступен `owner` и `admin`. Неизвестное поле в теле или в шаге → `validation_failed` с `details.fields.body`. Порядок: роль (`forbidden`), `version` (`validation_failed`), правила раздела 7 v8 (`plan_invalid`). Успех пишет `service_plan` и `updated_at` и после коммита публикует `plan.updated` в комнату каждого зала заведения. Повтор того же тела сохраняет тот же план и снова публикует событие: клиенты получают тот же стор.
- `GET /venues/current/staff` → 200 `[Staff]`: все сотрудники заведения, заблокированные тоже, по `created_at`, затем по `id`. Доступен `owner` и `admin`.
- `PATCH /staff/{staff_id}` с телом `StaffPatch` → 200 `Staff` после записи. Порядок проверок: роль того, кто правит (`forbidden` для мастера), тело (`validation_failed`: неизвестное поле, `role` вне `master` и `admin` даёт `fields.role = "format"`), сотрудник заведения (`not_found`, в том числе на id не в формате UUID и на сотрудника другого заведения), правила раздела 7 v8 (`forbidden`). Тело идёт раньше поиска, как у остальных эндпоинтов.
- Запрос, после которого сотрудник заблокирован, после коммита закрывает все его WS-соединения с кодом 4403 (раздел 9 v8), в том числе повтор блокировки. WS-события о правке персонала нет: экран персонала берёт ответ запроса.
- Ротация кода остаётся за `owner` (раздел 8, v4).

Адрес клиента и лимиты входа, v10:

- Адрес клиента берётся из TCP-соединения. Если соединение пришло от доверенного прокси, адрес клиента равен крайнему правому значению `X-Forwarded-For`: его дописал сам прокси. От других источников заголовок игнорируется, поэтому прямой запрос к api с поддельным заголовком лимит не обходит. Значение, которое не разбирается как IP, тоже игнорируется, адресом остаётся адрес соединения.
- Доверенный прокси задаёт `TRUSTED_PROXY`: IP или имя хоста. Пустое значение не доверяет никому. Адреса имени кешируются на 60 секунд. Соединение с адреса не из кеша перезапрашивает имя не чаще раза в секунду, ошибка резолва оставляет прежние адреса. `docker-compose.yml` ставит api `TRUSTED_PROXY=caddy`: имя сервиса резолвит DNS Docker, и новый адрес Caddy после пересоздания контейнера доверие не ломает.
- Caddy без `trusted_proxies` заменяет входящий `X-Forwarded-For` адресом клиента, поэтому подделка через Caddy тоже не проходит. Caddyfile не меняется.
- `POST /auth/login`: лимит по адресу 10 попыток за 60 секунд и 30 за 3600 секунд, считается каждая попытка, потому что каждая стоит хэша. Лимит по email: 5 неудачных попыток за 60 секунд и 20 за 3600 секунд. Неудача: 401 `unauthorized` на пару email и пароль. Ключ лимита: email после обрезки пробелов в нижнем регистре. Неизвестный email считается так же, как известный: ответ лимита не выдаёт, есть ли аккаунт. Порядок проверок: тело (`validation_failed`), лимит адреса, лимит email, пароль, сотрудник.
- `POST /auth/register`: лимит по адресу 5 попыток за 3600 секунд. Считается каждая попытка, тело которой прошло проверку, в том числе с занятым email. Порядок: тело, лимит адреса, хэш, запись.
- Отказ любого лимита: 429 `rate_limited` с `details.retry_after_sec` по правилу раздела 7 v10. Колонка «когда» у `rate_limited` расширяется: превышен лимит попыток `POST /join`, `POST /auth/login` или `POST /auth/register`. Новых кодов нет.
- Хэш пароля считают не больше двух запросов процесса одновременно: регистрация, вход и вход с неизвестным email. Остальные ждут в очереди, пока жив запрос. PBKDF2 на 600 000 итераций занимает ядро на десятки миллисекунд, и поток входов без очереди отнял бы процессор у планировщика всех заведений. Запрос, отклонённый лимитом, хэш не считает.

Сессии и токены, v12 (T14), окно прощения ротации:

- Каждая успешная ротация, обычная или в окне прощения ниже, одним условным `UPDATE` переносит текущий `refresh_token_hash` в `prev_refresh_hash`, пишет новый `refresh_token_hash` и обновляет `last_seen_at`, как и сейчас:

  ```sql
  update staff_sessions set
    prev_refresh_hash = refresh_token_hash,
    refresh_token_hash = :new_hash,
    last_seen_at = :now
  where id = :session_id
    and revoked_at is null
    and (
      refresh_token_hash = :presented_hash
      or (prev_refresh_hash = :presented_hash and :now - last_seen_at <= interval '60 seconds')
    )
  returning *;
  ```

- Ноль строк значит, что ни текущий, ни ещё не просроченный предыдущий хэш не совпал с cookie: 401 `unauthorized`, как в v4, cookie сбрасывается. `prev_refresh_hash is null` у сессии без единой ротации после миграции закрывает вторую ветку условия, совпадение возможно только по текущему хэшу.
- Успех всегда отвечает одинаково, независимо от того, какая ветка условия совпала: 200, новый `access_token`, новая cookie `hk_rt`. Мастер, чей предыдущий ответ `/auth/refresh` потерялся на плохой сети зала, повторяет запрос с той же, уже неактуальной cookie и получает не 401, а новую успешную ротацию — для него это не отличимо от одной обычной ротации с небольшой задержкой.
- Окно считается от `last_seen_at` той ротации, чей `prev_refresh_hash` совпал, не от исходного входа: два потерянных ответа подряд внутри 60 секунд друг от друга проходят оба, третий через 60 секунд после второго — уже нет.

`GET /healthz`, v11:

- Планировщик и push-воркер после каждого тика, включая пустой, обновляют свою метку времени в памяти процесса. Ответ при живой БД: метка младше 10 секунд у обоих → 200 `{"status":"ok"}`; хотя бы одна старше или не было ни одного тика → 503 `{"status":"degraded","checks":{"db":"ok","scheduler":"ok"|"stale","push":"ok"|"stale"}}`. Отказ БД остаётся 500 `internal` и проверки не доходят до меток: без БД эндпоинты не отвечают, а разница 500 и 503 ценности не несёт.
- Внешний мониторинг читает только HTTP-код. Разбивка по `checks` живёт в теле для логов и для глаз разработчика, не разбирается автоматически.

Эндпоинты смен, персонала и сессий, v13 (P2, P3, P4, P8, P10, T6):

```
POST   /shifts/start                      → Shift
POST   /shifts/end                        → Shift
POST   /staff/{staff_id}/shift/end        роли owner, admin → Shift
POST   /staff/{staff_id}/confirm          роли owner, admin → Staff
POST   /staff/{staff_id}/merge            роли owner, admin  {into_staff_id} → Staff
GET    /staff/{staff_id}/sessions         роли owner, admin → [StaffSession]
POST   /staff/{staff_id}/sessions/revoke  роли owner, admin → 204
```

- Правила и идемпотентность каждого эндпоинта — раздел 7 v13.
- `PATCH /staff/{staff_id}` дополнительно принимает `display_name`, по правилам раздела 7 v13; неизвестное поле тела остаётся `validation_failed`, как в разделе 8 v8.
- `POST /objects/{object_id}/hookah` перестаёт игнорировать тело: читает `{started_offset_sec?: int}` по правилам раздела 7 v13, отсутствие поля равно 0.
- `GET /me`, `POST /join`, `POST /auth/login`, `POST /auth/register`: `Venue.join_code` для `role = 'master'` приходит пустой строкой, заменяет правило раздела 11 v3 «join_code видят все роли» (T6).

---

## 9. WebSocket

Адрес: `GET /api/v1/ws?access_token=<jwt>`. Токен в query, потому что браузерный `WebSocket` не даёт ставить заголовки.

Конверт, один формат на все сообщения:

```json
{
  "v": 1,
  "type": "service.due",
  "seq": 1487,
  "ts": "2026-09-23T18:04:05.123Z",
  "venue_id": "uuid",
  "hall_id": "uuid",
  "data": { }
}
```

- `seq` монотонно растёт в рамках заведения. Клиент видит разрыв — запрашивает снапшот через `GET /halls/{id}/state` и переинициализирует стор.
- `ts` — серверное время отправки, клиент обновляет по нему свой offset.

Уточнение v3 по `seq`, заменяет «в рамках заведения» здесь и в разделе 4:

- `seq` монотонно растёт в рамках зала, то есть комнаты `hall_id`. Событие, которое касается двух залов (перенос между залами, `plan.updated`), уходит в каждую комнату со своим `seq`.
- Рассылка в комнату увеличивает `seq` на 1. Ответ одному соединению (`state.snapshot`, `pong`, `error`) несёт текущий `seq` комнаты и его не увеличивает. До `subscribe` соединение получает `seq = 0` и `hall_id = null`.
- Снапшот несёт `seq`, на котором снят. События с `seq` не больше него клиент пропускает, следующее ожидаемое — `seq + 1`. Событие, пришедшее между снятием снапшота и его отправкой, клиент применяет повторно, поэтому редьюсер идемпотентен.
- Счётчик живёт в памяти процесса. Рестарт сервера рвёт соединения, клиент переподключается и берёт снапшот.
- Клиент шлёт конверт `{v, type, data}`, остальные поля сервер не читает.

Клиент → сервер:

| type | data | эффект |
|---|---|---|
| `subscribe` | `{hall_id}` | подписка на комнату зала, ответ — `state.snapshot` |
| `ping` | `{}` | ответ `pong` с `server_time` |
| `echo` | `{payload}` | v3: рассылка `echo` в комнату зала, на которую подписано соединение; до `subscribe` ответ `error` с `validation_failed` |

Сервер → клиент:

| type | data |
|---|---|
| `state.snapshot` | `HallState` целиком |
| `hookah.started` | `{hookah: Hookah, events: ServiceEvent[], status: TableStatus}` |
| `hookah.transferred` | `{hookah_id, from_object_id, to_object_id, moved_by, status}` |
| `hookah.expired` | `{hookah_id, object_id, status}` |
| `hookah.finished` | `{hookah_id, object_id, reason, finished_by}` |
| `service.due` | `{event: ServiceEvent, hookah_id, object_id, object_label, status}` |
| `service.claimed` | `{event_id, hookah_id, claimed_by, claimed_by_name, claimed_at}` |
| `service.confirmed` | `{event_id, hookah_id, confirmed_by, confirmed_by_name, confirmed_at, confirmed_early, status}` |
| `service.missed` | `{event_id, hookah_id, object_id, status}` |
| `plan.updated` | `{plan: Plan}` |
| `layout.updated` | `{hall_id, objects: Table[]}` |
| `pong` | `{server_time}` |
| `echo` | v3: `{payload, from_staff_id}` |
| `error` | `{code, message}` |

`HallState`:

```json
{
  "server_time": "2026-09-23T18:04:05.123Z",
  "hall": { "id": "...", "name": "Зал у окна", "field_w": 160, "field_h": 100 },
  "plan": { },
  "objects": [
    { "id": "...", "kind": "table", "label": "15", "shape": "rect", "x": 20, "y": 30, "w": 8, "h": 6, "rotation": 0, "seats": 4 },
    { "id": "...", "kind": "bar_seat", "label": "Б1", "shape": "rect", "x": 6, "y": 6, "w": 16, "h": 8, "rotation": 0, "seats": 1 },
    { "id": "...", "kind": "partition", "label": "", "shape": "rect", "x": 98, "y": 34, "w": 2, "h": 60, "rotation": 0, "seats": 0 }
  ],
  "hookahs": [
    {
      "id": "...", "object_id": "...", "state": "active",
      "started_at": "...", "expires_at": "...",
      "status": "yellow",
      "events": [ { "id": "...", "seq": 2, "kind": "shake", "title": "Стряхните угли", "due_at": "...", "state": "due", "claimed_by": "...", "claimed_by_name": "Ерлан", "confirmed_at": null } ]
    }
  ],
  "staff_online": [ { "id": "...", "display_name": "Ерлан" } ]
}
```

Правила соединения:

- Реконнект с экспоненциальной задержкой: 1, 2, 4, 8, 16, дальше 30 секунд, с джиттером до 30%.
- Пинг клиента раз в 20 секунд, сервер закрывает соединение без пинга 60 секунд.
- После реконнекта клиент всегда шлёт `subscribe` и заменяет стор пришедшим снапшотом, а не мержит.
- Событие `visibilitychange` на возврат вкладки в фокус: клиент проверяет соединение, при разрыве переподключается сразу, не дожидаясь таймера. На iOS браузер усыпляет сокет при уходе приложения в фон, поэтому это обязательная часть, а не оптимизация.
- Сервер держит на соединение буфер 64 сообщения. Переполнение — закрытие с кодом 1011, клиент переподключается и берёт снапшот.

Примеры конвертов каждого типа лежат в `/contracts/fixtures/ws_events.json` и проверяются контрактным тестом с обеих сторон.

Уточнение v5 по `layout.updated`, заменяет строку таблицы выше:

| type | data |
|---|---|
| `layout.updated` | `{hall_id, hall: Hall, objects: HallObject[]}` |

- `objects` — все неархивные объекты зала после изменения, перегородки входят, как в `HallState.objects`. Клиент заменяет ими `objects` и `hall` в сторе, а не мержит, поэтому удаление объекта и смена размера поля доходят тем же событием.
- Событие публикуют мутации объектов, `PUT /layout` и `PATCH /halls`. `POST /halls` и `DELETE /halls` событий не шлют.

Уточнения v6:

- `hookah.started`: `hookah.events` пустой, полный список событий лежит в `events`, `status` повторяет `hookah.status`, как в фикстуре. Клиент собирает кальян из трёх полей и заменяет им кальян с тем же `id` целиком.
- `hookah.transferred` уходит в комнату зала, из которого кальян ушёл, а при переносе между залами ещё и в комнату нового зала. В событии нет времени и задач, поэтому клиент нового зала, который не знает кальяна, берёт снапшот повторным `subscribe`. Клиент, среди объектов которого нет `to_object_id`, убирает кальян из стора.
- `hookah.expired`, `service.due` и `service.missed` публикует планировщик. `service.due` и `service.missed` заменяют событие кальяна по `id`, повтор даёт тот же стор.
- Событие о кальяне, которого нет в сторе, клиент пропускает. Так бывает, когда снапшот снят после коммита изменения, но до публикации события, и уже его учёл. Исключение одно: перенос в объект своего зала, описанный выше.
- `service.claimed`, `service.confirmed` и `plan.updated` до слайсов 4 и 5 клиент по-прежнему закрывает снапшотом.

Уточнения v7:

- `service.claimed` ставит событию кальяна `claimed_by`, `claimed_by_name` и `claimed_at`, статус кальяна не меняет. `service.confirmed` ставит `state = confirmed`, `confirmed_by`, `confirmed_by_name`, `confirmed_at`, `confirmed_early` и `status` кальяна из события. Повтор даёт тот же стор, событие о неизвестном кальяне пропускается по правилу v6.
- `plan.updated` до слайса 5 клиент закрывает снапшотом.
- Ответ `claim` и `confirm` ложится в стор сразу, заменяя событие по `id`, как ответы кальянов v6. WS-событие приходит следом и даёт тот же результат.

Уточнения v8:

- `plan.updated` уходит в комнату каждого зала заведения, в каждую со своим `seq`. Клиент заменяет `plan` в сторе планом из события. Живые кальяны события не меняют: их пороги лежат в самом кальяне (`warn_before_sec`, `grace_sec`).
- Код закрытия 4403 `forbidden`. Сервер закрывает им все соединения сотрудника, которого заблокировал `PATCH /staff`. Новое рукопожатие заблокированного получает 403 `forbidden`. Хендлер проверяет сотрудника ещё раз после того, как хаб узнал о соединении: блокировка, закоммиченная посреди рукопожатия, тоже его закрывает.
- Клиент на 4403 проверяет сессию через `POST /auth/refresh`. 401 или 403 завершает сессию и ведёт на `/join`. Успех значит, что блокировку уже сняли, и переподключение идёт по обычной задержке.
- Смена зала идёт на том же соединении: клиент шлёт `subscribe` с новым `hall_id`, хаб переводит соединение в новую комнату и отвечает её снапшотом. Клиент сбрасывает стор до пустого состояния нового зала и пропускает конверты, чей `hall_id` не совпадает с текущим залом, `state.snapshot` прежнего зала тоже.

Уточнения v11:

- `subscribe` на зал не своего заведения или на мусорную строку всё ещё заводит комнату хаба первым шагом: это держит конверты, опубликованные во время похода за снапшотом, не теряясь (раздел выше). Когда снапшот отказывает `not_found`, хаб убирает только что созданную комнату, если она осталась пустой: мусорный `hall_id` не растит число комнат, а подключение к настоящему залу новую комнату не трогает.
- Соединение держит скользящее окно 30 входящих сообщений за 10 секунд. Сообщение сверх окна не обрабатывается, а всё соединение закрывается кодом 1008, как и отказ без `pong` 60 секунд. Клиент реконнектится по обычной задержке. Лимит защищает комнату и буфер раздела выше от одного шумного соединения, остальных соединений зала не касается.
- `echo` отвечает `validation_failed`, как неизвестный тип сообщения, когда `APP_ENV=prod`. Вне prod ведёт себя как в разделе выше.

Уточнения v12, слайс 7 «Надёжность смены на телефоне»:

- **Мёртвый сокет (T10).** Первый `ping` уходит сразу после открытия сокета, не через `PING_INTERVAL_MS`: иначе первая оценка `offset` ждёт лишние 20 секунд. Каждый `ping`, не только после возврата из фона, ждёт `pong` 10 секунд; не пришёл — `reconnectNow()` немедленно, не по таймеру переподключения. Любое входящее сообщение, не только `pong`, откладывает отдельный дедлайн «тишины»: 45 секунд без единого сообщения от сервера тоже вызывают `reconnectNow()`, даже если `readyState` формально `OPEN`. Экран показывает «Нет связи» по тому же правилу, что офлайн (раздел 12 v8): статус соединения не `open` дольше 3 секунд.
- **Незнакомое значение (T17).** Конверт, у которого `v = 1`, `type` — строка, `seq` — целое не меньше 0, `ts` и `venue_id` — строки, а `hall_id` — строка или `null`, но дальше разбор не удался (неизвестный `type`, или известный `type` с данными вне ожидаемой формы, например новое значение `EventKind` или `TableStatus`), — отдельный исход разбора, не тот же «мусор», что при отсутствии или порче этих шести полей. Клиент на этот исход зовёт `checkForUpdate()` (раздел 14 v3) и показывает на месте баннера «Нет связи» текст «Обновите приложение», без попытки переподключения: соединение живо, проблема в версии клиента. Конверт, у которого эти шесть полей отсутствуют или не того типа, остаётся прежним случаем: `parseEnvelope` отбрасывает его молча, клиент видит это как разрыв по другим признакам (отсутствие `pong`, разрыв `seq`).
- **Возврат из фона (T16).** Прежде чем переподключаться, клиент ждёт свежий `access_token`: если обновление токена в полёте, реконнект ждёт его исход, а не идёт с токеном, который сервер уже считает просроченным. Фон дольше 20 секунд сбрасывает `seq` стора и показывает честную загрузку вместо последних известных данных, пока не придёт новый снапшот. Повторный `subscribe` на одном соединении не чаще раза в 5 секунд: быстрые повторные `visibilitychange` не шлют пачку запросов снапшота.
- **Сокет и стор уровня приложения (T26), заменяет «Три роута вложены в один маршрут зала, он держит WS-соединение и стор» раздела 12 v6.** Сокет и стор зала живут, пока жива сессия, не пока открыт маршрут `/hall/:hallId`: уход на `/settings/...` и возврат не закрывают соединение и не стоят нового рукопожатия и снапшота. Маршрут зала при открытии только переключает текущий `hall_id` тем же `setHall`, что переключение между залами (раздел 9 v8), и не вызывает остановку при уходе. Остановка происходит один раз, при потере сессии (выход, отозванная или истёкшая без восстановления сессия), не при смене маршрута.

Уточнение v13, слайс 8 «Смены и ответственность»:

| type | data |
|---|---|
| `service.unclaimed` | `{event_id, hookah_id}` |

Публикуется снятием просроченного взятия (раздел 7 v13, шестой шаг тика) и закрытием смены, своей или чужой (раздел 7 v13, P2). Клиент убирает `claimed_by`, `claimed_by_name` и `claimed_at` события по `id`, как при любой другой правке события (раздел 9 v6); событие неизвестного кальяна пропускается тем же правилом.

Уточнение v14:

| type | data |
|---|---|
| `staff.updated` | `{staff_id}` |

- Уходит в комнату каждого зала заведения, в каждую со своим `seq`, после коммита: подтверждение сотрудника, `PATCH /staff/{staff_id}` с изменениями, открытие и закрытие смены, своей или чужой. Повтор, который ничего не изменил, события не публикует.
- Событие не несёт самой записи: зал видят все, а роль и блокировка коллеги их не касаются. Клиент, чей `staff_id` совпал, перечитывает `GET /me` в фоне, без экрана загрузки. Остальные только двигают `seq`.
- Клиент так же перечитывает `GET /me` после каждого `state.snapshot`: реконнект и возврат из фона могли пропустить событие. Ошибка этого запроса оставляет прежний профиль.

---

## 10. Уведомления

Доставка идёт двумя путями, оба обязательны:

- **Приложение открыто.** WS-событие `service.due` поднимает баннер внутри приложения, меняет цвет объекта и обновляет счётчик на вкладке «Задачи». Звук короткий, из `public/sounds`, воспроизводится после первого жеста пользователя в сессии (автоплей до жеста браузеры блокируют).
- **Приложение в фоне или закрыто.** Планировщик ставит `push_deliveries` на каждую активную подписку персонала заведения, воркер отправляет Web Push с VAPID, service worker показывает уведомление и ставит бейдж на иконку.

Запланированные локальные уведомления не используем: другой мастер подтвердил задачу, а отменить уже показанное локальное уведомление на закрытом приложении нельзя. Сервер решает в момент дедлайна, отправлять или нет.

### Ограничения iOS, обязательные к учёту

- Web Push работает только у приложения, установленного на главный экран, начиная с iOS 16.4. Во вкладке Safari `Push API` отсутствует. Отсюда экран установки в слайсе 1 и проверка `display-mode: standalone` перед запросом разрешения.
- Автоматического предложения установки на iOS нет. Инструкцию «Поделиться → На экран „Домой“» показываем сами, с картинкой и определением браузера.
- Кнопок действия внутри уведомления на iOS нет. Поэтому уведомление несёт только заголовок и текст, а «Беру» и «Выполнено» мастер жмёт в приложении: `notificationclick` открывает приложение на экране нужного объекта по `data.deep_link`. На Android кнопки действия в уведомлении добавляем поверх этого, как улучшение, не как основной путь.
- Разработчики сообщают о случаях, когда доставка веб-пушей на iOS работает, а затем прекращается. Считаем пуш ненадёжным каналом: истина всегда в WS-состоянии и в счётчике задач, пуш только ускоряет реакцию. Воркер пишет статус каждой отправки в `push_deliveries`, экран настроек показывает «последний пуш доставлен в ...», чтобы обрыв канала был виден.
- Safari чистит данные сайта после長 длительного простоя. Сессия восстанавливается повторным входом по коду, поэтому код заведения показываем в настройках, а экран входа держим в precache.

### Payload

Сервер шифрует и отправляет:

```json
{
  "title": "Стол 15",
  "body": "Стряхните угли",
  "tag": "event-<event_id>",
  "renotify": true,
  "data": {
    "event_id": "uuid", "hookah_id": "uuid", "object_id": "uuid", "hall_id": "uuid",
    "kind": "shake", "due_at": "...", "deep_link": "/hall/<hall_id>/object/<object_id>"
  },
  "actions": [ { "action": "claim", "title": "Беру" }, { "action": "confirm", "title": "Выполнено" } ]
}
```

`tag` держит одно уведомление на событие: повтор заменяет предыдущее, а не плодит стопку. `actions` игнорируются на iOS и работают на Android.

Правила отправки:

- Дедупликация — unique `(service_event_id, subscription_id, attempt)`. Повторный тик планировщика не отправит второй пуш.
- Повтор, пока событие не подтверждено: раз в `push_repeat_sec`, максимум `push_max_attempts` попыток. Подтверждение или переход в `missed` останавливает повторы.
- Ответ push-сервиса 404 или 410 → `status = 'expired'`, подписка помечается `expired_at` и больше не используется.
- Ответ 429 или 5xx → `status = 'failed'`, повтор через 5, 15, 45 секунд, потом сдача.
- Мастеру, который сам подтвердил задачу, повторы не идут.

Ключи VAPID держим в env, публичный отдаём эндпоинтом `/push/vapid-key`. В dev и тестах провайдер `fake`, он пишет в `push_deliveries` и в лог, реальные ключи не нужны.

Уточнение v3: заголовок уведомления — «Стол <label>» для стола, «Барное место <label>» для барного места. Тестовый пуш `api pushtest` ведёт `deep_link` на `/settings/profile`: экранов зала до слайса 3 нет.

Уточнения v7:

- Повторы раз в `push_repeat_sec` и повторы доставки после 429 и 5xx описаны в разделе 7 v7.
- Пуш события `expire` несёт в `actions` только `{ "action": "claim", "title": "Беру" }`: такое событие не подтверждается (раздел 7 v7).
- Приложение открыто. Service worker на `push` ищет окна приложения с `visibilityState = 'visible'`. Нашёл: показывает уведомление с `silent: true`, сразу закрывает его по `tag` и отправляет этим окнам сообщение `{type: 'push', payload}`. Пропустить показ нельзя: Safari отзывает подписку после пушей без уведомления, Chrome показывает вместо него своё.
- Баннер. Маршрут зала поднимает баннер на `service.due` своего зала и на сообщение service worker о пуше любого зала, пока документ видим. Одно событие даёт не больше одного баннера за 30 секунд: `service.due` и пуш первого раунда сливаются в один, повтор через `push_repeat_sec` даёт новый. Баннер собран из `Toast` над таб-баром: «Стол 15 · Стряхните угли», тон `yellow`, у `expire` `red`, кнопка «Открыть» ведёт на шит объекта по `deep_link`.
- Звук `public/sounds/task.wav` играет вместе с баннером. Первый жест мастера в сессии разблокирует звук, до него баннер идёт без звука.
- Кнопки Android. `notificationclick` с `action` `claim` или `confirm` закрывает уведомление, берёт access-токен через `POST /auth/refresh` по cookie `hk_rt` и вызывает `POST /service-events/{event_id}/claim` или `confirm`. Токен живёт только в памяти обработчика. Обновление токена в service worker и на странице идёт под одной блокировкой Web Locks `hk-refresh`, поэтому ротация cookie не завершит сессию открытой вкладки. Где Web Locks нет, обновление идёт без блокировки. Любая неудача (нет сети, 401, 403, 409) открывает приложение по `deep_link`, как тап по телу уведомления.
- Время получения. Service worker на каждый `push` пишет время устройства в Cache Storage `hk-push` под ключом `/last-received`. Профиль показывает его в серверном времени через текущий offset часов. На сервер оно не уходит.
- Бейдж. Service worker на `push`, `notificationclick` и `notificationclose` ставит число показанных уведомлений. Открытый маршрут зала ставит число задач зала, как счётчик таб-бара.
- Уборка. Маршрут зала закрывает уведомления своего зала, чьё событие в сторе уже не `due` и не `pending` или чей кальян пропал из стора. Так гаснет уведомление задачи, которую подтвердил другой мастер: убрать его на закрытом приложении сервер не может.

Уточнения v12, слайс 7 «Надёжность смены на телефоне»:

- **Баннер на любом экране (T9).** Слушатель сообщения `{type: 'push', payload}`, звук и бейдж смонтированы в корневом layout-роуте приложения, а не внутри маршрута зала: пуш, полученный пока открыт профиль, план, персонал или планировка, поднимает тот же баннер и звук, что на экране зала, и ведёт на шит объекта через `deep_link` независимо от текущего маршрута. Правило показа и закрытия уведомления service worker'ом (видимое окно → `silent: true`, закрыть по `tag`, разослать сообщение) не меняется: `visibleWindows()` и сейчас не различает маршрут окна.
- **Тап по уведомлению без перезагрузки (T15), заменяет способ открытия окна из правила `notificationclick`.** Для существующего окна приложения сервис-воркер первым делом шлёт `postMessage({type: 'navigate', url})` и зовёт `focus()`: страница переходит через роутер без перезагрузки документа, токен в памяти и состояние стора остаются. `WindowClient.navigate(url)` остаётся запасным путём на случай, если у окна нет контроллера этой версии service worker'а или `postMessage` бросил исключение. Новое окно, когда ни одно не найдено, открывается как раньше, через `clients.openWindow(url)`.
- **Подписка переживает фон (T11).** На каждом возврате из фона (`visibilitychange` → `visible`), не чаще раза в 10 минут, клиент без жеста повторяет `enablePush({prompt: false})`: `POST /push/subscriptions` идемпотентен по `endpoint` (раздел 8 v4), повтор того же `endpoint` ничего не портит. Обработчик `pushsubscriptionchange` в `sw.ts` на отзыв подписки браузером подписывается заново тем же путём и сохраняет новую подписку, без участия мастера, где браузер это позволяет. Бар зала показывает чип «Пуши выключены» тоном `yellow` под `AppBar`, тем же местом, где «Нет связи» (раздел 12 v8), когда разрешение не выдано или `GET /push/subscriptions/current` отвечает `subscribed: false`; баннер «Нет связи» и этот чип не показываются одновременно — без связи неизвестно, актуальна ли подписка, баннер связи важнее.
- **Сигнал в шумном зале (P6).** Баннер держится до тапа мастера, не 8 секунд; второе событие, пока баннер открыт, не выталкивает его вторым тостом, а меняет текст на «‹исходный текст› · ещё N»: число задач, которые баннер не показал по отдельности. На Android баннер сопровождается `navigator.vibrate` через обёртку `src/push/vibration.ts` с проверкой наличия API. Режим «Станция»: переключатель в `/settings/profile`, значение живёт только в `localStorage` этого устройства, на сервер не уходит и не синхронизируется с другими устройствами того же мастера, по умолчанию выключен. Включённый режим держит экран через Wake Lock API (обёртка `src/push/wakelock.ts`, с проверкой наличия, отпускает блокировку при уходе в фон и берёт заново при возврате) и укрупняет «Беру» и «Выполнено» на карточке и в шите.

---

## 11. Общие типы

Go-структуры в `internal/domain` и TS-типы в `src/api/types.ts` описывают одно и то же. Имена полей в JSON — `snake_case`, в TS — тоже `snake_case`, без конвертации на границе.

```ts
export type Role = 'owner' | 'admin' | 'master';
export type Theme = 'dark' | 'light';
export type ObjectKind = 'table' | 'bar_seat' | 'partition';
export type Shape = 'rect' | 'circle';
export type TableStatus = 'free' | 'green' | 'yellow' | 'red';
export type HookahState = 'active' | 'expired' | 'finished';
export type EventKind = 'check' | 'shake' | 'replace' | 'bowl' | 'expire' | 'custom';
export type EventState = 'pending' | 'due' | 'confirmed' | 'missed' | 'cancelled';
export type FinishReason = 'guest_left' | 'replaced' | 'mistake' | 'shift_end';

export type PlanStep = {
  kind: EventKind;
  title: string;
  offset_sec: number;
  repeat_every_sec?: number;
};

export type Plan = {
  version: number;
  steps: PlanStep[];
  warn_before_sec: number;
  grace_sec: number;
  missed_after_sec: number;
  push_repeat_sec: number;
  push_max_attempts: number;
};

export type HallObject = {
  id: string; hall_id: string; kind: ObjectKind; label: string; shape: Shape;
  x: number; y: number; w: number; h: number; rotation: number; seats: number;
};

export type ServiceEvent = {
  id: string; hookah_id: string; seq: number; kind: EventKind; title: string;
  due_at: string; state: EventState;
  claimed_by: string | null; claimed_by_name: string | null; claimed_at: string | null;
  confirmed_by: string | null; confirmed_by_name: string | null; confirmed_at: string | null;
  confirmed_early: boolean;
};

export type Hookah = {
  id: string; object_id: string; hall_id: string; state: HookahState;
  started_at: string; expires_at: string; finished_at: string | null;
  started_by: string; started_by_name: string;
  status: TableStatus;
  events: ServiceEvent[];
};
```

Типы v3:

```ts
export type Staff = {
  id: string; venue_id: string; display_name: string;
  role: Role; theme: Theme; blocked: boolean;
};

export type Venue = {
  id: string; name: string; join_code: string; timezone: string;
};

export type Hall = {
  id: string; venue_id: string; name: string;
  field_w: number; field_h: number; sort_order: number;
};

// GET /me
export type Me = { staff: Staff; venue: Venue; halls: Hall[] };

// GET /halls/{hall_id}/state и data события state.snapshot
export type HallState = {
  server_time: string;
  hall: Hall;
  plan: Plan;
  objects: HallObject[];   // без архивных, перегородки входят
  hookahs: Hookah[];       // только active и expired, events полные
  staff_online: { id: string; display_name: string }[];
};
```

`join_code` видят все роли: раздел 10 требует показывать код в настройках для повторного входа. `blocked` равен `blocked_at is not null`.

Типы v4:

```ts
// POST /auth/register, POST /auth/login
export type AccountSession = { access_token: string; venue: Venue };

// POST /join
export type JoinSession = { access_token: string; venue: Venue; halls: Hall[] };

// POST /auth/refresh
export type AccessToken = { access_token: string };

// POST /push/subscriptions; DELETE берёт только endpoint
export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  standalone: boolean;
};

// POST /venues/current/rotate-code
export type JoinCode = { join_code: string };
```

Примеры ответов лежат в `/contracts/fixtures/auth.json`, контрактный тест сверяет с ним живые ответы сервера и декодеры клиента.

Типы v5:

```ts
// POST /halls; PATCH /halls/{hall_id} берёт любые из полей
export type HallInput = { name: string; field_w: number; field_h: number; sort_order: number };

// POST /halls/{hall_id}/objects
export type ObjectInput = {
  kind: ObjectKind; label: string; shape: Shape;
  x: number; y: number; w: number; h: number; rotation: number; seats: number;
};

// PATCH /objects/{object_id}: kind после создания не меняется
export type ObjectPatch = Partial<Omit<ObjectInput, 'kind'>>;

// PUT /halls/{hall_id}/layout
export type ObjectGeometry = { id: string; x: number; y: number; w: number; h: number; rotation: number };
export type LayoutInput = { objects: ObjectGeometry[] };

// data события layout.updated
export type LayoutUpdated = { hall_id: string; hall: Hall; objects: HallObject[] };
```

Ответы планировки — `Hall`, `HallObject` и `HallObject[]`. Примеры лежат в `/contracts/fixtures/layout.json`, контрактный тест сверяет с ним ответы сервера и декодеры клиента.

Типы v6:

```ts
// Hookah из v2 получает пороги статуса из своего plan_snapshot
export type Hookah = {
  id: string; object_id: string; hall_id: string; state: HookahState;
  started_at: string; expires_at: string; finished_at: string | null;
  started_by: string; started_by_name: string;
  status: TableStatus;
  warn_before_sec: number; grace_sec: number;
  events: ServiceEvent[];
};

// POST /hookahs/{hookah_id}/transfer
export type TransferInput = { to_object_id: string };

// POST /hookahs/{hookah_id}/finish
export type FinishInput = { reason: FinishReason };
```

Ответы кальянов — `Hookah`. Примеры лежат в `/contracts/fixtures/hookah.json`, контрактный тест сверяет с ним ответы сервера и декодеры клиента. Примеры `state.snapshot` и `hookah.started` в `ws_events.json` получают новые поля.

Типы v7:

```ts
// GET /push/subscriptions/current
export type PushState = { subscribed: boolean; last_sent_at: string | null };
```

`claim` и `confirm` отвечают `ServiceEvent`, примеры лежат в `/contracts/fixtures/service_event.json`. Payload пуша и пример `PushState` лежат в `/contracts/fixtures/push.json`. Контрактные тесты сверяют с ними ответы сервера, payload воркера и декодеры клиента.

Типы v8:

```ts
// PATCH /staff/{staff_id}: роль owner не выдаётся
export type StaffPatch = { role?: 'master' | 'admin' | null; blocked?: boolean | null };

// details ошибки plan_invalid
export type PlanInvalidReason =
  | 'steps_count' | 'step_kind_invalid' | 'step_title_length' | 'step_offset_range' | 'step_repeat_range'
  | 'expire_missing' | 'expire_duplicate' | 'expire_repeat' | 'expire_not_last'
  | 'grace_range' | 'warn_before_range' | 'missed_after_range' | 'push_repeat_range' | 'push_attempts_range';
export type PlanInvalidDetails = { reason: PlanInvalidReason; field: string };
```

`GET` и `PUT /venues/current/service-plan` отвечают `Plan`, `GET /venues/current/staff` отвечает `Staff[]`, `PATCH /staff/{staff_id}` отвечает `Staff`. Примеры ответов и тело `plan_invalid` лежат в `/contracts/fixtures/settings.json`, контрактный тест сверяет с ним ответы сервера и декодеры клиента.

Типы v13:

```ts
export type Shift = { id: string; staff_id: string; started_at: string; ended_at: string | null; ended_by: string | null };

// PATCH /staff/{staff_id}: display_name по правилам POST /join
export type StaffPatch = { role?: 'master' | 'admin' | null; blocked?: boolean | null; display_name?: string | null };

// POST /staff/{staff_id}/merge
export type MergeInput = { into_staff_id: string };

// GET /staff/{staff_id}/sessions
export type StaffSession = { id: string; user_agent: string | null; created_at: string; last_seen_at: string };

// POST /objects/{object_id}/hookah
export type StartHookahInput = { started_offset_sec?: number };

// Staff из раздела 3 получает признаки подтверждения, объединения и текущей смены (P10, P2)
export type Staff = {
  id: string; venue_id: string; display_name: string;
  role: Role; theme: Theme; blocked: boolean;
  confirmed: boolean; merged_into: string | null; merged_into_name: string | null;
  on_shift: boolean; shift_started_at: string | null;
};

// Hookah из v6 получает сдвиг запуска (P8)
export type Hookah = {
  id: string; object_id: string; hall_id: string; state: HookahState;
  started_at: string; expires_at: string; finished_at: string | null;
  started_by: string; started_by_name: string; started_offset_sec: number;
  status: TableStatus;
  warn_before_sec: number; grace_sec: number;
  events: ServiceEvent[];
};

// Plan из раздела 7 получает порог эскалации (P3, P4)
export type Plan = {
  version: number;
  steps: PlanStep[];
  warn_before_sec: number;
  grace_sec: number;
  missed_after_sec: number;
  escalate_after_sec: number;
  push_repeat_sec: number;
  push_max_attempts: number;
};

export type PlanInvalidReason =
  | 'steps_count' | 'step_kind_invalid' | 'step_title_length' | 'step_offset_range' | 'step_repeat_range'
  | 'expire_missing' | 'expire_duplicate' | 'expire_repeat' | 'expire_not_last'
  | 'grace_range' | 'warn_before_range' | 'missed_after_range' | 'push_repeat_range' | 'push_attempts_range'
  | 'escalate_after_range';
```

Примеры ответов обновляют `/contracts/fixtures/settings.json`, `hookah.json` и `service_event.json`; `Shift` и `StaffSession` получают свою фикстуру `staff.json`.

Правило: поле появляется сначала здесь и в разделе 6, потом в коде. Сессия, которой не хватает поля, останавливается и выдаёт `CONTRACT GAP`.

---

## 12. Дизайн-система «Дым»

Выбранное направление: **«Дым»** — холодный графит, тонкие линии, индиго-акцент. Самое спокойное и самое плотное по информации из четырёх. Макет: https://claude.ai/artifact/GQkw24zd8nXwvojDZBkMuU

Макет — приближение для выбора направления, не пиксельный эталон. Из него берём палитру, шрифты, радиусы, состав экранов и раскладку. Расхождение реализации и макета по мелочам допустимо, расхождение по составу экранов и по цветам статусов — нет.

### Токены

Определяются один раз в `src/ui/tokens.css` как CSS-переменные на `:root`, светлая тема — через `:root[data-theme="light"]`. Тёмная по умолчанию, светлая включается выбором в профиле (`staff.theme`, поле `PATCH /me`). `prefers-color-scheme` учитывается только пока мастер не выбрал тему сам.

Тёмная тема:

```
--bg      #0B0D12   фон приложения
--surf    #12151C   карточка, бар, таб-бар
--surf2   #191D27   вторичная поверхность, кнопка sec
--line    #262B38   границы и разделители
--tx      #EEF1F7   основной текст
--mu      #8C95A8   второстепенный текст, иконки
--ac      #8B9BFF   акцент, активные элементы
--acink   #0B0D12   текст на акценте
--gr      #4FD1A5   статус «идёт»
--ye      #F2C94C   статус «скоро»
--re      #FF6B81   статус «просрочен», опасное действие
--reink   #12040A   текст на красном
--field   #090B0F   поле карты зала
--wall    #3A4256   перегородки на карте
--tfree   #12151C   заливка свободного объекта
--tline   #303749   контур свободного объекта
```

Светлая тема:

```
--bg #F4F5F9   --surf #FFFFFF   --surf2 #EBEDF4   --line #DADEE8
--tx #14161C   --mu #5B6478     --ac #4353E0      --acink #FFFFFF
--gr #148F68   --ye #9C7200     --re #D0304F      --reink #FFFFFF
--field #FBFBFD --wall #B6BCCB  --tfree #FFFFFF   --tline #C7CCDA
```

Статусные цвета подобраны отдельно для каждой темы: жёлтый и зелёный из тёмной темы на светлом фоне не читаются. Брать один набор на обе темы запрещено.

Форма и типографика:

```
--r   10px    радиус карточек, кнопок, карты
--rs   8px    радиус мелких элементов: иконочная кнопка, чип, степпер
--fu   'Onest'          интерфейс и заголовки, вес 400/500/600/700
--fm   'IBM Plex Mono'  все числа и таймеры, вес 500/600, font-variant-numeric: tabular-nums
```

Объект на карте в «Дыме» не залит статусным цветом: только контур цветом статуса на фоне `--field`. Заливка со статусной прозрачностью — признак других направлений, здесь она равна нулю.

Токены v3, значения из CSS макета. Одинаковы для обеих тем, кроме `--scrim`:

```
--sp1 2px   --sp2 4px   --sp3 6px   --sp4 8px   --sp5 10px
--sp6 12px  --sp7 14px  --sp8 16px  --sp9 18px  --sp10 24px     отступы
--fs10 10px --fs11 11px --fs12 12px --fs13 13px --fs14 14px --fs15 15px
--fs16 16px --fs17 17px --fs18 18px --fs20 20px --fs44 44px     кегли
--lh 1.25                                                       межстрочный
--rp 999px          радиус пилюли: бейдж, чип, счётчик таб-бара
--h-lg 52px  --h-md 46px  --h-sm 38px                           высота кнопок lg, md, sm
--ib 44px           иконочная кнопка
--tabbar 64px  --cnt 18px                                       таб-бар и счётчик задач
--task-w 236px  --task-h 112px                                  карточка задачи
--ring 196px  --ring-w 12px                                     кольцо таймера
--label-min 12px    минимальная подпись объекта на карте
--target 44px       минимальная цель касания
--scrim   тёмная rgb(0 0 0 / 0.6), светлая rgb(20 22 28 / 0.32)  подложка шита и диалога
```

Оттенки поверх статуса (фон бейджа, выделение инструмента) смешиваются из токенов через `color-mix`, новых цветов не вводят.

Размеры, обязательные к соблюдению:

```
кнопка основная      52px высота, шрифт 16/700
кнопка md            46px, 15/700
кнопка sm            38px, 14/700, радиус --rs
иконочная кнопка     44×44
таб-бар              64px, счётчик задач — круг 18px цветом --re
карточка задачи      236×112 в горизонтальной полосе
кольцо таймера       196px, толщина обводки 12
подпись объекта      не меньше 12px при любом масштабе карты
минимальная цель     44px
```

### Компоненты

Собираются до начала фич, лежат в `src/ui`, рендерятся в служебном роуте `/kitchen-sink`.

| Компонент | Пропсы |
|---|---|
| `Screen` | `children, footer?, scroll?` |
| `AppBar` | `title, subtitle?, left?, right?, badge?` |
| `Button` | `title, onClick, variant: pri\|sec\|dan\|ghost\|gdan, size: lg\|md\|sm, loading?, disabled?, icon?` |
| `IconButton` | `icon, onClick, active?, accent?, ariaLabel` |
| `Badge` | `title, tone: neutral\|green\|yellow\|red\|accent, icon?` |
| `Chip` | `title, icon?, warn?` (поверх карты: масштаб, подсказка, предупреждение) |
| `Card` | `children, tone?: TableStatus, onClick?` |
| `TaskCard` | `objectLabel, title, timeText, tone, claimedBy?, onClaim?` (карточка в полосе «Требуют внимания») |
| `TaskRow` | `objectLabel, title, timeText, tone, right?` (строка в списке задач и в таймлайне стола) |
| `Stat` | `value, label, tone?` (занято, скоро, просрочено) |
| `Ring` | `progress, centerText, centerHint, tone` |
| `Countdown` | `target, from?, mode: up\|down, tone?` |
| `HallMap` | `objects, statuses, fieldW, fieldH, fit?, onObjectTap, editable?, onObjectMove?, selectedId?, warnIds?` |
| `MiniMap` | `objects, fieldW, fieldH, viewport` |
| `ObjectShape` | `object, status, badge?, selected?` (внутренний для `HallMap`) |
| `SegmentedControl` | `options, value, onChange` |
| `Stepper` | `label, value, min, max, step, onChange` |
| `Slider` | `value, min, max, step, ticks?, onChange` (поворот с шагом 15 градусов) |
| `Input` | `value, onChange, label?, error?, inputMode?` |
| `CodeInput` | `length: 4, value, onChange` |
| `Sheet` | `open, onClose, title, children, footer?` |
| `ConfirmDialog` | `open, title, message, confirmTitle, onConfirm, onCancel, destructive?` |
| `Toast` | `message, tone, actionTitle?, onAction?` |
| `EmptyState` | `icon, title, message, actionTitle?, onAction?` |
| `Spinner` | `size?` |
| `TabBar` | `items: [{icon, title, badge?}], value, onChange` |

Уточнение v3 к таблице: `HallMap` дополнительно принимает `onViewportChange?: (viewport: {x, y, w, h}) => void`, видимую область в единицах поля. `MiniMap.viewport` имеет тот же тип. Без этого родитель не может нарисовать рамку мини-карты и чип масштаба. `ObjectShape` получает масштаб и признак пересечения через контекст `HallMap`, его публичные пропсы не меняются. `Countdown.target` и `Countdown.from` — ISO-строки времени из API. Режим `down` показывает остаток до `target`, после дедлайна со знаком «+». Режим `up` показывает прошедшее время от `from`, а без `from` от `target`.

Иконки — один набор штрихового SVG 24×24, толщина 2, `currentColor`, в `src/ui/icons.tsx`. Набор из макета: check, close, plus, minus, back, flame, clock, alert, hand, swap, stop, settings, user, grid, list, trash, undo, redo, copy, cursor, wall, bar, circle, square, rect, pinch, save, wifi, door. Иконочные библиотеки не подключаем.

Набор иконок v13 пополняет `edit`, карандаш: `IconButton` «Переименовать» персонала (раздел 7 v13, P10).

Уточнения v4: `Input` дополнительно принимает `type?: text|email|password`, `autoComplete?` и `maxLength?`: без них поле пароля показывает символы, а менеджер паролей не узнаёт форму входа. Набор иконок пополняет `share`, квадрат со стрелкой вверх, как системная кнопка «Поделиться» на iOS: инструкция установки показывает её в тексте шага.

Дополнения v5 к компонентам:

| Компонент | Пропсы |
|---|---|
| `ToolButton` | `icon, title, onClick, active?, danger?, disabled?` (инструмент панели редактора: иконка над подписью) |

- `IconButton` принимает `disabled?`: отмена и повтор редактора недоступны, пока шагов нет.
- `SegmentedControl` принимает `stacked?`: иконка над подписью, варианты делят ширину поровну. Так выбор формы помещается в инспектор, как в макете.
- `HallMap` принимает `onObjectResize?: (id, rect: {x, y, w, h}) => void`, `onObjectRotate?: (id, rotation) => void` и `onBackgroundTap?: () => void`. Оба колбэка правки срабатывают один раз на отпускании, как `onObjectMove`. При `editable` и `selectedId` карта рисует рамку выбранного объекта с ручками размера на углах и ручкой поворота с подсказкой угла, область касания ручки не меньше `--target`. Ручка размера держит противоположный угол на месте, привязывает к сетке, держит `w` и `h` от 1 до 60 и объект внутри поля. Ручка поворота прилипает к шагу 15 градусов. Пока объект тянут, карта рисует направляющую, если край или центр объекта совпал с краем или центром другого.
- Токены размеров: `--rail 58px` (панель инструментов), `--tool 50px` (кнопка инструмента), `--insp 224px` (инспектор). Значения из макета, одинаковы для обеих тем.

Дополнения v6 к компонентам:

- `HallMap` принимает `badges?: Record<string, string>`: подпись под номером объекта по его `id`, карта передаёт её в `ObjectShape.badge`.
- `TaskCard` принимает `onClick?`: тап по карточке открывает объект, кнопка «Беру» внутри срабатывает отдельно и карточку не открывает.
- `TaskRow` принимает `onClick?`: вся строка становится одной целью касания.

Дополнения v12 к компонентам (P5):

- `TaskCard` принимает `claimedByMe?: boolean`, `onConfirm?: () => void` и `confirmDisabled?: boolean`. Когда задача взята текущим мастером (`claimedByMe`) и передан `onConfirm`, карточка вместо бейджа с именем показывает кнопку «Выполнено» (`onConfirm`, блокируется `confirmDisabled` на время своего запроса, как `claimDisabled` у «Беру»). `claimedBy` без `claimedByMe` или без `onConfirm` показывает бейдж с именем, как раньше: карточка «Дальше» и чужая задача не получают кнопку.
- `TaskRow.right` не меняется: задача, взятая текущим мастером, в списках получает кнопку «Выполнено» размера `sm` тем же слотом `right`, которым раньше шёл бейдж с именем — композиция стороны вызова (`TaskList`), а не новый проп.
- `Badge` принимает `onClick?: () => void` (T20): без него остаётся `<span>`, с ним становится `<button type="button">` той же формы — доступное имя дают видимые слова бейджа, отдельный `ariaLabel` не нужен. Плавающий бейдж обновления устроен так же: бейдж поверх экрана снаружи `AppBar`, не внутренний слот бара.
- `TaskCard` принимает `big?: boolean` (P6): Станция растит «Беру» и «Выполнено» с `sm` до `md`. Проп только переключает размер двух своих кнопок, композиция карточки не меняется.

Запрет: своя вёрстка кнопок и карточек внутри фичи, цвета и отступы литералами. Не хватает компонента — добавляешь его в `src/ui`, записываешь в эту таблицу, бампаешь версию ядра.

### Экраны

| Роут | Назначение |
|---|---|
| `/install` | инструкция установки на главный экран, определение браузера и standalone-режима |
| `/join` | ввод кода, имени, выбор зала |
| `/hall/:hallId` | главный экран, портрет: бар со статусом связи, полоса «Требуют внимания» из `TaskCard`, карта зала с мини-картой и масштабом, таб-бар «Зал» и «Задачи» со счётчиком |
| `/hall/:hallId` в альбоме | та же страница в landscape: поле зала целиком слева, справа три `Stat` и список задач `TaskRow`. Переключение по медиавыражению `(orientation: landscape)`, отдельного роута нет |
| `/hall/:hallId/tasks` | список всех задач зала по срочности |
| `/hall/:hallId/object/:objectId` | шит объекта: кольцо таймера с остатком, факты (старт, кто запустил), блок текущей задачи с «Беру» и «Выполнено», таймлайн задач (выполнено, следующая, позже), нижняя панель «Перенести» и «Завершить» |
| `/settings/layout` | редактор планировки в альбоме: панель инструментов слева (выбор, стол, бар, стена, дубль, удалить), карта с ручками размера и поворота, инспектор справа (форма, ширина, высота, поворот, места), мини-карта, предупреждение о пересечении |
| `/settings/plan` | редактор интервалов сервиса с предпросмотром расписания |
| `/settings/staff` | персонал, роли, блокировка, ротация кода |
| `/settings/profile` | имя, тема, состояние уведомлений, последний доставленный пуш |
| `/kitchen-sink` | проверка компонентов, исключён из production-сборки |

Экраны v3: в слайсе 0 эталонная вертикаль `GET /me` живёт на `/settings/profile` вместе с блоками уведомлений и связи, `/` ведёт туда же до слайса 1. `/kitchen-sink` на телефоне открывается через dev-сервер Vite в локальной сети. Экран «доступна новая версия» собран из `Sheet` и `Button`.

Экраны v4:

| Роут | Назначение |
|---|---|
| `/` | своего экрана нет: во вкладке ведёт на `/install`, без сессии на `/join`, с сессией на `/settings/profile`, пока слайс 3 не принёс `/hall/:hallId` |
| `/login` | вход владельца: email, пароль, ссылка на `/register` |
| `/register` | создание заведения: email, пароль, имя, название заведения, ссылка на `/login` |

- `/install` во вкладке показывает инструкцию под браузер: iPhone в Safari («Поделиться» → «На экран „Домой“»), iPhone в другом браузере (открыть ссылку в Safari), Android с событием `beforeinstallprompt` (кнопка «Установить»), Android без него (меню браузера → «Установить приложение»), прочие браузеры (установка из меню браузера). Под инструкцией объяснение: уведомления о кальянах приходят только в установленное приложение. Дальше экран не пускает. В standalone `/install` ведёт на `/`.
- `/join`, `/login`, `/register` и `/settings/profile` во вкладке ведут на `/install`. Только dev-сборка показывает на `/install` кнопку «Продолжить во вкладке» для работы с компьютера, в production её нет. Playwright эмулирует standalone подменой `matchMedia`.
- `/join` идёт в три шага на одном роуте: код в `CodeInput`, имя в `Input`, выбор зала карточками из ответа `POST /join`. Неверный код возвращает на первый шаг с текстом ошибки, `rate_limited` называет секунды ожидания. Тап по залу запрашивает разрешение на уведомления, если оно ещё не спрошено, подписывает устройство (`/push/vapid-key`, `POST /push/subscriptions`), запоминает зал в `localStorage` и ведёт на `/`. Отказ в разрешении вход не прерывает.
- Запуск с действующей cookie входит без экрана входа и повторяет подписку без жеста, если разрешение уже выдано: подписка привязывается к текущей сессии.
- `/settings/profile` требует сессии, без неё ведёт на `/join`. Дополнения v4: переключатель темы из `SegmentedControl` («Тёмная», «Светлая») и кнопка «Выйти». Блок связи подключается к выбранному залу, без выбора к первому.
- Тема: до входа и без сохранённого выбора действует `prefers-color-scheme`. Выбор в профиле применяется сразу, пишется в `localStorage` и уходит в `PATCH /me`, ошибка возвращает прежнюю тему. После `GET /me` тема из `staff.theme` побеждает локальную и сохраняется: новое устройство подхватывает выбор с прошлого. У сотрудника, который тему не выбирал, `staff.theme = dark`, поэтому после входа действует тёмная тема по умолчанию.

Экраны v5:

| Роут | Назначение |
|---|---|
| `/` | с сессией ведёт на `/hall/:hallId`: зал из `localStorage`, если он есть в `GET /me`, иначе первый. Без залов ведёт на `/settings/profile` |
| `/hall/:hallId` | в слайсе 2 только карта: бар со статусом связи, названием зала и заведения, кнопками «Планировка» (`owner`, `admin`) и «Профиль»; `HallMap` с pan и zoom, `MiniMap`, чип масштаба. Статус объекта берётся из `Hookah.status` снапшота: `HallState` не несёт `plan_snapshot`, без которого `src/domain/status.ts` не считает. Пересчёт между сообщениями добавляет слайс 3. Тап по объекту ничего не делает. Полосу задач, таб-бар, альбомную раскладку и шит объекта добавляет слайс 3 |

- `/hall/:hallId` запоминает зал в `localStorage`. Подписка, отвергнутая с `not_found`, показывает `EmptyState` со ссылкой на `/`.
- `/settings/profile` получает кнопку «Назад» на `/` и кнопку «Планировка» для `owner` и `admin`.
- `/settings/layout` открывают `owner` и `admin`, мастер видит `EmptyState` с объяснением. Редактор работает в альбоме, в портрете экран просит повернуть телефон. Зал берётся из `localStorage`, иначе первый; без залов экран предлагает создать зал.
- Бар редактора: назад, «Планировка», подзаголовок «<зал> · <W>×<H>», бейдж «N правок», бейдж масштаба, отмена, повтор, «Залы», «Сохранить». На карте чипы «Двумя пальцами: масштаб и сдвиг» и предупреждение о пересечении, справа внизу `MiniMap`.
- Черновик. Все правки, включая создание, удаление, номер, форму и места, копятся локально с отменой и повтором. «N правок» — число объектов, которые черновик добавляет, меняет или удаляет. Правки лежат поверх серверных объектов, а не копией: чужое сохранение в другом объекте черновик не откатывает. «Сохранить» отправляет по порядку `DELETE` удалённых, `PATCH` номера, формы и мест, `POST` новых и один `PUT /layout` с геометрией всех изменённых существующих объектов. Первая ошибка останавливает отправку: отправленное остаётся на сервере, остальное в черновике, тост называет причину. Сохранение очищает историю отмены. Уход с экрана с непустым черновиком спрашивает подтверждение.
- Номер проверяется до отправки: пустой номер стола или барного места и повтор номера в зале блокируют «Сохранить» и подсвечиваются в инспекторе.
- Инструменты: «Выбор»; «Стол» — прямоугольник 8×6 на 4 места; «Бар» — барное место 16×8 на 1 место с номером «Б<n>»; «Стена» — перегородка 20×2; «Дубль» — копия выбранного со сдвигом на 2 единицы и следующим номером; «Удалить» — убирает выбранный объект, объект с живым кальяном не удаляется и показывает текст `table_busy`. Новый объект встаёт в центр видимой области. Следующий номер стола — наибольший числовой номер в зале плюс один, барного места — «Б» и следующее число.
- Инспектор: заголовок объекта, «Номер» (`Input`), «Форма» (`SegmentedControl`: «Круг», «Квадрат», «Прямоуг.»; квадрат — `rect` с `h = w`), «Ширина» и «Высота» (`Stepper` 1–60), «Поворот» (`Slider` 0–345 шагом 15 с подписью угла), «Места» (`Stepper` 0–30). У перегородки только ширина, высота и поворот. Без выбора инспектор подсказывает выбрать объект.
- Пересечения. Проверяются пары столов и барных мест, перегородки не участвуют. Касание краями не пересечение. Повёрнутые объекты сравниваются по контуру с поворотом, круг заменяется вписанным многоугольником. Чип называет первую пару и число остальных.
- Шит «Залы»: список залов с переходом, создание зала (имя, ширина и высота поля 40–400 шагом 10, `sort_order` следующий), правка текущего зала и удаление с подтверждением. Переход и удаление с непустым черновиком спрашивают подтверждение.

Экраны v6:

| Роут | Назначение |
|---|---|
| `/hall/:hallId` | портрет: бар из v5, подпись «Требуют внимания» и полоса `TaskCard` (без задач строка «Задач нет»), карта с подписями объектов, `MiniMap` и чипом масштаба, `TabBar` «Зал» и «Задачи» со счётчиком. Тап по столу или барному месту открывает шит объекта, тап по перегородке ничего не делает |
| `/hall/:hallId` в альбоме | бар с `SegmentedControl` «Зал» и «Задачи» вместо таб-бара; слева карта `fit` с чипом «Поле целиком», справа три `Stat` и список `TaskRow`: задачи, затем «Дальше» |
| `/hall/:hallId/tasks` | группы «Требуют внимания» и «Дальше» из `TaskRow`, `EmptyState` без задач, `TabBar` в портрете и `SegmentedControl` в альбоме. Тап по строке открывает шит объекта |
| `/hall/:hallId/object/:objectId` | шит поверх карты зала, состав ниже |

- Три роута вложены в один маршрут зала, он держит WS-соединение и стор. Переход между ними и поворот телефона не переподключают сокет и не теряют состояние. Портрет и альбом переключает `(orientation: landscape)` через `matchMedia`.
- Шит свободного стола или барного места: заголовок «Стол 15» или «Барное место Б1», слово «Свободен», число мест, кнопка «Запустить кальян». Перегородка и объект, которого нет среди объектов зала, закрывают шит и ведут на `/hall/:hallId`.
- Шит живого кальяна: заголовок с `Badge` статуса и словом; `Ring` с остатком до `expires_at` и заполнением по прошедшей доле жизни, после `expires_at` «+мм:сс» и подсказка «кальян отработал ресурс»; `Badge` «Старт ЧЧ:ММ» в часовом поясе заведения и «Запустил <имя>»; блок текущей задачи: первая задача объекта из списка задач с названием и временем, без «Беру» и «Выполнено» до слайса 4; таймлайн всех событий по `seq` из `TaskRow` со словом состояния («Выполнено ЧЧ:ММ», «Сейчас», «Пропущено», «через мм:сс»); нижняя панель «Перенести» и «Завершить».
- «Перенести» открывает шит со свободными столами и барными местами: сначала текущего зала из стора, затем остальных залов из `GET /halls/{id}/state`, кнопками с номером под названием зала. Тап переносит кальян, закрывает шит и остаётся в текущем зале.
- «Завершить» открывает шит причин: «Гость ушёл» (`guest_left`), «Замена» (`replaced`), «Ошибка запуска» (`mistake`), «Конец смены» (`shift_end`). «Замена» завершает кальян и сразу запускает новый на том же объекте с новым ключом.
- Ключ запуска. Клиент создаёт `Idempotency-Key` на нажатие «Запустить кальян» и повторяет запрос с тем же ключом после сетевой ошибки. Ответ сервера, успешный или с кодом ошибки, ключ сбрасывает.
- Ответ REST ложится в стор сразу, WS-событие приходит следом и даёт тот же результат. Ошибку показывает `Toast` с текстом из `ru.errors`, сетевую ошибку тост с «Повторить».
- Статусы, задачи, счётчики, кольцо и подписи пересчитываются на каждой секунде серверного времени.

Главный экран держит одно требование: мастер за 3 секунды видит, какие объекты требуют внимания. Жёлтые и красные поднимаются в полосу задач наверх, карта ниже.

Экраны v7. Новых компонентов нет: кнопки встают в существующие слоты `TaskCard.onClaim` и `TaskRow.right`.

- Полоса «Требуют внимания»: `TaskCard` задачи без взявшего показывает «Беру» (`onClaim`), взятой задачи `Badge` с именем мастера (`claimedBy`). Задача истёкшего кальяна берёт его событие `expire`.
- Списки задач `TaskRow` на `/hall/:hallId/tasks` и в альбоме показывают в `right` `Badge` с именем взявшего. Тап по строке по-прежнему открывает шит объекта.
- Шит живого кальяна: блок текущей задачи показывает название, время и под ними «Беру» или `Badge` с именем взявшего, и «Выполнено». У задачи истёкшего кальяна «Выполнено» нет, её закрывают «Завершить» или «Замена» из нижней панели.
- Таймлайн шита: у активного кальяна строка события, которое можно подтвердить, получает в `right` кнопку «Выполнено» размера `sm`. Это события в `due`, кроме `expire`, и ближайшее событие в `pending` каждого вида, кроме `expire`. Строка взятого события показывает имя взявшего. Строки истёкшего кальяна кнопок не получают.
- «Беру» и «Выполнено» блокируются на время своего запроса. Ответ ложится в стор сразу. Ошибку показывает `Toast` с текстом из `ru.errors`, сетевую ошибку тост с «Повторить». `event_not_actionable` на «Беру» показывает «Задача уже закрыта».
- Баннер о задаче по разделу 10 v7 показывается поверх любого экрана маршрута зала, шит объекта тоже.
- `/settings/profile`, блок уведомлений: к Push API, установке и разрешению добавляются «Подписка» («Активна» или «Нет» по `PushState.subscribed`), «Пуш отправлен» (`PushState.last_sent_at`) и «Пуш получен» (время из service worker этого устройства). Время показывается как «ДД.ММ ЧЧ:ММ» в часовом поясе заведения, без значения «Ещё не было». Кнопка «Подписаться» при выданном разрешении подписывает устройство через `POST /push/subscriptions` и обновляет блок. Подписка для `api pushtest` остаётся под кнопкой.

Дополнения v8 к компонентам:

- `AppBar` принимает `onTitleClick?: () => void`. С ним заголовок и подзаголовок становятся одной кнопкой с иконкой `chevron` справа от заголовка, цель касания не меньше `--target`. Без него бар прежний.
- `Stepper` принимает `error?: string`: текст под строкой с `role="alert"`, как у `Input`. Так причина `plan_invalid` встаёт под своё поле.
- `TaskCard` принимает `claimDisabled?: boolean`: «Беру» видна, но не нажимается, пока идёт запрос или нет связи.
- Набор иконок пополняет `chevron`, галочка вниз: заголовок бара открывает список.

Экраны v8:

| Роут | Назначение |
|---|---|
| `/hall/:hallId` | при двух и больше залах заведения название зала в баре открывает шит «Залы» (`onTitleClick`) |
| `/settings/plan` | редактор плана сервиса: шаги, пороги, предпросмотр первых 10 задач, «Сохранить» |
| `/settings/staff` | код заведения со сменой у владельца, список сотрудников с ролью и блокировкой |
| `/settings/profile` | плюс кнопки «План сервиса» и «Персонал» у `owner` и `admin` рядом с «Планировка» |

Шит «Залы» на маршруте зала:

- Список залов из `GET /me` по `sort_order`, по `Card` на зал: название, размер поля «160×100», у текущего `Badge` «Открыт». Открытие шита перечитывает `GET /me`, чтобы новый зал появился без перезапуска.
- Тап по другому залу закрывает шит, запоминает зал в `localStorage` и ведёт на `/hall/:hallId` нового зала. Маршрут зала не пересоздаёт соединение: сокет переподписывается на новую комнату (раздел 9 v8), стор заменяется её снапшотом.

`/settings/plan`:

- Открывают `owner` и `admin`, мастер видит `EmptyState` с объяснением, как в редакторе планировки. План приходит из `GET /venues/current/service-plan`, ошибка загрузки даёт `EmptyState` с «Повторить».
- Бар: «Назад», «План сервиса», подзаголовок с названием заведения, справа «Сохранить» (`Button` `pri` `sm`). Кнопка недоступна без правок, при ошибке черновика и без связи.
- Карточка «Шаги» перечисляет шаги в порядке списка. У шага: слово вида («Проверка», «Стряхнуть угли», «Замена углей», «Чаша», «Своя задача», «Конец кальяна» у `expire`), `IconButton` «Удалить» (у `expire` нет), `Input` «Текст уведомления», `Stepper` «Через, мин» от 1 до 1440. У шагов кроме `expire` ещё `SegmentedControl` «Один раз» и «Повторять», при повторе `Stepper` «Каждые, мин» от 2 до 1440. У `expire` `Stepper` называется «Ресурс кальяна, мин».
- «Добавить шаг» (`Button` `sec`) открывает шит видов: «Проверка», «Стряхнуть угли», «Замена углей», «Чаша», «Своя задача». Новый шаг встаёт в список перед `expire`, без повтора, с текстом по умолчанию из `ru.ts` (у «Своей задачи» пустым) и `offset_sec` на 300 меньше, чем у `expire`, но не меньше 60. При 12 шагах кнопка недоступна.
- Карточка «Пороги»: `Stepper` «Жёлтый заранее, с» (`warn_before_sec`, 0–300, шаг 30), «Красный после срока, с» (`grace_sec`, 30–900, шаг 30), «Пропущено после срока, мин» (`missed_after_sec`, 1–60), «Повтор пуша, с» (`push_repeat_sec`, 60–900, шаг 30), «Пушей на задачу» (`push_max_attempts`, 1–10).
- Минуты в черновике хранятся секундами: значение плана не на сетке минут показывается дробью и не округляется молча.
- Проверка. `validatePlan` черновика ставит текст причины под поле из `field`, причины `steps_count` и `expire_missing` под заголовок карточки «Шаги». Тот же путь у ответа `plan_invalid`. Прочие ошибки показывает `Toast` с текстом из `ru.errors`, сетевую ошибку `Toast` с «Повторить».
- Карточка «Первые 10 задач»: первые 10 событий `materializePlan` черновика по времени, строками `TaskRow`: в `objectLabel` время от старта «ч:мм», в `title` текст шага, без бейджа времени, тон `neutral`, у `expire` `red`. При ошибке черновика вместо строк подсказка «Исправьте ошибки, чтобы увидеть расписание».
- Сохранение отправляет `PUT`, ответ заменяет черновик, `Toast` говорит, что новые кальяны пойдут по новому плану, а запущенные доработают по старому. Уход с экрана с несохранёнными правками спрашивает `ConfirmDialog`.

`/settings/staff`:

- Открывают `owner` и `admin`, мастер видит `EmptyState` с объяснением. Список приходит из `GET /venues/current/staff`, ошибка загрузки даёт `EmptyState` с «Повторить».
- Бар: «Назад», «Персонал», подзаголовок с названием заведения.
- Карточка «Код заведения»: код крупно шрифтом `--fm`. У владельца `Button` «Сменить код» с `ConfirmDialog`: старый код перестаёт работать сразу, вошедшие остаются. Ответ обновляет код на экране и в `GET /me`.
- Карточка на сотрудника в порядке ответа: имя, `Badge` роли, `Badge` «Вы» у своей записи, `Badge` «Заблокирован» тоном `red` с иконкой `alert` у заблокированного.
- Действия по правилам раздела 7 v8 и только они: владелец видит у чужих сотрудников, кроме себя, `SegmentedControl` «Мастер» и «Администратор» и кнопку блокировки, администратор видит кнопку блокировки у мастеров. «Заблокировать» (`gdan` `sm`) спрашивает `ConfirmDialog`: приложение у сотрудника закроется сразу, войти по коду он не сможет. «Разблокировать» (`sec` `sm`) идёт без вопроса.
- Кнопки сотрудника блокируются на время его запроса, ответ заменяет запись в списке. Ошибку показывает `Toast` с текстом из `ru.errors`, сетевую ошибку `Toast` с «Повторить».

«Нет связи»:

- На маршруте зала связи нет, когда браузер сообщает `offline`, или когда у сокета зала 3 секунды подряд нет снапшота текущего соединения (статус не `open` или снапшот ещё не пришёл). Задержка в 3 секунды не даёт баннеру мигать на коротком переподключении. На экранах настроек связи нет, когда браузер сообщает `offline`.
- Баннер собран из `Toast` тоном `red` под баром, в потоке экрана, с текстом «Нет связи. Действия вернутся, когда появится сеть». Он есть на маршруте зала и на `/settings/layout`, `/settings/plan`, `/settings/staff`, `/settings/profile`.
- Пока связи нет, недоступны кнопки мутаций. На маршруте зала: «Запустить кальян», «Перенести» и цели переноса, «Завершить» и причины, «Беру» и «Выполнено» в полосе, списках и шите. На настройках: «Сохранить» плана и планировки, роль и блокировка сотрудника, «Сменить код».
- Связь вернулась: сокет переподключается и заменяет стор снапшотом (раздел 9), баннер уходит, кнопки снова доступны.
- Ни один экран не остаётся без состояния. Загрузка показывает `Spinner`, ошибка загрузки `EmptyState` с «Повторить», пустой список `EmptyState` или строку из `ru.ts`, ошибка мутации `Toast`.

Экраны v12, слайс 7 «Надёжность смены на телефоне»:

- **Цель касания объекта (P7).** `HallMap` даёт каждому объекту невидимую область касания не меньше `--target` (44px) независимо от его видимого размера на карте, тем же приёмом, что ручки редактора (раздел 12 v5, `HANDLE_HIT_PX`). Пересечение областей двух соседних мелких объектов решается в пользу объекта с ближайшим к точке касания центром. Стартовый масштаб остаётся обычным «вписать поле целиком» (×1): владелец решил не подбирать его по зоне с объектами — для мелкого зала это выглядело так, будто карта открывается заранее растянутой, а не просто с крупной целью касания.
- **Блок «Диагностика» (T32).** `/settings/profile` показывает `ConnectionPanel` (статус, офсет, `seq`, число онлайн, эхо) только `owner`, внутри подписанного блока «Диагностика» ниже остальных карточек профиля; `admin` и `master` блок не видят вовсе, не только кнопки в нём. Кнопка «Эхо» дополнительно скрыта в production-сборке (`import.meta.env.PROD`): WS-тип `echo` всё равно недоступен в prod (раздел 9 v11), кнопка без действия запутала бы owner больше, чем её отсутствие.
- **Обновление без модального окна посреди смены (T20), заменяет поведение `ready && !dismissed` раздела 12 v3.** Готовое обновление больше не всплывает само. На первом `visibilitychange` в `visible` после того, как `useUpdateStore.ready` стал `true`: нет открытого `Sheet` и нет запроса в полёте → `applyUpdate()` вызывается сам, без вопроса, тем же способом, что кнопка «Обновить» раньше. Иначе, пока шит открыт или запрос идёт, обновление ждёт: корневой layout-роут (раздел 10 v12) рисует маленький плавающий `Badge` тоном `accent` над таб-баром, поверх любого экрана, и только тап по нему открывает `Sheet` «Доступна новая версия» с прежними кнопками «Обновить» и «Позже». «Позже» прячет `Sheet`, бейдж остаётся, пока обновление не применится: повторная проверка обновления, пока прежнее ещё не применено, не плодит второй бейдж и не открывает `Sheet` сама.

Экраны v13, слайс 8 «Смены и ответственность». Новых компонентов нет, `Badge.onClick` (раздел 12 v12) и существующий набор покрывают весь слайс.

- **Порог эскалации (P3, P4).** `/settings/plan`, карточка «Пороги» получает шестой `Stepper` «Эскалация после покраснения, с» (`escalate_after_sec`, 30–3600, шаг 30), между «Красный после срока» и «Пропущено после срока»: план нельзя сохранить без него, значит владелец должен видеть и его.
- **Смена (P2).** `/hall/:hallId`, бар: для `master` и `admin` второй `Badge` в слоте `badge`, после бейджа связи. Смены нет: «Начать смену», тон `neutral`, иконка `door`, тап сразу зовёт `POST /shifts/start`. Смена идёт: «На смене с ЧЧ:ММ», тон `green`, иконка `check`, тап открывает `ConfirmDialog` и по подтверждению зовёт `POST /shifts/end`. Неподтверждённый сотрудник (ниже) видит на этом месте не бейдж смены, а бейдж «Ожидает подтверждения», тон `neutral`, без действия.
- **Пропущено (P3).** Тот же слот `badge` получает ещё один `Badge` «Пропущено N», тон `red`, иконка `alert`, когда у живых кальянов зала есть хотя бы одно событие в `missed`; считает чистая функция `src/domain/tasks.ts`, не сервер. `/hall/:hallId/tasks` и список альбома получают третью группу «Пропущено» из `TaskRow` тем же тоном, без `right`: строка информационная, тап по ней всё равно открывает шит кальяна.
- **Взятие снято (P4).** `service.unclaimed` убирает бейдж взявшего с `TaskCard` и `TaskRow` события, «Беру» возвращается, как если бы задачу никто не трогал.
- **Запуск задним числом (P8).** Шит свободного стола и барного места получает `SegmentedControl` «Сейчас» / «2 мин назад» / «5 мин назад» над кнопкой «Запустить кальян», значение по умолчанию «Сейчас». Выбор уходит в `started_offset_sec` тела запуска (0, 120, 300).
- **Неподтверждённый сотрудник (P10).** `me.staff.confirmed === false` прячет «Беру», «Выполнено», «Запустить кальян», «Перенести» и «Завершить» везде, где они стоят: зал виден, читается и обновляется по WS как обычно, действий нет. Бейдж смены заменяется бейджем «Ожидает подтверждения» (выше).
- **Персонал (P10, T6).** `/settings/staff` получает карточку «Ожидают подтверждения» перед списком сотрудников, по одной на неподтверждённого мастера, с `Button` «Подтвердить» (`sec`, `sm`). У каждого сотрудника в основном списке: `IconButton` «Переименовать» открывает `Sheet` с `Input` текущего имени и `Button` «Сохранить»; `Button` «Объединить» (`sec`, `sm`, только между мастерами) открывает `Sheet` со списком остальных мастеров заведения (`Card` на каждого) и `ConfirmDialog` после выбора; `Button` «Устройства» (`sec`, `sm`) открывает `Sheet` со списком сессий из `GET /staff/{id}/sessions` (`user_agent`, «Последний раз ЧЧ:ММ ДД.ММ») и `Button` «Завершить сессии» (`gdan`, `sm`) с `ConfirmDialog`. Объединённый сотрудник теряет эти кнопки и роль/блокировку, вместо `Badge` роли показывает `Badge` «Объединён с <имя>» тоном `neutral`.
- **Код заведения (T6).** `/settings/profile` у `role = 'master'` больше не показывает код заведения: поле приходит пустой строкой (раздел 8 v13), строка «Код заведения» карточки фактов для мастера не рендерится.
- **Выход (T6).** `session.ts` logout зовёт `src/push` очистить показанные уведомления и `navigator.clearAppBadge()` до того, как чистит стор и токен.

Экраны v14:

- **Чужая смена (P2).** `/settings/staff`: у сотрудника с открытой сменой `Badge` «На смене с ЧЧ:ММ», тон `green`, иконка `check`, и `Button` «Закрыть смену» (`sec`, `sm`) с `ConfirmDialog`, который зовёт `POST /staff/{staff_id}/shift/end`. В своей карточке кнопки нет: свою смену закрывают в баре зала.
- **Ожидают подтверждения (P10).** Объединённая запись в карточку «Ожидают подтверждения» не попадает.
- **Подсказки о коде (T6).** `/join` и `/settings/staff` говорят, что код знают владелец и администратор: мастер его в профиле больше не видит.

Экраны v15. Новых компонентов нет, правила ниже заменяют прежние для тех же мест.

- **Бар зала.** Название зала важнее бейджей и в портрете 390px видно целиком. Слот `badge` держит бейдж связи только пока статус сокета не `open`: слово «Онлайн» в баре не показывается, его видит `owner` в «Диагностике». Открытая смена: `Badge` «Смена ЧЧ:ММ», тон `green`, иконка `check`, тап открывает прежний `ConfirmDialog`. Бейджей «Начать смену» и «Ожидает подтверждения» в баре больше нет, их заменяют баннеры. «Пропущено N» в портрете стоит отдельной строкой под баром и баннером, в альбоме остаётся в слоте `badge`.
- **Баннеры под баром.** Одновременно виден один, собран из `Toast`, в потоке экрана. Порядок: «Нет связи», начало смены, «Доступно обновление», ожидание подтверждения, «Пуши выключены».
- **Начало смены (P2).** Подтверждённый `master` или `admin` без открытой смены видит «Смена не начата, уведомления не придут», тон `yellow`, кнопка «Начать смену» сразу зовёт `POST /shifts/start`. `owner` смен не ведёт и баннер не видит.
- **Ожидание подтверждения (P10).** Неподтверждённый сотрудник видит «Ожидает подтверждения» с пояснением, что действия откроет администратор, тон `neutral`, без кнопки.
- **Пуши выключены (T11).** Кнопка «Включить» зовёт `enablePush({prompt: true})` прямо из тапа. Подписка удалась: баннер уходит. Мастер закрыл системный вопрос без ответа: баннер остаётся. Любой другой исход, включая запрет в настройках, ведёт на `/settings/profile`, где карточка «Уведомления» объясняет причину.
- **«Беру» в списках (P4).** Задача группы «Требуют внимания», которую никто не взял, получает в `TaskRow.right` кнопку «Беру» (`ghost`, `sm`, иконка `hand`) на `/hall/:hallId/tasks` и в альбоме. Правила блокировки и ошибок те же, что в полосе. Неподтверждённый сотрудник кнопку не видит, в «Дальше» и «Пропущено» её нет.
- **Смена роли.** `SegmentedControl` роли на `/settings/staff` открывает `ConfirmDialog` с последствиями, `PATCH` уходит только после подтверждения.

### PWA-оболочка

`manifest.webmanifest`: `name` «Кальянный таймер», `short_name` «Кальян», `display: standalone`, `orientation: any`, `background_color` и `theme_color` из `--bg` тёмной темы, иконки 192, 512 и maskable 512, `id` и `start_url` `/`.

`index.html`: `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`, отступы под вырез через `env(safe-area-inset-*)`, `theme-color` для обеих тем через media-атрибут.

Service worker: precache оболочки, шрифтов, иконок и звука; `/api` — network-only (кэш состояния смысла не имеет); обработчики `push`, `notificationclick`, `notificationclose`; `skipWaiting` и `clients.claim` для мгновенного обновления; экран «доступна новая версия» с кнопкой перезагрузки.

Оболочка v8:

- Стартовые экраны iOS. `index.html` ссылается на `apple-touch-startup-image` для каждого размера экрана iPhone с 2017 года, в портрете и в альбоме, по медиавыражению `device-width`, `device-height`, `-webkit-device-pixel-ratio` и `orientation`. Картинки лежат в `public/splash/`: фон `--bg` тёмной темы, по центру огонь из иконки цветом `--ac`. Без них установленное приложение на iPhone стартует с белого экрана. Android собирает стартовый экран сам из `name`, `background_color` и иконки манифеста.
- `public/splash/` не входит в precache: iOS берёт картинку один раз при установке, а мегабайт картинок замедлил бы установку service worker в зале.
- Иконки не меняются.

---

## 13. Стратегия тестов

Тесты привязаны к слайсу и PR. Слайс мёрджится только с тестами.

Главное правило: **тесты выводятся из критериев приёмки задачи, не из реализации.** Тест кодирует контракт. Запрещено писать код, а потом тест, повторяющий то, что код делает, вместе с багами.

Обязательные типы на каждый слайс:

1. **Контрактные на стыках.** Payload WS-события и ответ эндпоинта сверяются с фикстурой из `/contracts/fixtures`. Фейковый `push.Sender` валидирует payload и падает на мусоре.
2. **Идемпотентность.** Каждый запрос планировщика и каждая мутация с `Idempotency-Key` прогоняются дважды с тем же входом, проверяется ровно один эффект.
3. **Путь ошибки.** Занятый объект, перегородка, завершённый кальян, гонка двух подтверждений, обрыв WS с разрывом `seq`, push-сервис вернул 410 и 429.
4. **Property-based на чистой логике** (`rapid` в Go): `MaterializePlan` даёт монотонные `due_at`, `seq` без дыр, `expire` последним, ни одного события после `expire` при любом валидном плане. `TableStatus` не выдаёт `free` при живом кальяне.
5. **Общие фикстуры.** Go-тест и Vitest-тест читают один JSON из `/contracts/fixtures`. Расхождение серверной и клиентской реализации статуса красит один и тот же тест в обоих проектах.

Уровни:

- Unit — весь `internal/domain` и `src/domain`, без БД и сети.
- Интеграционные — сервисы против эфемерного Postgres (`TEST_DATABASE_URL`), миграции применяются перед прогоном.
- API — `httptest` на хендлерах с реальным сервисом и БД, по одному happy path и всем кодам ошибок эндпоинта.
- WS — тест на хаб: подписка, снапшот, рассылка в комнату, разрыв `seq`, переполнение буфера.
- Клиент — редьюсер WS-событий (последовательность событий даёт ожидаемый стор), `status.ts`, `countdown.ts`, компоненты через `@testing-library/react` там, где логика не вынесена.
- Playwright — сценарии в реальном браузере: установка service worker, доставка пуша через CDP, открытие приложения по `notificationclick`, работа двух вкладок как двух мастеров (подтверждение в одной гасит задачу в другой), поведение при офлайне.

Специфику iOS автоматизировать нечем: Playwright гоняет Chromium и WebKit на десктопе, но не установленный на главный экран PWA. Поэтому в каждом слайсе есть ручной чек-лист, который прогоняешь на реальном iPhone и реальном Android.

---

## 14. Инфраструктура

### Конфиг

Один модуль `internal/config`, всё через env, дефолты для разработки. `.env.example` держит полный список:

```
APP_ENV=dev
HTTP_ADDR=:8080
PUBLIC_ORIGIN=https://timer.example.kz
DATABASE_URL=postgres://hookah:hookah@localhost:5432/hookah?sslmode=disable
JWT_SECRET=dev-secret-change-me
ACCESS_TTL=30m
REFRESH_TTL=2160h
COOKIE_DOMAIN=localhost
SCHEDULER_TICK=1s
PUSH_TICK=5s
PUSH_PROVIDER=fake
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:admin@example.kz
LOG_LEVEL=debug
```

Приложение падает на старте, если обязательная переменная пуста в `APP_ENV=prod`. При `PUSH_PROVIDER=webpush` ключи VAPID обязательны.

Дополнение v11: `CLEANUP_TICK` — интервал суточной уборки (раздел 7 v11), по умолчанию `24h`.

Дополнение v12:

```
PUSH_WORKERS=12
DB_POOL_SIZE=10
DB_STATEMENT_TIMEOUT=5s
DB_LOCK_TIMEOUT=2s
DB_IDLE_TX_TIMEOUT=30s
```

- `PUSH_WORKERS` — число горутин отправки push-воркера (раздел 7 v12, T12).
- `DB_POOL_SIZE` — максимум соединений пула приложения к Postgres (T13).
- `DB_STATEMENT_TIMEOUT`, `DB_LOCK_TIMEOUT`, `DB_IDLE_TX_TIMEOUT` — параметры соединения `statement_timeout`, `lock_timeout` и `idle_in_transaction_session_timeout` (T13): один зависший запрос или ожидание блокировки больше не держит мьютекс планировщика и мутации всех заведений бесконечно.

### Раздача

Caddy на одном домене:

```
timer.example.kz {
  handle /api/* { reverse_proxy api:8080 }
  handle /ws    { reverse_proxy api:8080 }
  handle { root * /srv/web; try_files {path} /index.html; file_server }
  header /sw.js Cache-Control "no-cache"
  header /index.html Cache-Control "no-cache"
  header /assets/* Cache-Control "public, max-age=31536000, immutable"
}
```

`sw.js` и `index.html` без кэша, иначе мастера останутся на старой версии. Хэшированные ассеты кэшируются навсегда.

Уточнения v3:

- Caddy ставит `Cache-Control: no-cache` на все пути, кроме `/assets/*`. `try_files` отдаёт `index.html` по любому пути SPA, а матчер `/index.html` из примера выше глубокие ссылки не покрывает. `/healthz` проксируется на api.
- Service worker не обрабатывает `/api` (network-only), как требуют раздел 12 и `CLAUDE.md`. Network-first из раздела 3 не применяется.
- До слайса 1 доступ к `/me` и WS даёт dev-токен. `make token` вызывает `api devtoken`, та выпускает JWT мастеру из сида и отказывает при `APP_ENV=prod`. Клиент читает переменную `VITE_DEV_ACCESS_TOKEN` только в dev-сборке Vite.
- `api pushtest` отправляет тестовый пуш на подписку из JSON (`PushSubscription.toJSON()`) через текущий `PUSH_PROVIDER`. Реальная доставка требует `PUSH_PROVIDER=webpush` и ключей VAPID и идёт только с тестового VPS.
- `docker-compose.yml` читает `POSTGRES_PASSWORD` (по умолчанию `hookah` для локальной машины), на VPS пароль задаётся в `.env`. Переменная нужна только compose, приложение её не читает.
- Caddy монтирует `./web` в `/srv/site` и раздаёт `/srv/site/dist`: деплой подменяет `dist` одним переименованием, а bind mount самого `dist` продолжал бы смотреть в старый каталог.

Уточнения v4:

- Вход работает через `/join` и `/login`, клиент больше не читает `VITE_DEV_ACCESS_TOKEN`. `api devtoken` остаётся для запросов к API из терминала, `make token` печатает токен.
- Playwright при заданном `E2E_DATABASE_URL` поднимает API на `:8090`: миграции, `seed -reset`, `serve` с `APP_ENV=test`. `vite preview` проксирует туда `/api` по переменной `API_ORIGIN`. В CI переменная обязательна, job `web` получает Postgres и Go. `make e2e` создаёт базу `hookah_e2e` в Postgres из compose.

Уточнения v7:

- `VAPID_SUBJECT` принимает `mailto:<email>` или `https://` URL, пример в `.env.example` остаётся `mailto:admin@example.kz`. При `PUSH_PROVIDER=webpush` другая форма валит приложение на старте. Sender передаёт адрес в `webpush-go` без `mailto:`: библиотека v1.4 сама дописывает `mailto:` ко всему, что не начинается с `https:`, и `mailto:mailto:…` Apple отвергает.

Уточнения v10:

- `TRUSTED_PROXY`: IP или имя хоста прокси, чьему `X-Forwarded-For` верит api (раздел 8 v10). По умолчанию пусто, в `.env.example` пусто. `docker-compose.yml` задаёт api значение `caddy`.
- `ADDR_LIMITS`: `on` по умолчанию, `off` выключает лимиты по адресу клиента (раздел 7 v10). `off` при `APP_ENV=prod` валит приложение на старте. Playwright запускает api с `off`: все его запросы приходят с одного адреса через прокси `vite preview`, а владелец входит почти в каждом спеке. Лимиты по адресу проверяют Go API-тесты.

Уточнения v11:

- Блок `handle /ws` убран: WS живёт на `/api/v1/ws` и уже проксируется блоком `/api/*`, отдельный блок ни разу не совпадал с запросом.
- Заголовки безопасности на каждый ответ: `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `Content-Security-Policy: default-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`. `connect-src 'self'` покрывает и `wss:` того же origin: правило CSP не различает схему, только origin. Инлайновых скриптов и стилей на страницах PWA нет, `style-src` и `script-src` отдельно не ослабляются.
- Деплой кладёт новый Caddyfile через `cp`, не через `mv`: bind mount одного файла держится за инод, а `mv` на хосте подменяет его новым, и контейнер продолжает видеть старый. `cp` пишет в тот же инод на месте, его видит и bind mount. После копирования деплой-шаг шлёт `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`: Caddy держит разобранный конфиг в памяти и не перечитывает файл сам (раздел 1.3 `docs/audit-v1.md`, T5).

### Миграции

`goose` в `server/migrations`, нумерация по порядку. Применяются командой в деплой-шаге, в PR-гейте прогоняются на эфемерном Postgres. Применённый файл не редактируется.

### Сид

`server/seed/seed.go` — одно заведение, два зала (основной и VIP за перегородкой), 22 стола, 3 барных места, 3 перегородки, три мастера, план сервиса из раздела 7, два живых кальяна в разных фазах. Команда `make seed`. Один набор фикстур для разработки, тестов и фейков; те же данные, что в макете.

Раскладка сида, v3: зал «Зал у окна» держит столы 1–18, барные места Б1–Б3 и три перегородки с координатами из макета, зал «VIP» держит столы V1–V4. Сид создаёт трём мастерам сессии и подписки с фиктивными `endpoint`, чтобы фейковый sender писал в `push_deliveries`. На непустой БД сид отказывает без флага `-reset`, а `-reset` при `APP_ENV=prod` запрещён.

Сид v4: владелец входит как `owner@example.kz` с паролем `seed.OwnerPassword`. Хэш лежит в сиде готовой строкой: сид идёт в каждом интеграционном тесте, а 600000 итераций на каждый прогон заметно замедлили бы `go test -race`. Тест сида проверяет, что строка остаётся хэшем этого пароля.

Сид v11: команда `seed` целиком отказывает при `APP_ENV=prod`, не только её флаг `-reset`. Пароль и код из публичного репозитория не должны оказаться на проде ни разу, в том числе при первом деплое чистой базы: прод получает данные только через `migrate` и ручной `register`.

### Бэкапы и восстановление, v11

Каждый инстанс (прод, staging, любой восстановленный с нуля) гонит свой `ops/backup-db.sh` systemd-таймером раз в час: `pg_dump -Fc` через `docker compose exec`, шифрование `age` публичным ключом инстанса, выгрузка `rclone` в Oracle Object Storage под префиксом `$BACKUP_PREFIX/hourly/` и копию часа `00:00 UTC` ещё и в `$BACKUP_PREFIX/daily/`. Хранит 48 часовых и 30 суточных копий, старше — удаляет и локально, и в бакете. `BACKUP_PREFIX` разводит инстансы в одном бакете (`prod`, `staging`, …), ключ `age` и секретный ключ `rclone` живут только в `.env` инстанса, а не в репозитории.

`ops/restore-db.sh` берёт самую свежую копию префикса, расшифровывает и накатывает `pg_restore` на пустую базу. `ops/bootstrap.sh` — скрипт подъёма чистой машины (T31 без переезда в РК): ставит Docker и compose, разворачивает образ и статику последнего релиза, вызывает `restore-db.sh`, применяет миграции новым образом, поднимает стек. Прогон до работающего `/healthz` укладывается в 2 часа, цель RPO 1 час и RTO 2 часа из `docs/audit-v1.md` T27.

Восстановление не трогает прод: драйв делается на staging или на временной машине, прод снимает собственные часовые копии независимо от драйва.

### CI

Гейт на PR (без деплоя):

- `go vet`, `golangci-lint run`
- `go test ./... -race` с сервисом postgres
- `goose up` на эфемерном Postgres
- `tsc --noEmit`, `eslint`, `vitest run`, `vite build`
- `playwright test` на собранной сборке

Деплой на мёрдж в main: сборка образа сервера, сборка статики, публикация на VPS, `goose up` в деплой-шаге. Ветка main защищена: только через PR, мёрдж при зелёном гейте.

CI v11:

- `go mod tidy -diff` в job `server`: прямая зависимость, помеченная как `indirect`, валит гейт.
- `deploy-staging.yml` разворачивает `main` на staging-инстансе на каждый мёрдж, без ручного подтверждения: staging не держит смену, перезапуск никому не мешает. Шаги те же, что в `deploy.yml`, секреты и переменные со своим префиксом (`STAGING_HOST`, `STAGING_USER`, `STAGING_SSH_KEY`, `STAGING_KNOWN_HOSTS`, `STAGING_PUBLIC_ORIGIN`, `STAGING_DEPLOY_PATH`). Прод и `release/v1` этот workflow не трогает. `workflow_dispatch` рядом с `push` позволяет прогнать ту же цепочку на ветке слайса до мёрджа, разовой проверкой.
- Перед загрузкой нового образа деплой помечает текущий `shisha-api:latest` тегом `shisha-api:prev`, если он есть, и снимает `pg_dump` инстанса прямо перед `goose up`. Прежняя статика остаётся как `web/dist.old` вместо немедленного удаления.
- `rollback.yml` (`workflow_dispatch`, вход — какой деплой откатывать, прод или staging) возвращает `shisha-api:prev` в `shisha-api:latest`, меняет `web/dist` обратно на `web/dist.old`, перезапускает стек и зовёт `caddy reload`. Откат миграции он не делает: миграции только вперёд (раздел 6), а некорректную миграцию чинит восстановление из бэкапа выше.
- `docker-compose.yml`: `logging` с `json-file`, `max-size: "10m"`, `max-file: "5"` у каждого сервиса; `api` получает `mem_limit: 256m` и `GOMEMLIMIT=200MiB`, `postgres` — `mem_limit: 384m`; healthcheck `postgres` раз в 30 секунд вместо 2; образы `postgres` и `caddy` закреплены на текущих стабильных минорных тегах, а не на `:16` и `:2`.

CI v12 (T20): `deploy-staging.yml` получает `paths-ignore` для `*.md` и `docs/**`: правка документации не пересоздаёт api и не рвёт WS всех подключённых телефонов на staging. `pr.yml` правку документации не пропускает: гейт остаётся обязательным для любого PR.

---

## 15. Конвенции

### Код на Go

- Пакет — по домену, не по слою (`internal/hookah`, не `internal/services`).
- Ошибки оборачиваются с контекстом: `fmt.Errorf("start hookah: %w", err)`. Доменные ошибки — переменные в `internal/domain/errors.go`, хендлер мапит их в коды из раздела 8 через `errors.Is`.
- `context.Context` первым аргументом во всех методах сервиса и репозитория.
- Транзакции открывает сервис через `store.WithTx`, репозиторий получает готовый `pgx.Tx`.
- Глобального состояния нет, зависимости через конструкторы, сборка в `cmd/api/main.go`.
- `panic` только в `main` при невалидном конфиге.
- Тесты table-driven, имя кейса читается как предложение.

### Код на TypeScript

- `strict: true`, `any` запрещён, `unknown` с разбором на границе.
- Чистая логика в `src/domain`, без React и без сети. Компоненты её вызывают.
- Стили — CSS-модули на переменных из `tokens.css`. Литералов цвета, радиуса и отступа в компонентах нет.
- WS-события разбираются в одном месте (`src/store/reducer.ts`), компоненты читают стор через селекторы.
- Никакого `Date.now()` в отсчётах, только `serverNow()` из `src/ws/clock.ts`.
- Обращения к `Notification`, `navigator.setAppBadge`, `navigator.serviceWorker` идут только через `src/push`, с проверкой наличия API. Прямых вызовов в компонентах нет: половина этих API отсутствует в части браузеров.

### Язык

Код, коммиты, PR, комментарии, имена файлов и ветки — английский. Пользовательские строки — русский, в одном файле `src/i18n/ru.ts`.

### Коммиты

Conventional Commits, формат фиксированный: `type(scope): summary`.

- `type` из закрытого набора: `feat|fix|test|refactor|chore|docs`.
- `scope` — домен или пакет: `hookah`, `layout`, `ws`, `push`, `sw`, `ui`, `ci`.
- `summary` в императиве, со строчной буквы, без точки в конце, до 50 символов.
- Тело только когда нужно объяснить **почему**, не **что**.

Коммить по ходу работы, маленькими логическими шагами. Каждый коммит по возможности проходит тайпчек.

```
feat(hookah): materialize service events on start
fix(sw): keep one notification per event via tag
test(scheduler): cover double tick idempotency
```

### Ветки и PR

- Ветка на слайс: `slice/03-hookah-lifecycle`. Внутри слайса — коммиты, не подветки.
- PR в main на каждый слайс, тело коротко: что делает слайс, какие контракты затрагивает, чем покрыт тестами, что проверил руками на телефонах.
- Мёрдж только при зелёном гейте. Self-review по чек-листу из `CLAUDE.md`.

### Комментарии

Коротко и по делу, объясняют **почему**. Пересказ очевидного кода не нужен. Закомментированный код в PR не оставляем.

### Проза

Документы, описания PR, тексты в приложении: активный залог, императив, конкретика вместо общих фраз, без филлеров, без em-dash, без эмодзи.

---

## 16. Definition of Done

Задача закрыта, когда сходится всё:

- `golangci-lint`, `go vet`, `tsc --noEmit`, `eslint` чистые.
- `go test ./... -race`, `vitest`, `playwright` зелёные локально и в CI.
- Тесты выведены из критериев приёмки задачи. Для каждого запроса планировщика и каждой идемпотентной мутации есть тест повторного прогона. На стыке слайса есть контрактный тест против фикстуры.
- Миграции применяются на чистой БД и на БД с сидом.
- Ручной чек-лист слайса пройден на установленном PWA на iPhone и на Android, синхронизация проверена глазами на двух устройствах.
- Изменение контракта или токена отражено в `tech.md` с бампом версии и строкой changelog.
- Коммиты по конвенции, PR смёрджен, автодеплой прошёл, `/healthz` отвечает, обновление подхватилось без ручной очистки кэша.

---

## 17. Дорожная карта

Шесть слайсов, каждый — вертикаль от SQL до экрана. Слайс не начинается, пока предыдущий не в main.

### Слайс 0. Скелет

Цель: рабочий каркас, на который дальше только доливаются фичи. Фичи не начинаем, пока чек-лист не зелёный целиком.

Состав:

- Репозиторий, монорепо, `Makefile`, `docker-compose.yml`, `Caddyfile`, `.env.example`.
- Сервер: конфиг, пул pgx, роутер, middleware (request id, логи, recover, auth guard), единый формат ошибок, `/healthz`.
- Миграция `0001_init.sql` со всей схемой раздела 6.
- Доменное ядро: `MaterializePlan`, `TableStatus`, переходы состояний, доменные ошибки. С property-тестами и фикстурами `plan_cases.json`, `status_cases.json`.
- WS-хаб с комнатами и `seq`, эхо тестового события. Клиентский WS-модуль с реконнектом, синхронизацией часов и реакцией на `visibilitychange`.
- Планировщик и push-воркер с фейковым `Sender`.
- Сид-скрипт с данными из макета.
- PWA-оболочка: Vite, манифест, иконки, локальные шрифты Onest и IBM Plex Mono, service worker с precache и обработчиками `push` и `notificationclick`, экран «доступна новая версия».
- `src/ui` целиком по разделу 12: токены двух тем, все компоненты, роут `/kitchen-sink`.
- CI: гейт на PR, деплой на VPS из main.
- Эталонная вертикаль: `GET /me` от репозитория до экрана. Дальше все слайсы повторяют её раскладку файлов.

Чек-лист «скелет готов»:

- CI зелёный на тривиальном PR, `playwright` проходит на собранной сборке.
- Миграции проходят на эфемерном Postgres в CI.
- Приложение открывается по HTTPS с тестового VPS и ставится на главный экран на iPhone и на Android.
- В установленном приложении доступен `Push API`, разрешение запрашивается и выдаётся.
- Service worker показывает уведомление из ручного тестового пуша и открывает приложение по тапу.
- Все компоненты `src/ui` отрендерены в `/kitchen-sink` в тёмной и светлой теме, на телефоне и в альбоме.
- WS эхает тестовое событие, клиент считает offset времени, переподключается после ухода в фон.
- Планировщик крутится и логирует пустой тик, фейковый sender пишет в `push_deliveries`.
- Сид наполняет БД, приложение показывает `GET /me` из реальной БД.
- Новая сборка подхватывается без ручной очистки кэша Safari.

### Слайс 1. Установка, вход, заведение

Цель: владелец создаёт заведение, мастер ставит приложение на главный экран, входит по коду и видит свои залы.

Состав: регистрация и логин аккаунта, создание заведения с планом по умолчанию, генерация и ротация кода, `POST /join`, rate limit по `join_attempts`, access-токен в памяти и refresh в httpOnly cookie с ротацией, `GET /me`, `PATCH /me` с темой, экран `/install` с определением браузера и standalone-режима, экран `/join` с `CodeInput` и выбором зала, автологин по cookie при запуске, подписка на пуши сразу после входа (`/push/vapid-key`, `POST /push/subscriptions`).

Критерии приёмки:

- Владелец регистрируется и получает заведение с планом по умолчанию.
- Мастер открывает ссылку в Safari, видит инструкцию установки, ставит приложение, входит по коду, вводит имя, попадает в выбор зала.
- Пока приложение открыто во вкладке, а не установлено, экран установки не пропускает дальше запроса разрешения и объясняет почему.
- Второе устройство с тем же именем создаёт вторую сессию и вторую подписку, не второго мастера.
- Неверный код отдаёт `invalid_join_code`, шестая попытка за минуту — `rate_limited` с `retry_after_sec`.
- Истёкший access обновляется по cookie прозрачно для экрана, старый refresh после ротации не работает.
- Заблокированный мастер получает `forbidden` на любом эндпоинте.
- Смена темы в профиле переживает перезапуск приложения.

Тесты: идемпотентность `join` с тем же `device_id`, ротация refresh и флаги cookie, rate limit на границе, контрактный тест `/me`, идемпотентность подписки по `endpoint`, unit на определение standalone-режима, Playwright на полный вход в обоих браузерах.

### Слайс 2. Планировка зала

Цель: администратор рисует зал со столами, барными местами и перегородками, все мастера видят одну схему.

Состав: CRUD залов и объектов, батч-обновление позиций, архивация с проверкой занятости, редактор `/settings/layout` в альбоме (инструменты, создание, перетаскивание с привязкой к сетке, ручки размера, поворот с шагом 15 градусов, дубль, удаление), `HallMap` и `MiniMap` на SVG, pan и zoom двумя пальцами, подсветка пересечений с номерами, WS-событие `layout.updated`.

Критерии приёмки:

- Администратор создаёт зал 160×100, добавляет 22 стола, 3 барных места и 3 перегородки, задаёт номера, тащит объекты в расстановку реального зала. Всё сохраняется и выживает перезапуск.
- Два номера в одном зале не дублируются, повтор отдаёт `validation_failed`. Перегородка номера не требует.
- Поворот прилипает к 15 градусам и показывает текущий угол.
- Пересечение двух объектов подсвечивается с их номерами и не блокирует сохранение.
- Мастер на другом устройстве видит новую планировку сразу по `layout.updated`.
- Объект с живым кальяном не архивируется, отдаёт `table_busy`.
- Мастер без роли admin не открывает редактор и получает `forbidden` на эндпоинтах планировки.
- Батч-обновление после перетаскивания идёт одним запросом.
- Подпись объекта читается при любом масштабе, не меньше 12px.

Тесты: валидация координат и размеров, уникальность номера при архивации и восстановлении, контрактный тест `layout.updated`, unit на привязку к сетке, на шаг поворота и на детект пересечений, интеграционный на батч в транзакции.

Уточнение v5: состав слайса пополняет простой `/hall/:hallId` из раздела 12, иначе критерий «мастер на другом устройстве видит новую планировку» проверить негде. Playwright проверяет его на двух контекстах браузера.

### Слайс 3. Жизненный цикл кальяна

Цель: ядро продукта. Кальян запускается, тикает, переносится, завершается, все мастера видят одно состояние.

Состав: `POST /objects/{id}/hookah` с `Idempotency-Key` и материализацией событий, `transfer`, `finish`, `GET /halls/{id}/state`, планировщик, WS-события `hookah.*`, `service.due`, `service.missed`, главный экран в портрете (полоса задач, карта, мини-карта, таб-бар со счётчиком) и в альбоме (поле целиком, три `Stat`, список задач), шит объекта с кольцом таймера и таймлайном, экран `/tasks`, редьюсер WS-событий, восстановление по снапшоту при разрыве `seq`.

Критерии приёмки:

- Тап по объекту запускает кальян, контур зеленеет, счётчик идёт от нуля, все события плана лежат в БД сразу.
- Повторный тап по занятому объекту отдаёт `table_occupied`, второго кальяна нет.
- Тап по перегородке не делает ничего и не даёт запустить кальян.
- Ретрай запроса с тем же `Idempotency-Key` отдаёт тот же кальян.
- Барное место ведёт себя как стол: свой кальян, свой таймер, свой статус.
- Второе устройство видит новый кальян в течение секунды.
- На 5, 15, 30 минуте объект становится жёлтым у обоих мастеров, задача попадает в полосу и в счётчик таб-бара.
- На 1:20 кальян уходит в `expired`, объект красный у всех.
- Перенос со стола 15 на 22 на 20 минуте сохраняет счётчик и все будущие дедлайны, стол 15 освобождается. Перенос на перегородку отдаёт `partition_not_serviceable`.
- Завершение освобождает объект, будущие события уходят в `cancelled`.
- Убитый и переоткрытый WS восстанавливает состояние по снапшоту, разрыв `seq` тоже. Уход приложения в фон и возврат не оставляют экран со старым состоянием.
- Клиент с часами, уехавшими на 10 минут, показывает верные счётчики.
- Поворот телефона переключает портрет и альбом без потери состояния.

Тесты: property-тесты `MaterializePlan`, идемпотентность каждого запроса планировщика, гонка двух стартов на одном объекте, инвариант неизменности `due_at` после подтверждения и переноса, контрактные тесты всех `hookah.*`, тест редьюсера на последовательности событий, `status.ts` и `TableStatus` против общей фикстуры, Playwright на двух вкладках как на двух мастерах.

Уточнение v6:

- «Беру» и «Выполнено» в полосе и в шите приходят в слайсе 4 вместе с `claim` и `confirm`. Туда же переезжает тест неизменности `due_at` после подтверждения, слайс 3 проверяет её после переноса и завершения.
- Состав пополняют фикстура `hookah.json` и `tests/e2e/hookah.spec.ts`: два мастера в двух контекстах браузера, часы второго сдвинуты на 10 минут, поворот телефона.

### Слайс 4. Уведомления и подтверждения

Цель: мастер узнаёт о задаче с закрытым приложением и видит, кто задачу взял.

Состав: `claim` и `confirm` с обработкой гонки, раннее подтверждение, WS-события `service.claimed` и `service.confirmed`, реальная отправка Web Push с VAPID, обработчик `push` в service worker с `tag` на событие, `notificationclick` с переходом по `deep_link`, кнопки действий в уведомлении на Android, бейдж на иконке, повторы и дедупликация, обработка 410 и 429, in-app баннер и звук при открытом приложении, экран профиля с состоянием уведомлений и временем последнего доставленного пуша.

Критерии приёмки:

- Приложение закрыто, дедлайн наступил, уведомление пришло на установленный PWA на iPhone и на Android.
- Тап по уведомлению открывает приложение на экране нужного объекта, а не на главном.
- На Android кнопки «Беру» и «Выполнено» работают прямо из уведомления. На iOS их нет, и мастер подтверждает в приложении за один тап после открытия.
- «Беру» ставит `claimed_by`, у второго мастера появляется бейдж с именем.
- Подтверждение гасит задачу у второго мастера и не сдвигает следующий дедлайн.
- Два мастера жмут подтверждение одновременно, оба видят успех, в БД один `confirmed_by`.
- Неподтверждённая задача даёт повтор через `push_repeat_sec`, максимум `push_max_attempts`, дальше `missed`. Повторное уведомление заменяет предыдущее, а не копится стопкой.
- Мастер, подтвердивший задачу, повторов не получает.
- Приложение открыто — приходит in-app баннер со звуком, дубля уведомления нет.
- Удалённое с телефона приложение помечает подписку `expired` по ответу 410 и не ломает отправку остальным.
- Профиль показывает, когда последний пуш дошёл до этого устройства.

Тесты: идемпотентность вставки `push_deliveries`, гонка подтверждений в транзакции, путь ошибки push-сервиса (410, 429, таймаут) через фейк, контрактный тест payload, тест раннего подтверждения, Playwright на доставку пуша и `notificationclick` в Chromium.

Уточнение v7:

- Состав пополняют миграция `0002_push_retries.sql`, четвёртый шаг планировщика, `GET /push/subscriptions/current`, фикстуры `service_event.json` и `push.json` и `tests/e2e/notify.spec.ts`.
- Тесты пополняют: неизменность `due_at` будущих событий и `expires_at` после подтверждения, переехавшая из слайса 3; идемпотентность четвёртого шага планировщика; повтор `claim` и `confirm` даёт один эффект и одно WS-событие; событие `expire` не подтверждается; Playwright с двумя мастерами, где «Беру» в одном контексте показывает имя в другом, а «Выполнено» гасит задачу у второго.

### Слайс 5. Настройки, роли, пилот

Цель: заведение настраивает интервалы под себя, персонал управляем, приложение выдерживает живую смену.

Состав: редактор плана `/settings/plan` с валидацией и предпросмотром, `PUT /venues/current/service-plan` с `plan.updated`, экран персонала (роли, блокировка, ротация кода), несколько залов с переключателем, пустые состояния и ошибки сети на всех экранах, баннер офлайна, светлая тема на всех экранах, иконки и сплеш, прогон в реальном заведении на двух устройствах в течение смены.

Критерии приёмки:

- Администратор меняет интервал стряхивания с 15 на 12 минут, новый кальян живёт по новому плану, уже запущенные — по старому.
- План, нарушающий ограничения, отдаёт `plan_invalid` с причиной, приложение показывает её на поле.
- Предпросмотр показывает первые 10 задач по времени до сохранения.
- Изменение плана прилетает на устройства по `plan.updated`.
- Владелец блокирует мастера, тот теряет доступ в течение секунды и не может войти заново по коду.
- Переключение зала перерисовывает экран и переподписывает WS на новую комнату.
- Обрыв сети показывает баннер, кнопки мутаций блокируются, после возврата связи состояние восстанавливается снапшотом.
- Светлая тема читается на всех экранах, статусные цвета различимы.
- Смена в реальном заведении прошла без перезагрузки приложения и без потери задач.

Тесты: валидация плана на границах, контрактный тест `plan.updated`, интеграционный на изоляцию живых кальянов от смены плана, тест блокировки мастера, тест переподписки WS при смене зала, Playwright на офлайн-баннер и восстановление.

Уточнение v8:

- Состав пополняют фикстуры `plan_invalid_cases.json` и `settings.json`, шит «Залы» на маршруте зала, стартовые экраны iOS и `tests/e2e/settings.spec.ts`: владелец меняет план и блокирует мастера, мастер во втором контексте получает `plan.updated` и теряет доступ, переключение зала идёт на одном сокете, офлайн показывает баннер и блокирует кнопки.
- Тесты пополняют: `ValidatePlan` и `validatePlan` против одной фикстуры, по кейсу на каждую причину и на обе границы каждого предела; `DecideStaffPatch` по всем парам ролей; закрытие сокетов заблокированного с кодом 4403 и блокировка посреди рукопожатия; `plan.updated` в каждую комнату заведения; редьюсер пропускает конверты прежнего зала.
- Смену в реальном заведении проводит владелец, результат пишется в тело PR.

---

## 18. Что дальше v1

Записано, чтобы не тянуть в v1: история смены и отчёты по мастерам, среднее время реакции, несколько заведений на одном аккаунте, офлайн-очередь мутаций, горизонтальное масштабирование WS через LISTEN/NOTIFY, интеграция с POS, направления оформления «Уголь», «Восток» и «Неон» как выбор в профиле, упаковка PWA в Google Play через Trusted Web Activity, когда появятся 25 USD и 12 тестировщиков.

---

## 19. Релиз v2

Добавлено в v9. Релиз v2 закрывает находки аудита `docs/audit-v1.md`: там же обоснование, оценки и рынок. Номера T, P и M ниже ссылаются на аудит. Раздел задаёт цель, состав и критерии приёмки. Поля, эндпоинты, события, коды ошибок и компоненты здесь не описаны намеренно: каждый слайс дописывает их своей версией ядра после раунда CONTRACT GAP.

### Релизы, ветки и окружения

| Релиз | Ветка | Ядро | Где работает | Деплой |
|---|---|---|---|---|
| v1 | `release/v1`, тег `v1.0.0` | v8 и исправления | прод `https://shisha-timer.duckdns.org`, инстанс `shisha-vps` | только руками, вне часов смен |
| v2 | `main` | от v9 | staging, который поднимает слайс 6 | каждый мёрдж в `main` после слайса 6 |

- Релиз v1 заморожен: в него идут только исправления по правилам раздела 14 `CLAUDE.md`.
- Staging: второй инстанс `VM.Standard.E2.1.Micro` в `EU-FRANKFURT-1-AD-3` того же аккаунта Oracle Always Free (лимит два, первый занят `shisha-vps`). Свой поддомен DuckDNS, своя база, свой `.env` и свои ключи VAPID. Данные прода на staging попадают только для репетиции перехода и после неё стираются.
- Релиз v2 работает на базе релиза v1. Миграции v2 применяются поверх неё при переходе, поэтому каждая миграция проверяется на копии базы прода.

### Решения владельца, 2026-10-08

- Заведения переходят на v2.0 после слайсов 6-8. Слайсы 9, 10 и 11 выходят обновлениями v2.1, v2.2 и v2.3.
- Код заведения остаётся из 4 цифр. Перебор закрывают лимит по IP и подтверждение новых имён администратором.
- Утренняя сводка владельцу уходит в Telegram-бот.
- Смену открывает и закрывает сам мастер, администратор закрывает забытую смену.
- Прод остаётся на Oracle во Франкфурте. Переезд в Казахстан по закону 94-V решается отдельно, до первой оплаты от заведения.
- Цена и продажи живут в `docs/audit-v1.md`, в контракт не входят.

### Исправление v1.0.1: перебор кода и паролей

Цель: на живом проде нельзя подобрать код заведения или пароль владельца.

Состав: T2, T3. Правило лимитов записывается в раздел 7 «Код входа» и раздел 8 следующей версией ядра. Ответ остаётся прежним: `rate_limited` с `details.retry_after_sec`.

Критерии приёмки:

- Неудачные попытки `POST /join` с одного IP упираются в лимит независимо от `device_id`. Попытки с другого IP лимит не задевает.
- Общий потолок неудачных попыток `POST /join` в минуту на сервер пишет в лог предупреждение.
- `POST /auth/login` ограничен по IP и по email, `POST /auth/register` ограничен по IP.
- Адрес клиента берётся из `X-Forwarded-For` только от Caddy. Прямой запрос к api с поддельным заголовком лимит не обходит.
- Хэш пароля считают не больше двух запросов одновременно, тик планировщика под потоком входов не опаздывает.

Тесты: чистая функция лимита на границах окон, API-тест лимита по IP со сменой `device_id`, тест подделки `X-Forwarded-For`, тест двойного прогона.

### Эксплуатация релиза v1 до перехода

Делается на `shisha-vps` без изменения кода релиза v1:

1. Проверить базу на сидовое заведение с паролем из репозитория и закрыть его (T1).
2. Ежечасный `pg_dump` таймером systemd с копией вне инстанса, `.env` в менеджере паролей (T27).
3. Внешняя проверка `/healthz` раз в минуту с алертом в Telegram (T28).
4. Ротация логов Docker через `/etc/docker/daemon.json` (T29).

### Слайс 6. Защита, эксплуатация и staging

Цель: релиз v2 разворачивается на staging сам, восстанавливается из бэкапа на чистой машине, а о сбое разработчик узнаёт раньше заведения.

Состав: staging и скрипт подъёма с нуля (T31 без переезда в РК), T1, T4, T5, T21, T24, T27, T28, T29, T30, серверная часть T32. T2 и T3 приходят из исправления v1.0.1.

Критерии приёмки:

- Мёрдж в `main` разворачивает staging и ждёт его `/healthz`. Прод при этом не меняется.
- Скрипт поднимает чистый инстанс и восстанавливает последний бэкап меньше чем за 2 часа. Прогон записан в PR.
- Бэкап базы идёт раз в час, хранит 48 часовых и 30 суточных копий вне инстанса. Восстановление из копии проверено.
- `/healthz` отдаёт 503, если последний успешный тик планировщика или воркера пушей старше 10 секунд. Внешний монитор шлёт алерт в Telegram.
- Команда `seed` отказывает при `APP_ENV=prod`.
- 10 000 `subscribe` с мусорным `hall_id` не меняют число комнат хаба. Поток входящих WS-сообщений сверх лимита не мешает остальным соединениям зала.
- Правка Caddyfile доходит до контейнера при деплое. Ответы несут HSTS, CSP, `frame-ancestors 'none'`, `nosniff` и `Referrer-Policy`. Установка и пуши на iPhone работают с ними.
- Деплой оставляет предыдущий образ для отката и снимает дамп перед миграцией.
- Тик планировщика на базе со 100 000 завершённых кальянов укладывается в 50 мс.
- Суточная уборка удаляет `join_attempts` старше суток, `push_deliveries` старше 30 дней и мёртвые сессии. Историю кальянов и задач не трогает.
- Логи контейнеров ротируются, у api и postgres есть лимиты памяти.
- WS-тип `echo` работает только вне prod.

Тесты: двойной прогон уборки, тест хаба на мусорный `hall_id`, тест возраста тика в `/healthz`, нагрузочный тест тика на большой истории, тест отказа `seed` в prod.

### Слайс 7. Надёжность смены на телефоне

Цель: ни одна задача не теряется на открытом, свёрнутом или зависшем приложении, а мастер закрывает её одним касанием.

Состав: T9, T10, T11, T12, T13, T14, T15, T16, T17, T18, T19, T20, T22, T26, клиентская часть T32, P5, P6, P7.

Критерии приёмки:

- Пуш при открытом профиле, плане, персонале или планировке поднимает баннер со звуком и ведёт на шит объекта.
- Мёртвый сокет на открытом экране показывает «Нет связи» не позже чем через 10 секунд и восстанавливается снапшотом.
- Отозванная подписка или выключенное разрешение показывают «Пуши выключены» в баре зала после возврата из фона. Подписка восстанавливается без действий мастера, где это позволяет браузер.
- Push-endpoint, который молчит 10 секунд, не задерживает доставку на другие подписки. 25 задач одной минуты уходят меньше чем за 10 секунд при задержке sender 200 мс.
- Тап по уведомлению на открытом приложении открывает шит объекта без перезагрузки документа.
- Потерянный ответ refresh не выбивает мастера: повтор прежней cookie в течение 60 секунд отдаёт тот же новый токен.
- Запуск кальяна на зависшей сети через 15 секунд предлагает «Повторить» с тем же ключом идемпотентности. Второго кальяна не появляется.
- Холодный старт без сети поднимает зал сам, когда сеть вернулась.
- Обновление приложения применяется при возврате из фона без модального окна, если шит закрыт и запроса в полёте нет.
- Конверт с незнакомым значением перечисления показывает «Обновите приложение», а не «Нет связи».
- Подтверждаемая задача закрывается кнопкой «Выполнено» на карточке полосы и в строке списка.
- Касание в пределах 22 px от центра стола открывает этот стол, соседний не открывается.
- На Android баннер задачи сопровождается вибрацией. Режим «Станция» держит экран включённым.
- Профиль мастера не показывает offset, seq, эхо и JSON подписки. Диагностика доступна владельцу.

Тесты: фейковый сокет без pong, тест стора на один `subscribe` до снапшота, тест воркера с медленным endpoint, тест окна прощения refresh, Playwright на баннер вне маршрута зала и на тап по уведомлению. Ручной чек-лист: смена не короче 4 часов на iPhone и Android.

### Слайс 8. Смены и ответственность

Цель: пуши получают только те, кто работает, у каждой задачи есть хозяин, а пропуск не проходит молча.

Состав: P2, P3, P4, P8, P10, T6.

Критерии приёмки:

- Мастер нажимает «Начать смену» и «Закончить смену». Пуши получают только мастера на смене. Администратор закрывает забытую смену. Закрытие смены снимает «Беру» с открытых задач мастера.
- Красная задача без «Беру» дольше порога из плана уходит пушем администратору на смене.
- Пропущенные задачи смены видны счётчиком в баре зала и строкой в списке, пока кальян жив.
- После «Беру» повторы пушей получает только взявший. Взятие снимается, если задача красная дольше порога из плана.
- Запуск принимает отметку «2 мин назад» или «5 мин назад». Сервер принимает сдвиг от 0 до 10 минут и хранит его.
- Новое имя при входе по коду ждёт подтверждения администратора и до него видит зал без права действий. Администратор переименовывает и объединяет сотрудников.
- Блокировка и кнопка «Завершить сессии» отзывают сессии сотрудника. Экран персонала показывает устройства. Код заведения видят только owner и admin. Выход чистит уведомления и бейдж.

Тесты: доставка пушей по сменам, эскалация на границе порога, снятие взятия, ожидание подтверждения нового имени, отзыв сессий при блокировке, двойной прогон каждого нового шага планировщика.

### Переход на релиз v2.0

Условия:

- Слайсы 6, 7 и 8 в `main`, staging прошёл смену на iPhone и Android.
- Репетиция: свежий бэкап прода восстановлен на staging, миграции v2 применились, живые кальяны и задачи на месте, вход по старым cookie работает.

Процедура:

1. Выбрать час вне смен и предупредить мастеров.
2. Снять бэкап прода.
3. Поставить тег `v2.0.0` на `main`, создать ветку `release/v2`, разрешить в ней ручной деплой прода с той же проверкой ветки.
4. Задеплоить `release/v2` на `shisha-vps`. Домен, ключи VAPID и `JWT_SECRET` не меняются, поэтому мастера не переустанавливают приложение и не теряют сессии и подписки.
5. Проверить `/healthz` и открыть приложение на двух телефонах: «Доступна новая версия», после обновления зал и живые кальяны на месте.
6. Откат при сбое: восстановить бэкап из шага 2 и задеплоить `release/v1`.
7. Через неделю без отката `release/v1` остаётся архивом, прод деплоится из `release/v2`.

### Слайс 9. Отчёт владельцу и чаша, v2.1

Цель: владелец видит в цифрах и в тенге, за что платит.

Состав: P9, P11, P12, P13, P14.

Критерии приёмки:

- Задача `bowl` закрывается одним из двух исходов. «Гость взял» заменяет кальян и отмечает продажу. «Отказался» закрывает задачу и сразу ставит задачу «Замените угли». Текст шага по умолчанию «Предложите замену чаши». Цену чаши задаёт владелец.
- Отчёт смены на `/reports` для owner и admin считает день по `venues.timezone`. Он показывает:
  - кальяны за смену;
  - задачи вовремя, с опозданием и пропущенные;
  - медиану и худшее опоздание;
  - каждый пропуск со столом, задачей, временем и мастерами на смене;
  - замены чаши: предложено, продано, выручка;
  - нагрузку по часам;
  - разрез по мастерам.
- Событие в `due` у завершённого кальяна отчёт считает невыполненным.
- Каждое утро в заданное время владелец получает сводку смены в Telegram со ссылкой на отчёт.
- Зал с историей архивируется, а не удаляется.
- Owner и admin открывают отчёт и настройки во вкладке браузера на компьютере. Пуши остаются у установленного приложения.

Тесты: контрактный тест отчёта против фикстуры с заранее посчитанными цифрами, граница суток по часовому поясу заведения, оба исхода чаши, идемпотентность отправки сводки.

### Слайс 10. Готовность к оплате, v2.2

Цель: заведение переходит на платный тариф, а неплатящее выключается без ручной работы в базе.

Состав: M2, M3, M6, M8, M11, M12, P15.

Критерии приёмки:

- Страницы оферты и политики. `/register` и `/join` требуют согласия, время согласия хранится.
- Подписка заведения проходит состояния пробного периода, оплаты, просрочки и режима «только просмотр». За 5 дней до конца срока владелец видит баннер. В режиме «только просмотр» мутации отклоняются, зал и отчёт читаются. Продление делает команда бинаря.
- Владелец передаёт заведение другому аккаунту, история сохраняется.
- Демо-заведение с ботом запускает и подтверждает кальяны по расписанию.
- Пароль владельца сбрасывает команда бинаря.
- Команда бинаря показывает основателю охват, активных мастеров, долю доставленных пушей и заведения, которые перестали пользоваться.
- Редактор ставит ряд из N столов с шагом и номерами подряд. Экран персонала даёт ссылку и QR-код для мастеров.

Тесты: переходы состояний подписки чистой функцией, отказ мутаций в режиме «только просмотр», передача владения в одной транзакции, двойной прогон бота демо.

### Слайс 11. Гость, v2.3

Цель: гость зовёт мастера и оценивает кальян без установки приложения.

Состав: P16. P17, P18 и P19 по данным пилота, отдельным решением владельца.

Критерии приёмки:

- Публичная страница стола по QR-коду открывается без входа и даёт «Позвать мастера», «Заменить угли» и «Оценить кальян».
- Вызов становится задачей объекта и уходит пушем мастерам на смене.
- Частоту вызовов ограничивают токен стола и IP. Токен меняется из редактора, наклейки с QR печатаются из настроек.
- Оценки гостей входят в отчёт смены.

Тесты: лимиты публичной страницы, смена токена, задача вызова в редьюсере и на карте.

### Вне релиза v2

Офлайн-очередь мутаций и направления оформления не делаются (раздел 2.6 аудита). Масштабирование WS, интеграция с POS, Google Play, несколько заведений на аккаунте, автосписание с карты и казахский интерфейс ждут запроса от платящего заведения.
