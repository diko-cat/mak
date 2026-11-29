# Бэкенд клиники: контракт для команды

Сервер лежит в `server/`: Node.js 24.x + TypeScript, Fastify 5, PostgreSQL. Node.js 24 нужен, в частности, для ESM-зависимости `cookie`, используемой Fastify inject-адаптером. Фронтенд остаётся в корне и собирается как раньше.
Этот документ фиксирует API-контракт, схему, формат ошибок и распределение областей команды.

## Запуск

```bash
cd server
npm install
cp .env.example .env          # значения для локальной разработки
npm run db:seed:dev           # миграции + тестовые данные (только локально)
npm run dev                   # http://127.0.0.1:3000/api/health
npm test                      # тесты на встроенной базе PGlite
```

Без установленного PostgreSQL локально работает **PGlite** — настоящий PostgreSQL, собранный в WASM, данные в `server/.data/dev`. Для обычного PostgreSQL задайте `DATABASE_URL=postgres://…`.

| Команда | Что делает |
| --- | --- |
| `npm run dev` | сервер с перезапуском при правках; в development сам применяет миграции |
| `npm run db:migrate` | применить новые миграции |
| `npm run db:seed:dev [-- --reset]` | тестовые данные; `--reset` очищает базу перед загрузкой |
| `npm run build` → `npm start` | production-сборка в `server/dist` и запуск |
| `npm run db:migrate:prod` | миграции в production (после `build`, отдельным шагом перед стартом) |
| `npm run typecheck`, `npm test` | проверка типов и тесты |

## Переменные окружения

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test` или `production` |
| `DATABASE_URL` | dev: `pglite:.data/dev`, prod: **обязательна** | `postgres://user:pass@host:5432/db?sslmode=require`. В production `pglite:` запрещён |
| `HOST`, `PORT` | `127.0.0.1` (prod `0.0.0.0`), `3000` | адрес сервера |
| `CLINIC_TIMEZONE` | `Asia/Almaty` | часовой пояс рабочих часов, «сегодня», дат отсутствий |
| `SESSION_COOKIE_NAME` | `sana_session` | имя cookie сессии |
| `SESSION_COOKIE_SECURE` | `false` (prod всегда `true`) | cookie только по https |
| `TRUST_PROXY` | `false` | `true` за прокси (Vercel rewrite, nginx) |
| `LOG_LEVEL` | `info` | уровень логов pino |
| `MIGRATE_ON_START` | dev `true`, prod `false` | применять миграции при старте |
| `DEV_SEED_PASSWORD` | случайный | пароль тестовых аккаунтов сида, минимум 10 символов |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | без значений по умолчанию | необязательные переменные для `npm run user:create-admin`; пароль минимум 12 символов |

Секреты — только в переменных окружения хостинга или в `server/.env` (он в `.gitignore`). В репозитории лежит лишь `server/.env.example` без настоящих значений.

## Кто что делает

| Область | Файлы | Владелец |
| --- | --- | --- |
| Каркас сервера, конфиг, БД, миграции, сид | `server/src/{app,config,cli}.ts`, `server/src/db/*`, `server/migrations/*` | Человек 1 |
| Модели и чтение данных; CRUD врачей, услуг, графика, анализов, заявок | `server/src/models/*`, `server/src/routes/*` (кроме новых файлов Человека 2) | Человек 1 |
| Вход, выход, сессии, хеширование паролей | новый `server/src/routes/auth.ts`, `server/src/auth/password.ts` | Человек 2 |
| Правила записи: слоты, создание, подтверждение, отмена, перенос, приход, завершение, заключения, смена врача, история | новые `server/src/routes/booking.ts`, `server/src/routes/presence.ts`, `server/src/domain/booking.ts` | Человек 2 |
| HTTP-клиент, удаление демо-режима, README, `docs/demo-store.md`, `vite.config.ts`, `vercel.ts` | `src/**`, корневые конфиги | Человек 3 |

Общие точки, которые меняются только по договорённости:

- `server/src/app.ts` конфигурирует Fastify, `server/src/application.ts` регистрирует маршруты, а `server/api/handler.ts` принимает Vercel Web Requests и передаёт их в Fastify через `inject()` без открытия listener. `server/vercel.json` отключает автоматический Fastify preset и направляет `/api/*` в этот адаптер. Изменения общего списка маршрутов согласуются.
- `server/migrations/` — новые изменения схемы только **новым** файлом `0002_….sql`; применённые миграции не правим.
- `server/src/auth/permissions.ts` — копия `src/auth/permissions.ts`. Меняем обе вместе.
- `server/src/http/auth-context.ts` — чтение сессии из cookie (уже готово, нужно для защиты данных). Выдачу сессий делает Человек 2.

## Авторизация

