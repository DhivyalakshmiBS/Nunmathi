"""Study-material upload + text extraction tests (TXT, MD, DOCX, PDF)."""
from __future__ import annotations

import io


def _upload(actor, filename, data: bytes, content_type="application/octet-stream"):
    return actor.client.post(
        "/api/extract-text",
        data={"file": (io.BytesIO(data), filename, content_type)},
        headers=actor.h(),
        content_type="multipart/form-data",
    )


def test_txt_and_markdown_upload(student):
    r = _upload(student, "notes.txt", "Photosynthesis converts light energy.\nChlorophyll absorbs light.".encode())
    assert r.status_code == 200
    body = r.get_json()
    assert body["filename"] == "notes.txt"
    assert "Photosynthesis converts light energy." in body["text"]
    assert body["chars"] == len(body["text"]) and body["truncated"] is False

    r = _upload(student, "notes.md", "# Heading\n\n- Point one\n- Point two".encode())
    assert r.status_code == 200 and "Point one" in r.get_json()["text"]


def test_docx_upload(student):
    import docx

    document = docx.Document()
    document.add_paragraph("Osmosis is the movement of water across a semi-permeable membrane.")
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "Term"
    table.cell(0, 1).text = "Osmosis"
    buf = io.BytesIO()
    document.save(buf)
    r = _upload(student, "biology.docx", buf.getvalue())
    assert r.status_code == 200
    text = r.get_json()["text"]
    assert "Osmosis is the movement of water" in text
    assert "Term | Osmosis" in text


def test_pdf_upload(student):
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, "Newton's first law: an object stays at rest unless acted upon.")
    c.showPage()
    c.drawString(72, 720, "Second page content about inertia and force.")
    c.save()
    r = _upload(student, "physics.pdf", buf.getvalue(), "application/pdf")
    assert r.status_code == 200
    text = r.get_json()["text"]
    assert "Newton's first law" in text
    assert "Second page content" in text


def test_empty_text_pdf_rejected(student):
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.rect(10, 10, 100, 100)  # shapes only, no text
    c.save()
    r = _upload(student, "scan.pdf", buf.getvalue(), "application/pdf")
    assert r.status_code == 422 and r.get_json()["error"]["code"] == "empty_file"


def test_upload_validation(student, staff):
    assert _upload(student, "virus.exe", b"MZ").status_code == 400
    assert _upload(student, "empty.txt", b"").status_code == 400
    r = student.client.post("/api/extract-text", data={}, headers=student.h(), content_type="multipart/form-data")
    assert r.status_code == 400 and r.get_json()["error"]["code"] == "no_file"
    # corrupted pdf / docx
    assert _upload(student, "broken.pdf", b"not a pdf at all").status_code == 422
    assert _upload(student, "broken.docx", b"not a docx").status_code == 422
    # staff can also upload material for visual learning
    assert _upload(staff, "staff-notes.txt", b"Staff study notes").status_code == 200
    # unauthenticated uploads are rejected
    r = student.app.test_client().post("/api/extract-text", data={"file": (io.BytesIO(b"x"), "a.txt")},
                                       content_type="multipart/form-data")
    assert r.status_code == 401


def test_upload_truncates_long_text(student):
    r = _upload(student, "long.txt", ("word " * 20000).encode())
    assert r.status_code == 200
    body = r.get_json()
    assert body["truncated"] is True
    assert len(body["text"]) == 60000
