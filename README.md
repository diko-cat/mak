# Клиника «Сана»

Фронтенд клиники: React, TypeScript, Vite и Tailwind CSS. Данные и серверная сессия предоставляются API из `server/`.

## Запуск локально

Требуется Node.js версии 20.19 или новее.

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

Используется один Vercel-проект `mak`, отдельного демо-развёртывания нет. В `vercel.json` API проксируется первым правилом. Перед публикацией замените `https://<адрес-сервера>` на реальный HTTPS-адрес развернутого API-сервера. Серверу также потребуется конфигурация доверия к прокси (`TRUST_PROXY=true`); секреты задаются в окружении хостинга.

## Страницы

- `/` — главная и публичная информация о клинике.
- `/about`, `/services`, `/doctors`, `/contacts`, `/privacy` — публичные страницы.
- `/login` — вход в кабинет.
- `/patient` — кабинет пациента и запись на приём.
- `/doctor` — кабинет врача.
- `/admin` — кабинет администратора.