- Серверная сессия в httpOnly cookie, **без** токенов в `localStorage`.
- Cookie `sana_session`: случайный токен 32 байта (base64url); атрибуты `HttpOnly; SameSite=Lax; Path=/; Secure` (в production); срок, например, 12 часов со скользящим продлением — на усмотрение Человека 2.
- В базе (`sessions`) хранится только SHA-256 токена (`hashSessionToken` в `auth-context.ts`), поэтому утечка таблицы не даёт войти.
- Пароли: `users.password_hash`, формат `scrypt$N$r$p$соль$хеш` (`server/src/auth/password.ts`, уже есть и покрыт тестом). Человек 2 может заменить на argon2: формат хранит алгоритм, старые хеши проверяются по префиксу.
- Сервер принимает только `application/json`: вместе с `SameSite=Lax` это закрывает CSRF через формы с чужих сайтов.
- Отключённый пользователь (`users.disabled_at`) и просроченная сессия → `401`.

Реализованные маршруты авторизации:

| Маршрут | Тело / ответ |
| --- | --- |
| `POST /api/auth/login` | `{ email, password }` → `User` + `Set-Cookie`; ошибка `401 INVALID_CREDENTIALS`. Параметра `role` больше нет |
| `POST /api/auth/logout` | удаляет сессию, `204` |
| `GET /api/auth/session` | текущий `User` или `401 UNAUTHORIZED` |

`User` — как во фронтенде: `{ id, name, email, role, patientId?, doctorId? }`.

## Формат ответов и ошибок

- JSON в camelCase, формы сущностей — как в `src/types/index.ts`. Необязательные поля **отсутствуют**, а не `null`.
- id — uuid-строки (не `doctor-1`). Время — ISO в UTC (`2026-11-30T04:00:00.000Z`), даты — `YYYY-MM-DD` в часовом поясе клиники.
- Списки — массивом без обёртки.
- Ошибка — HTTP-статус и тело:

```json
{ "error": { "code": "SLOT_TAKEN", "message": "Это время уже занято. Выберите другой слот.", "details": [] } }
```

`message` — по-русски, его можно показать пользователю как есть (тексты взяты из демо-API). `details` — только у ошибок валидации схемы. HTTP-клиент фронтенда превращает тело в `ApiError(message, code)`.

