# SaqtaFood

Сколько печь завтра — и куда деть то, что осталось сегодня.

**Сайт:** https://saqtafood.vercel.app · **Как работает ИИ:** https://saqtafood.vercel.app/ai

Каждый вечер пекарня решает, сколько хлеба, булочек и выпечки печь на завтра. Обычно — на глаз или «как вчера».
Испекли больше — остаток уходит в списание. Испекли меньше — покупатель ушёл к соседям. Мы делаем так, чтобы
пекарня реже ошибалась в обе стороны.

## Что умеет

**SaqtaFood Forecast** — план выпечки на завтра и на неделю по каждому товару.
Пекарня загружает историю продаж (CSV или XLSX), а сервис показывает, сколько печь, насколько он ошибался
на прошлых днях и чем это лучше, чем «как вчера». Если истории нет, можно начать с короткой анкеты.

**SaqtaFood Save** — если к вечеру остаётся лишнее, пекарня выставляет его со скидкой.
Покупатель бронирует, приходит и забирает заказ по коду. Благотворительные организации тоже могут оставить заявку.

Интерфейс на казахском, русском и английском.

## Как работает прогноз

Для каждого товара соревнуются пять методов:

1. «как вчера»;
2. среднее за 7 дней;
3. тот же день недели;
4. взвешенное среднее по дням недели;
5. ридж-регрессия по прошлым продажам и дню недели.

Побеждает тот, кто меньше ошибался на прошлых днях. Последние 7 дней модель не видит вообще — на них мы
честно считаем ошибку (MAE, RMSE, WAPE) и показываем её пекарю. Для выбора метода нужно от 28 дней истории,
для регрессии — от 98.

Прогноз — это подсказка. Решение всегда принимает человек: пекарь может поменять запас и любое число.
Модель своя, на NumPy, без внешних ИИ-сервисов, и персональные данные в неё не попадают.

Код выбора модели — [`backend/app/forecasting/selection.py`](backend/app/forecasting/selection.py).

## Насколько точно

Реальных продаж пекарен у нас пока нет, поэтому точность мы проверяли на **синтетических данных**:
6 товаров × 200 дней, 48 недельных прогнозов. Ошибка WAPE — **15,5 %** против **21,9 %** у метода «как вчера».
Это проверка метода, а не результат в настоящей пекарне. Реальную точность измерим в пилоте.

Повторить замер: `cd backend` → `.venv/Scripts/python ../scripts/measure_accuracy.py`.

## Деньги

Forecast — тариф Business: 15 000 ₸ в месяц за точку, первые 14 дней бесплатно (до 3 точек).
Save для покупателей бесплатный. Оплата сейчас работает в тестовом режиме, подробнее — [docs/BILLING.md](docs/BILLING.md).

## От команды

_Здесь будет текст команды._

## Стек

Backend: Python, FastAPI, SQLAlchemy, Alembic, pandas, NumPy. Frontend: Next.js 16, React 19, TypeScript, Tailwind.
Хостинг: Vercel (сайт), Render (API), Neon (PostgreSQL). Локально хватает SQLite.

## Запустить у себя

Нужны **Python 3.12** и **Node.js 24**. Команды для Windows PowerShell, из корня репозитория.

Установка:

```powershell
py -3.12 -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.lock.txt
npm ci --prefix frontend
Copy-Item backend/.env.example backend/.env
```

Терминал 1 — API:

```powershell
cd backend
.venv/Scripts/python.exe -m alembic upgrade head
.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Терминал 2 — сайт:

```powershell
cd frontend
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:8001/api'
npm run dev -- --port 3000
```

Откройте http://127.0.0.1:3000 и зарегистрируйтесь. Документация API — http://127.0.0.1:8001/docs.
На Linux и macOS вместо `.venv/Scripts/python.exe` пишите `.venv/bin/python`.

Все настройки сервера — [docs/CONFIGURATION.md](docs/CONFIGURATION.md). Как выложить в интернет и создать
демо-пекарню — [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Проверки

```powershell
cd backend
.venv/Scripts/python.exe -m ruff check app tests
.venv/Scripts/python.exe -m pytest -q
```

```powershell
cd frontend
npm run lint
npm run typecheck
npm test
npm run build
```
