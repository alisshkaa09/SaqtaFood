"""Checks of an uploaded table before a parser sees it.

A tiny file can be prepared so that reading it takes minutes or all the memory of the server,
so the real content is measured first. Nothing here trusts the sizes written inside the file.
"""
import csv
import io
from itertools import islice
import re
import zlib
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile

from fastapi import HTTPException

MAX_EXPANDED_BYTES = 32 * 1024 * 1024
MAX_PARTS = 2000
# 5000 rows of 50 columns on all sheets together.
MAX_CELLS = 250_000
# Tags that do not belong to cells: styles, names, formatted text.
MAX_OTHER_TAGS = 150_000
TAGS_PER_CELL = 6
MAX_CELL_TEXT = 2000
MAX_TEXT = 4_000_000

CELL = re.compile(rb"<(?:[\w.-]+:)?c[\s/>]")
ENCODING = re.compile(rb"<\?xml[^>]*encoding\s*=\s*[\"']([^\"']+)")


class UnsafeFile(ValueError):
    pass


def check_workbook(content: bytes):
    """Unpack every part in pieces and count what a parser would have to build."""
    try:
        with ZipFile(io.BytesIO(content)) as archive:
            parts = archive.infolist()
            if len(parts) > MAX_PARTS:
                raise UnsafeFile("parts")
            expanded = cells = tags = 0
            for part in parts:
                if part.compress_type not in (ZIP_STORED, ZIP_DEFLATED):
                    raise UnsafeFile("compression")
                with archive.open(part) as stream:
                    tail, markup = b"", None
                    while piece := stream.read(256 * 1024):
                        expanded += len(piece)
                        if expanded > MAX_EXPANDED_BYTES:
                            raise UnsafeFile("size")
                        if markup is None:
                            start = piece.removeprefix(b"\xef\xbb\xbf").lstrip()
                            # Another alphabet would hide the tags from the count below.
                            if start.startswith((b"\xff\xfe", b"\xfe\xff", b"\x00<")):
                                raise UnsafeFile("encoding")
                            markup = start.startswith(b"<")
                            declared = ENCODING.match(start) if markup else None
                            if declared and declared[1].lower() not in (b"utf-8", b"utf8", b"us-ascii"):
                                raise UnsafeFile("encoding")
                        if not markup:
                            continue
                        window = tail + piece
                        if b"\x00" in piece or b"<!DOCTYPE" in window or b"<!ENTITY" in window:
                            raise UnsafeFile("markup")
                        # The last bytes are looked at again with the next piece, so nothing is cut in half.
                        keep = window.rfind(b"<", max(0, len(window) - 64))
                        ready, tail = (window[:keep], window[keep:]) if keep >= 0 else (window, b"")
                        cells += len(CELL.findall(ready))
                        tags += ready.count(b"<")
                        if cells > MAX_CELLS or tags > MAX_OTHER_TAGS + TAGS_PER_CELL * cells:
                            raise UnsafeFile("cells")
                    if markup:
                        cells += len(CELL.findall(tail))
                        tags += tail.count(b"<")
    except UnsafeFile:
        raise HTTPException(413, "В таблице слишком много данных или необычное содержимое. Сохраните нужный лист отдельным файлом CSV или обычным XLSX.") from None
    except (BadZipFile, zlib.error, OSError, EOFError, RuntimeError, NotImplementedError, ValueError):
        raise HTTPException(422, "Не удалось прочитать XLSX. Экспортируйте таблицу как обычный XLSX без пароля или CSV UTF-8.") from None


def check_text(rows):
    """Cells may point to one shared long text many times, so the total is counted over cells."""
    total = 0
    for row in rows:
        for value in row:
            if isinstance(value, str):
                total += len(value)
                if len(value) > MAX_CELL_TEXT or total > MAX_TEXT:
                    raise HTTPException(422, "В ячейках слишком длинный текст. Оставьте в таблице только даты, товары и количества.")


def delimiter(text: str) -> str:
    """The separator that splits the first lines into the same number of columns."""
    sample, best, chosen = text[:8192], (0, 0), ","
    for mark in (";", ",", "\t"):
        try:
            widths = [len(row) for row in islice(csv.reader(io.StringIO(sample), delimiter=mark, skipinitialspace=True), 20) if row]
        except csv.Error:
            continue
        if len(widths) > 1 and len(text) > len(sample):
            widths.pop()  # this line may be cut in the middle
        if not widths or widths[0] < 2:
            continue
        score = (widths.count(widths[0]), widths[0])
        if score > best:
            best, chosen = score, mark
    return chosen
