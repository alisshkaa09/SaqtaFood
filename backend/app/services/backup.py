"""Portable copy of the database: one ZIP with a JSON-lines file per table.

Works the same for SQLite and Postgres and needs no database tools. Sessions, reset links and the
error journal are left out. The archive holds personal data, so it belongs on a private computer only.
"""
import base64
from datetime import date, datetime
import io
import json
import zipfile

from sqlalchemy import func, insert, select, text

from app.core.config import now_utc
from app.db.session import Base

SKIP = {"auth_sessions", "password_reset_tokens", "error_events"}


def tables():
    return [table for table in Base.metadata.sorted_tables if table.name not in SKIP]


def encode(value):
    if isinstance(value, datetime):
        return {"$t": value.isoformat()}
    if isinstance(value, date):
        return {"$d": value.isoformat()}
    if isinstance(value, bytes | memoryview):
        return {"$b": base64.b64encode(bytes(value)).decode()}
    return value


def decode(value):
    if isinstance(value, dict) and len(value) == 1:
        (kind, content), = value.items()
        if kind == "$t":
            return datetime.fromisoformat(content)
        if kind == "$d":
            return date.fromisoformat(content)
        if kind == "$b":
            return base64.b64decode(content)
    return value


def revision(connection):
    return connection.scalar(text("SELECT version_num FROM alembic_version")) if connection.dialect.has_table(connection, "alembic_version") else None


def save(engine) -> bytes:
    output = io.BytesIO()
    counts = {}
    with engine.connect() as connection:
        if connection.dialect.name == "postgresql":
            # One consistent moment for all tables while bakeries keep working.
            connection = connection.execution_options(isolation_level="REPEATABLE READ")
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
            for table in tables():
                counts[table.name] = 0
                with archive.open(f"{table.name}.jsonl", "w") as target:
                    for row in connection.execute(select(table).order_by(*table.primary_key.columns)).mappings():
                        target.write(json.dumps({key: encode(value) for key, value in row.items()}, ensure_ascii=False).encode() + b"\n")
                        counts[table.name] += 1
            archive.writestr("about.json", json.dumps({"created_at": now_utc().isoformat(), "revision": revision(connection), "rows": counts}, indent=1))
    return output.getvalue()


def restore(engine, content: bytes) -> dict:
    """Into an empty database that already has the same schema (alembic upgrade head)."""
    with zipfile.ZipFile(io.BytesIO(content)) as archive, engine.begin() as connection:
        about = json.loads(archive.read("about.json"))
        if about["revision"] != revision(connection):
            raise ValueError("Версия базы не совпадает с копией. Выполните alembic upgrade до версии " + str(about["revision"]))
        for table in tables():
            if connection.scalar(select(func.count()).select_from(table)):
                raise ValueError(f"База не пустая: в таблице {table.name} есть записи. Копия не восстановлена.")
        for table in tables():
            rows = [{key: decode(value) for key, value in json.loads(line).items()} for line in archive.read(f"{table.name}.jsonl").splitlines()]
            for start in range(0, len(rows), 500):
                connection.execute(insert(table), rows[start:start + 500])
            if rows and connection.dialect.name == "postgresql" and "id" in table.columns:
                connection.execute(text(f"SELECT setval(pg_get_serial_sequence('{table.name}', 'id'), (SELECT max(id) FROM {table.name}))"))
        return about["rows"]