| Статус | Коды |
| --- | --- |
| 400 | `VALIDATION_ERROR`, `INVALID_STATUS_TRANSITION`, `INVALID_ABSENCE_RANGE`, `INVALID_WORKING_HOURS`, `BAD_REQUEST` |
| 401 | `UNAUTHORIZED`, `INVALID_CREDENTIALS` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND`, `DOCTOR_NOT_FOUND`, `SERVICE_NOT_FOUND`, `PATIENT_NOT_FOUND`, `APPOINTMENT_NOT_FOUND`, `LAB_TEST_NOT_FOUND`, `CALL_REQUEST_NOT_FOUND`, `CLINIC_NOT_CONFIGURED` |
| 409 | `SLOT_TAKEN`, `PATIENT_APPOINTMENT_CONFLICT`, `DOCTOR_HAS_APPOINTMENTS`, `ALREADY_EXISTS`, `REFERENCE_CONFLICT` |
| 415 | тело не JSON |
| 429 | `RATE_LIMITED` |
| 500 / 503 | `INTERNAL_ERROR`, `DATABASE_UNAVAILABLE` |

Правила записи используют коды `PAST_APPOINTMENT`, `OUTSIDE_WORKING_HOURS`, `SAME_APPOINTMENT_TIME`, `NOT_APPOINTMENT_DAY`, `PATIENT_ALREADY_ARRIVED`, `DOCTOR_INACTIVE` и другие.

## API

Все адреса начинаются с `/api`. «Готово» — реализовано и покрыто тестами в `server/test`.

### Публично, без входа

| Функция `src/api` | Запрос | Статус |
| --- | --- | --- |
| — | `GET /health` → `{ status: 'ok' }` | готово |
| `getClinic` | `GET /clinic` | готово |
| `getDoctors` | `GET /doctors`, `GET /doctors/:id` | готово. Причина отсутствия «Больничный» для всех, кроме администратора, показывается как «Другое» |
| `getServices` | `GET /services` (включая архивные, `active: false`) | готово |
| `createCallRequest` | `POST /call-requests` `{ name, phone, preferredTime? }` → `201` | готово, не больше 5 заявок за 10 минут с одного IP |

### После входа

| Функция `src/api` | Запрос | Кто | Статус |
| --- | --- | --- | --- |
| `getPatients` | `GET /patients`, `GET /patients/:id` | админ — все; врач — записывавшиеся к нему; пациент — он сам | готово |
| `getAppointments(filters)` | `GET /appointments?patientId&doctorId&status&from&to` | админ — все; врач и пациент — только свои, чужой фильтр подменяется своим | готово |
| — | `GET /appointments/:id` | так же; чужая запись → 404 | готово |
| `getConclusions(filters)` | `GET /conclusions?patientId&doctorId` | пациент — свои; врач — заключения своих пациентов; админ → 403 | готово |
| `getLabTests(patientId?)` | `GET /lab-tests?patientId` | пациент — свои; врач — своих пациентов; админ — все | готово |
| `createLabTest` | `POST /lab-tests` `{ patientId, doctorId, name, appointmentId? }` → `201` | врач — себе и своему пациенту; админ | готово |
| `updateLabTest` | `PATCH /lab-tests/:id` `{ status?, result? }` | врач — своих пациентов; админ | готово |
| `getCallRequests` | `GET /call-requests` | админ | готово |
| `updateCallRequestStatus` | `PATCH /call-requests/:id` `{ status }` | админ | готово |
| `createDoctor` | `POST /doctors` → `201`, график по умолчанию ежедневно 09:00–17:00 | админ | готово |
| `updateDoctor` | `PATCH /doctors/:id` (график этим запросом не меняется, лишние поля игнорируются) | админ | готово |
| `deleteDoctor` | `DELETE /doctors/:id` → `{ status: 'deleted' }`; с историей → `409 DOCTOR_HAS_APPOINTMENTS` | админ | готово |
| `updateDoctorSchedule` | `PUT /doctors/:id/schedule` `{ workingHours, absences, scheduleOverrides? }` | админ | готово |
| `getScheduleConflicts`, `getScheduleConflictsFor` | `POST /doctors/:id/schedule-conflicts` с телом `{}` (текущий график) или `{ workingHours?, absences?, scheduleOverrides?, active? }` | админ | готово |
| `createService`, `updateService` | `POST /services` → `201`, `PATCH /services/:id` | админ | готово |
| `deleteService` | `DELETE /services/:id` → `{ status: 'deleted' \| 'archived' }` | админ | готово |

### Правила записи

| Функция `src/api` | Запрос |
| --- | --- |
| `getDaySlots` | `GET /doctors/:id/slots?date&durationMinutes&ignoreAppointmentId&patientId` → `DaySlot[]` |
| `getCalendarAvailability` | `GET /doctors/:id/availability?dates=2026-12-01,2026-12-02&durationMinutes&ignoreAppointmentId&patientId` → `{ [date]: number }` |
| `getAvailableSlots` | на клиенте из `slots` |
| `createAppointment` | `POST /appointments` `{ patientId, doctorId, serviceId, startsAt, note }` → `201` |
| `updateAppointmentStatus` | `POST /appointments/:id/confirm`, `/cancel` `{ reason? }`, `/no-show` `{ reason? }` |
| `rescheduleAppointment` | `POST /appointments/:id/reschedule` `{ startsAt, doctorId?, reason? }` |
| `markPatientArrived` | `POST /appointments/:id/arrival` |
| `completeAppointment` | `POST /appointments/:id/complete` `{ diagnosis, recommendations }` → `{ appointment, conclusion }` |
| `createConclusion` | `POST /conclusions` |
| `getAppointmentEvents` | `GET /appointment-events?appointmentId` |
| `markDoctorArrival`, `getMyArrival` | `POST /presence/me`, `GET /presence/me?date` |
| `clearDoctorArrival` | `POST /presence/clear` `{ doctorId?, reason? }` |
| `getDoctorArrivals`, `getPresenceEvents` | `GET /presence?date`, `GET /presence/events?date` |

Готовые помощники для этих маршрутов: `getAppointment(tx, id, { forUpdate: true })` и `toAppointment` в `models/appointments.ts`, `fitsWorkingHours`/`intervalFor` в `domain/schedule.ts`, `zonedToUtc`/`zonedParts`/`todayKey` в `domain/time.ts`, транзакция `db.transaction(async (tx) => …)`.

### Удаляется из контракта (Человек 3)

`getDemoCredentials`, `resetDemoData`, `useDemoDataRevision` (межвкладочная синхронизация `localStorage`), параметр `role` у `login`.

## Схема базы

Миграция `server/migrations/0001_init.sql`. Таблицы: `clinic` (одна строка), `doctors`, `doctor_working_hours` (строка на рабочий день недели), `doctor_absences`, `doctor_schedule_overrides`, `services`, `patients`, `users`, `sessions`, `appointments`, `appointment_events`, `medical_conclusions`, `lab_tests` (показатели — `jsonb`), `call_requests`, `doctor_presence`, `presence_events`, служебная `schema_migrations`.

Главное:

- **Двойное бронирование запрещено самой базой.** У `appointments` два ограничения `EXCLUDE USING gist`: у одного врача и у одного пациента не может быть двух активных (`requested`, `confirmed`) записей с пересекающимся `[starts_at, ends_at)`. Это работает и при одновременных запросах; нарушение превращается в `409 SLOT_TAKEN` или `409 PATIENT_APPOINTMENT_CONFLICT` в общем обработчике ошибок. Создание и перенос выполняются в транзакциях и дополнительно проверяют прошлое время, рабочие часы и отсутствия.
- Запись хранит снимок услуги: `service_name`, `price`, `ends_at`. Правка прайса не меняет старые записи.
- Номер талона — последовательность `appointment_ticket_seq` (`Т-101`, `Т-102`, …).
- Врача с записями, заключениями или анализами удалить нельзя (`RESTRICT`), только закрыть запись (`active = false`). Услуга из истории уходит в архив.
- Удаление врача удаляет и его учётную запись и график.
- Рабочие часы и даты хранятся в часовом поясе клиники, моменты — в `timestamptz`.

## Демо-данные и production

- Миграции создают только структуру. Тест проверяет, что после них в базе нет ни одной строки данных; без данных `GET /api/clinic` отвечает `404 CLINIC_NOT_CONFIGURED`.
- Тестовые данные загружает только `npm run db:seed:dev`. Команда отказывается работать при `NODE_ENV=production` и для любой базы, кроме PGlite и `localhost`/`127.0.0.1`/`::1`.
- В сиде нет паролей открытым текстом: пароль берётся из `DEV_SEED_PASSWORD` или генерируется и выводится один раз. Аккаунты на зарезервированном домене `.test` (`admin@sana.test`, `doctor@sana.test`, `patient@sana.test`, …), все люди и контакты вымышлены.
- `@electric-sql/pglite` — devDependency: в production-установке (`npm ci --omit=dev`) его нет, а конфиг всё равно запрещает `pglite:`.
- `server/tsconfig.json` исключает `db/dev-fixtures.ts` и `db/seed-dev.ts` из production-сборки; `npm run build` сначала очищает `dist/`, чтобы старые артефакты с тестовыми аккаунтами не оставались в выдаче.
- Логи: cookie, `Authorization` и `Set-Cookie` скрыты; тела запросов не логируются; в ошибке 500 пишутся только сообщение, код и стек.
- Все ответы API с `Cache-Control: no-store`.

## Публикация

- Фронтенд Vercel-проект `mak-th9h` использует корень репозитория. API-проект `mak-e3un` использует корень `server` и стандартные Vercel Functions, настроенные в `server/vercel.json`; адаптер `server/api/handler.ts` передаёт запросы Fastify через `inject()`. Отдельного демо-развёртывания не обнаружено.
- Корневой `vercel.ts` проксирует `/api/*` на API-превью с тем же Git ref; в Production использует `https://mak-e3un.vercel.app`. Остальные SPA-маршруты ведут на `index.html`. Это сохраняет cookie-сессию same-origin для браузера.
- Для локальной разработки Vite проксирует `/api` на `http://127.0.0.1:3000`.
- API-проекту нужны `NODE_ENV=production`, `DATABASE_URL` (настоящий PostgreSQL), `CLINIC_TIMEZONE=Asia/Almaty` и `TRUST_PROXY=true` в соответствующих окружениях Preview и Production. Без `DATABASE_URL` приложение завершает запуск с ошибкой; PGlite в production запрещён.
- После подключения базы один раз выполните из `server/`: `npm ci`, `npm run build`, `npm run db:migrate:prod`. Не запускайте `db:seed:dev` на production.
- Первый администратор создаётся `npm run user:create-admin` с `NODE_ENV=production`, значениями `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` или через интерактивный терминал. Пароль не короче 12 символов. Начальные безопасные сведения клиники нужно заполнить отдельно.

## Ограничения и что осталось

- Вход, выход, серверная сессия, права, правила записи, история событий, присутствие врача и создание первого администратора реализованы и покрыты серверными тестами.
- Нет регистрации пациентов и формы редактирования клиники.
- Нет автоматического первоначального заполнения таблицы `clinic`; добавьте только проверенные сведения клиники после миграций.
- Обновление экранов между вкладками в реальном времени (как `storage`-событие в демо) не сделано: экраны перечитывают данные после своих действий. При необходимости — отдельная задача (SSE).
- Ограничение частоты заявок и входа хранится в памяти процесса; в serverless-среде и при нескольких экземплярах оно не является глобальным. Для общей защиты потребуется внешний rate-limit store, например Redis.
- Тесты идут на PGlite. Перед публикацией стоит прогнать их на настоящем PostgreSQL той же версии, что в production: `TEST_DATABASE_URL=postgres://…@localhost/mak_test npm test` (эта база очищается).
