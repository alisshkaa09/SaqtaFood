# Настройки сервера (переменные окружения)

Backend читает `backend/.env`, когда запускается из папки `backend/`. Секреты хранятся только на сервере и в панелях хостинга.

| Переменная | По умолчанию / назначение |
| --- | --- |
| `DATABASE_URL` | `sqlite:///./saqta.db`; локальная БД |
| `WORKSPACE_MODE` | `real`; обычная работа с отдельными организациями |
| `AUTO_SEED_DEMO` | `false`; синтетическое наполнение только при явном включении в режиме `demo` |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000`; адреса интерфейса, список через запятую или JSON |
| `SAQTA_TIMEZONE` | `Asia/Qyzylorda`; календарные даты продукта |
| `AUTH_SESSION_HOURS` | `168`; срок действия сессии |
| `AUTH_REGISTRATION_ENABLED` | `true`; разрешить регистрацию |
| `ADMIN_TOKEN` | пусто — `/api/admin/*` отключён; задайте отдельный случайный секрет для оператора |
| `RATE_LIMIT_ENABLED` | `true`; ограничение попыток |
| `RATE_LIMIT_MAX_KEYS` | `10000`; максимум ключей лимитера в памяти |
| `RATE_LIMIT_PICKUP_MAX_ATTEMPTS` | `5`; попыток ввода кода выдачи для одного заказа |
| `RATE_LIMIT_PICKUP_WINDOW_SECONDS` | `300`; окно ограничения кода, секунды |
| `LOGIN_MAX_ATTEMPTS` | `10`; попыток входа для IP и для email |
| `LOGIN_WINDOW_SECONDS` | `300`; окно ограничения входа, секунды |
| `REGISTER_MAX_ATTEMPTS` | `5`; попыток регистрации с одного IP |
| `REGISTER_WINDOW_SECONDS` | `3600`; окно ограничения регистрации, секунды |
| `FORECAST_REQUIRES_SUBSCRIPTION` | `true`; анализ доступен на пробном или оплаченном тарифе |
| `TRIAL_DAYS`, `TIPTOP_*`, `SELLER_*`, `SMTP_*`, `PUBLIC_URL`, `BILLING_*` | оплата и почта, см. [BILLING.md](BILLING.md) и `backend/.env.example` |
| `DEMO_ANCHOR_DATE` | не задана; дата `YYYY-MM-DD` для воспроизводимых синтетических примеров |
| `LLM_BASE_URL` | пусто; необязательный сервер объяснений, прогноз работает без него |
| `LLM_MODEL` | `Qwen/Qwen3-0.6B`; модель сервера объяснений |
| `LLM_API_KEY` | пусто; ключ сервера объяснений |
| `NEXT_PUBLIC_API_URL` | переменная frontend; локально `http://127.0.0.1:8001/api` |

Лимитер живёт в памяти одного процесса и сбрасывается при перезапуске. Ответ при превышении — `429` с `Retry-After`.
Операторские запросы ограничены 60 попытками в минуту на IP.

Админ-API: `Authorization: Bearer <ADMIN_TOKEN>`, методы `GET /api/admin/pending`, `POST /api/admin/approve`,
`POST /api/admin/reset-password`. Сброс пароля завершает все сессии пользователя. Подробнее — [OPERATOR.md](OPERATOR.md)
и `scripts/saqta_operator.py`.
