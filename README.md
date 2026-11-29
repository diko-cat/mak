# Клиника «Сана»

Фронтенд клиники: React, TypeScript, Vite и Tailwind CSS. Данные и серверная сессия предоставляются API из `server/`.

## Запуск локально

Для фронтенда требуется Node.js 20.19 или новее; backend запускается на Node.js 22.x.

В первом терминале запустите API:

```powershell
cd server
npm install
Copy-Item .env.example .env
npm run db:seed:dev
npm run dev
```

Для разработки сервер автоматически применяет миграции. Сид заполняет только локальную базу разработки; он не предназначен для production. Переменные окружения и подключение PostgreSQL описаны в [`server/.env.example`](./server/.env.example) и [`docs/backend.md`](./docs/backend.md).

Во втором терминале из корня репозитория запустите фронтенд:

```powershell
npm install
npm run dev
```

Vite проксирует `/api` на `http://127.0.0.1:3000`. Production-сборку проверьте командой `npm run build`, локально просмотрите её через `npm run preview`.

## Сервер и база данных

Полный контракт API, переменные окружения и ограничения сида описаны в [`docs/backend.md`](./docs/backend.md). Основные команды из каталога `server/`:

```powershell
npm run db:migrate
npm run db:seed:dev
npm run build
npm run db:migrate:prod
npm start
npm test
```

`db:seed:dev` разрешён только для локальной разработки. Для production задайте `NODE_ENV=production`, `DATABASE_URL` и остальные необходимые серверные переменные согласно `server/.env.example`; production-база наполняется отдельно, не сидом.

## Публикация на Vercel

Фронтенд и API развёртываются отдельными Vercel-проектами: `mak-th9h` использует корень репозитория, `mak-e3un` — папку `server`. `server/vercel.json` выбирает стандартные Vercel Functions и направляет `/api/*` в адаптер `server/api/handler.ts`, который вызывает Fastify через `inject()` без сетевого listener. Корневой `vercel.ts` проксирует `/api/*` на API-превью той же Git-ветки; в Production запросы идут на `https://mak-e3un.vercel.app`. Браузер обращается к API через домен фронтенда, поэтому cookie сессии остаётся same-origin.

В проекте API для Preview и Production задайте `NODE_ENV=production`, `DATABASE_URL` с PostgreSQL, `CLINIC_TIMEZONE=Asia/Almaty` и `TRUST_PROXY=true`. Без настоящего `DATABASE_URL` сервер не запускается; локальный PGlite для Vercel запрещён. Секреты добавляйте только в Environment Variables Vercel, не в Git.

После подключения базы один раз примените миграции из `server/`: `npm ci`, `npm run build`, затем `npm run db:migrate:prod` с production `DATABASE_URL`. Production не заполняется демо-сидом. Создайте первого администратора командой `npm run user:create-admin` с `NODE_ENV=production` и параметрами `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` либо через интерактивный терминал; затем заполните запись клиники отдельно.

## Страницы

- `/` — главная и публичная информация о клинике.
- `/about`, `/services`, `/doctors`, `/contacts`, `/privacy` — публичные страницы.
- `/login` — вход в кабинет.
- `/patient` — кабинет пациента и запись на приём.
- `/doctor` — кабинет врача.
- `/admin` — кабинет администратора.
