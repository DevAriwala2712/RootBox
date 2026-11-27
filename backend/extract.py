"""Bounded file decoding, run in a separate process by the worker."""
import json
import re
import sys
import zipfile
from pathlib import Path

from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException
from PIL import Image, ImageOps
from pypdf import PdfReader
from pypdf.errors import PyPdfError

MAX_TEXT = 100_000
MAX_XML = 4 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 20_000_000
WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
RULES = {
    "finance": r"invoice|receipt|budget|expenses?|finance|payroll",
    "legal": r"contract|agreement|legal",
    "research": r"research|study|analysis",
    "design": r"design|brand|logo|wireframe",
    "operations": r"meeting|minutes|operations",
}


class InvalidFile(ValueError):
    pass


def tags_for(name, text, kind):
    content = (name + " " + text).casefold()
    tags = [tag for tag, words in RULES.items() if re.search(r"\b(?:" + words + r")\b", content)]
    category = {"Image": "image", "CSV": "data", "JSON": "data", "Other": "file"}.get(kind, "document")
    return [*(tags or ["general"]), category]


def pdf_text(path):
    try:
        reader = PdfReader(path)
        if reader.is_encrypted:
            raise InvalidFile("Encrypted PDFs cannot be processed.")
        parts = []
        remaining = MAX_TEXT
        for page in reader.pages[:25]:
            part = page.extract_text()[:remaining]
            parts.append(part)
            remaining -= len(part)
            if remaining <= 0:
                break
        text = "\n".join(parts).strip()
        if not text:
            return "", "No embedded text found. A scanned PDF may require OCR."
        note = "Text preview is limited to the first 25 pages and 100,000 characters." if len(reader.pages) > 25 or remaining <= 0 else None
        return text, note
    except (PyPdfError, OSError, ValueError) as exc:
        if isinstance(exc, InvalidFile):
            raise
        raise InvalidFile("The PDF could not be read.") from exc


def docx_text(path):
    with zipfile.ZipFile(path) as archive:
        try:
            entry = archive.getinfo("word/document.xml")
        except KeyError:
            return None
        if entry.flag_bits & 1 or entry.file_size > MAX_XML:
            raise InvalidFile("The Word document is encrypted or exceeds the extraction limit.")
        with archive.open(entry) as stream:
            root = ElementTree.fromstring(stream.read(MAX_XML + 1))
    if root.tag != WORD_NS + "document":
        raise InvalidFile("The Word document has an invalid structure.")
    return "\n".join(
        "".join(node.text or "" for node in paragraph.iter(WORD_NS + "t"))
        for paragraph in root.iter(WORD_NS + "p")
    )


def extract(path, name, thumbnail):
    extension = Path(name).suffix.lower()
    with path.open("rb") as file:
        signature = file.read(16)
    text, note, image_metadata = "", None, {}
    if signature.startswith(b"%PDF-"):
        kind = "PDF"
        text, note = pdf_text(path)
    elif signature.startswith(b"PK"):
        try:
            document = docx_text(path)
        except (zipfile.BadZipFile, RuntimeError, ElementTree.ParseError, DefusedXmlException) as exc:
            raise InvalidFile("The archive or Word document could not be read.") from exc
        kind = "Document" if document is not None else "Archive"
        text = document or ""
        if document is None:
            note = "Archive stored with metadata only."
    elif signature.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8", b"GIF87a", b"GIF89a")) or signature.startswith(b"RIFF") and signature[8:12] == b"WEBP":
        kind = "Image"
        try:
            with Image.open(path) as image:
                width, height = image.size
                if width * height > Image.MAX_IMAGE_PIXELS:
                    raise InvalidFile("Image exceeds the 20 megapixel processing limit.")
                image_metadata = {"width": width, "height": height, "format": image.format}
                corrected = ImageOps.exif_transpose(image)
                corrected.thumbnail((320, 320))
                corrected.convert("RGB").save(thumbnail, format="JPEG", quality=80)
        except (OSError, Image.DecompressionBombError) as exc:
            raise InvalidFile("The image is corrupt or too large to decode.") from exc
    elif extension in {".txt", ".md", ".csv", ".json"}:
        kind = {".csv": "CSV", ".json": "JSON"}.get(extension, "Text")
        try:
            with path.open(encoding="utf-8-sig") as file:
                text = file.read(MAX_TEXT + 1)
        except UnicodeError as exc:
            raise InvalidFile("Text files must use UTF-8 encoding.") from exc
        if "\0" in text:
            raise InvalidFile("The selected text file contains binary data.")
    elif extension in {".pdf", ".docx", ".png", ".jpg", ".jpeg", ".gif", ".webp"}:
        raise InvalidFile("The file contents do not match a supported document or image format.")
    else:
        kind, note = "Other", "This format was stored with metadata only."
    if len(text) > MAX_TEXT:
        note = "Text preview is limited to 100,000 characters."
    text = text[:MAX_TEXT].replace("\0", "")
    return {"type": kind, "tags": tags_for(name, text, kind), "text": text, "note": note, "metadata": image_metadata}


def main():
    if sys.platform == "linux":
        import resource

        limit = 384 * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
    source, name, thumbnail = sys.argv[1:]
    try:
        result = extract(Path(source), name, Path(thumbnail))
    except (InvalidFile, MemoryError) as exc:
        result = {"error": str(exc) or "File exceeded the extraction memory limit."}
    print(json.dumps(result))


if __name__ == "__main__":
    main()
