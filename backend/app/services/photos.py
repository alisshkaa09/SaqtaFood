"""Uploaded photos are decoded and saved again as a small JPEG, which also drops GPS and other metadata."""
import io

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.heavy import pictures

# Only these decoders ever see an uploaded file.
FORMATS = ["JPEG", "PNG", "WEBP"]
SIZE = (1600, 1600)
# The size written in the file. An ordinary JPEG of a phone is read at a reduced scale.
MAX_SIDE, MAX_JPEG_PIXELS = 12_000, 50_000_000
# The size that really has to fit in memory.
MAX_DECODED_PIXELS = 12_500_000


def check_size(picture):
    if max(picture.size) > MAX_SIDE or picture.width * picture.height > MAX_JPEG_PIXELS:
        raise ValueError()
    # A progressive JPEG keeps the whole picture in memory even when a small one is wanted.
    if picture.info.get("progressive") and picture.width * picture.height > MAX_DECODED_PIXELS:
        raise ValueError()
    picture.draft("RGB", SIZE)
    if picture.width * picture.height > MAX_DECODED_PIXELS:
        raise ValueError()


def normalize_photo(content: bytes, max_mb: int) -> bytes:
    if len(content) > max_mb * 1024 * 1024:
        raise HTTPException(413, f"Фото должно быть не больше {max_mb} МБ")
    try:
        with pictures.place("photo"), Image.open(io.BytesIO(content), formats=FORMATS) as original:
            check_size(original)
            original.thumbnail(SIZE)
            output = io.BytesIO()
            ImageOps.exif_transpose(original).convert("RGB").save(output, format="JPEG", quality=85)
            return output.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise HTTPException(422, "Нужно корректное изображение JPEG, PNG или WebP обычного размера") from None
