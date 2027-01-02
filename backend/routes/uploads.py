"""Study-material text extraction from uploaded PDF / DOCX / TXT files."""
from __future__ import annotations

import io
import os

from flask import Blueprint, jsonify, request

from ..errors import APIError
from ..security import auth_required

uploads_bp = Blueprint("uploads", __name__, url_prefix="/api")

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md", ".markdown", ".text"}
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_TEXT_CHARS = 60000
MAX_PDF_PAGES = 60


def _extract_pdf(data: bytes) -> str:
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(data))
    except Exception:
        raise APIError("This PDF could not be opened. It may be corrupted.", 422, "unreadable_file")
    if getattr(reader, "is_encrypted", False):
        try:
            if reader.decrypt("") == 0:
                raise APIError("This PDF is password-protected. Remove the password and upload it again.",
                               422, "unreadable_file")
        except APIError:
            raise
        except Exception:
            raise APIError("This PDF is password-protected and cannot be read.", 422, "unreadable_file")
    parts: list[str] = []
    for page in reader.pages[:MAX_PDF_PAGES]:
        try:
            parts.append(page.extract_text() or "")
        except Exception:
            continue
    return "\n".join(parts)


def _extract_docx(data: bytes) -> str:
    try:
        import docx
        document = docx.Document(io.BytesIO(data))
    except Exception:
        raise APIError("This DOCX file could not be opened. It may be corrupted.", 422, "unreadable_file")
    parts = [p.text for p in document.paragraphs if p.text and p.text.strip()]
    for table in document.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells if c.text and c.text.strip()]
            if cells:
                parts.append(" | ".join(cells))
    return "\n".join(parts)


@uploads_bp.post("/extract-text")
@auth_required
def extract_text():
    file = request.files.get("file")
    if file is None or not file.filename:
        raise APIError("Choose a file to upload (PDF, DOCX, TXT or MD).", 400, "no_file")
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise APIError("Unsupported file type. Upload a PDF, DOCX, TXT or Markdown file.", 400,
                       "unsupported_file_type")
    data = file.stream.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise APIError("The file is too large. The maximum size is 5 MB.", 413, "payload_too_large")
    if not data:
        raise APIError("The uploaded file is empty.", 400, "empty_file")

    if ext == ".pdf":
        text = _extract_pdf(data)
    elif ext == ".docx":
        text = _extract_docx(data)
    else:
        text = data.decode("utf-8-sig", errors="replace")

    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        message = ("No selectable text was found in this file. If it is a scanned PDF, paste the text manually."
                   if ext == ".pdf" else "No text could be read from this file.")
        raise APIError(message, 422, "empty_file")
    truncated = len(text) > MAX_TEXT_CHARS
    return jsonify({
        "filename": file.filename[:120],
        "text": text[:MAX_TEXT_CHARS],
        "chars": len(text[:MAX_TEXT_CHARS]),
        "truncated": truncated,
    })
