"""The quick versions of the calculations give exactly the numbers of the plain ones."""
from datetime import date, timedelta
import random

from app.forecasting.baseline import InsufficientHistory, predict, predict_days
from app.forecasting.selection import estimate, lagged_rows


def history(days, seed, gaps=False):
    rng, start = random.Random(seed), date(2026, 1, 1)
    return [{"date": start + timedelta(days=n), "sales": rng.randint(0, 60)} for n in range(days) if not gaps or rng.random() > .2]


def plain(rows, day):
    try:
        return predict([row for row in rows if row["date"] < day], day)
    except InsufficientHistory:
        return None


def test_many_days_at_once_are_the_same_as_one_by_one():
    for seed in range(20):
        rows = history(60, seed, gaps=seed % 2 == 1)
        days = [date(2026, 1, 1) + timedelta(days=n) for n in range(70)]
        quick = predict_days(rows, days)
        assert [quick.get(day) for day in days] == [plain(rows, day) for day in days]


def test_ridge_with_ready_rows_is_the_same():
    rows = history(130, 5)
    ready = lagged_rows(rows)
    for size in (98, 110, 129):
        day = rows[size]["date"]
        assert estimate("ridge", rows[:size], day, ready) == estimate("ridge", rows[:size], day)
