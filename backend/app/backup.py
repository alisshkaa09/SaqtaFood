"""Save or restore a database copy.

    python -m app.backup save copy.zip
    python -m app.backup restore copy.zip     # only into an empty database after "alembic upgrade head"
"""
import argparse
from pathlib import Path

from app.db.session import engine
from app.services import backup


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=["save", "restore"])
    parser.add_argument("file", type=Path)
    args = parser.parse_args()
    if args.action == "save":
        if args.file.exists():
            parser.error("Такой файл уже есть")
        args.file.write_bytes(backup.save(engine))
        print(f"Копия сохранена: {args.file}")
        return
    try:
        rows = backup.restore(engine, args.file.read_bytes())
    except ValueError as problem:
        parser.error(str(problem))
    print(f"Восстановлено записей: {sum(rows.values())}")


if __name__ == "__main__":
    main()
