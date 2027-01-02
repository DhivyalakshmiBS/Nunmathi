"""Downloadable question-set exports: PDF, DOCX, TXT and JSON."""
from __future__ import annotations

import io
import json
from datetime import datetime, timezone
from xml.sax.saxutils import escape

from ..config import BLOOM_LEVELS, DIFFICULTY_LEVELS, PROJECT_ROOT
from ..utils import to_iso

KIND_LABELS = {
    "mcq": "Multiple Choice Questions",
    "short": "Short Answer Questions",
    "long": "Long Answer Questions",
    "bank": "Custom Question Bank",
}

_FONT_DIR = PROJECT_ROOT / "backend" / "assets" / "fonts"
_fonts_ready = False


def _ensure_fonts() -> None:
    global _fonts_ready
    if _fonts_ready:
        return
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    pdfmetrics.registerFont(TTFont("NunSans", str(_FONT_DIR / "DejaVuSans.ttf")))
    pdfmetrics.registerFont(TTFont("NunSans-Bold", str(_FONT_DIR / "DejaVuSans-Bold.ttf")))
    pdfmetrics.registerFont(TTFont("NunSans-Oblique", str(_FONT_DIR / "DejaVuSans-Oblique.ttf")))
    pdfmetrics.registerFont(TTFont("NunSans-BoldOblique", str(_FONT_DIR / "DejaVuSans-BoldOblique.ttf")))
    pdfmetrics.registerFont(TTFont("NunMono", str(_FONT_DIR / "DejaVuSansMono.ttf")))
    pdfmetrics.registerFontFamily("NunSans", normal="NunSans", bold="NunSans-Bold",
                                  italic="NunSans-Oblique", boldItalic="NunSans-BoldOblique")
    _fonts_ready = True


def _meta_lines(qs) -> list[tuple[str, str]]:
    content = qs.content or {}
    summary = content.get("summary", {})
    rows = [("Subject", qs.subject), ("Topic", qs.topic)]
    if qs.subtopic:
        rows.append(("Subtopic", qs.subtopic))
    if qs.unit:
        rows.append(("Unit", qs.unit))
    rows.append(("Total questions", str(summary.get("total_questions", len(content.get("questions", []))))))
    rows.append(("Total marks", str(summary.get("total_marks", ""))))
    bloom = summary.get("bloom_distribution", {})
    if bloom:
        rows.append(("Bloom's Taxonomy", " · ".join(f"{lvl}: {bloom.get(lvl, 0)}" for lvl in BLOOM_LEVELS)))
    diff = summary.get("difficulty_distribution", {})
    if diff:
        rows.append(("Difficulty", " · ".join(f"{d.capitalize()}: {diff.get(d, 0)}" for d in DIFFICULTY_LEVELS)))
    return rows


def _generated_label() -> str:
    return datetime.now(timezone.utc).strftime("%d %b %Y, %H:%M UTC")


def _q_heading(i: int, q: dict) -> str:
    mark_word = "mark" if int(q.get("marks", 1)) == 1 else "marks"
    type_label = {"mcq": "MCQ", "short": "Short answer", "long": "Long answer"}.get(q.get("question_type"), "")
    return f"Q{i}  ·  {q.get('marks', 1)} {mark_word}  ·  {q.get('bloom_level', '')}  ·  {str(q.get('difficulty', '')).capitalize()}  ·  {type_label}"


# ==========================================================================
# PDF (reportlab)
# ==========================================================================
def _pdf(qs, include_answers: bool) -> bytes:
    _ensure_fonts()
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle, KeepTogether

    ink = colors.HexColor("#0f172a")
    muted = colors.HexColor("#64748b")
    accent = colors.HexColor("#4f46e5")
    green = colors.HexColor("#047857")
    line = colors.HexColor("#e2e8f0")
    soft = colors.HexColor("#f8fafc")

    base = ParagraphStyle("base", fontName="NunSans", fontSize=10, leading=14.5, textColor=ink,
                          alignment=TA_LEFT, spaceAfter=3)
    brand = ParagraphStyle("brand", parent=base, fontName="NunSans-Bold", fontSize=9, textColor=accent,
                           spaceAfter=1)
    title = ParagraphStyle("title", parent=base, fontName="NunSans-Bold", fontSize=19, leading=24,
                           spaceAfter=2)
    subtitle = ParagraphStyle("subtitle", parent=base, fontSize=10.5, textColor=muted, spaceAfter=2)
    qhead = ParagraphStyle("qhead", parent=base, fontName="NunSans-Bold", fontSize=8.5, textColor=accent,
                           spaceBefore=9, spaceAfter=2)
    qtext = ParagraphStyle("qtext", parent=base, fontName="NunSans-Bold", fontSize=10.5, leading=15,
                           spaceAfter=3)
    option = ParagraphStyle("option", parent=base, leftIndent=10, spaceAfter=1.5)
    answer = ParagraphStyle("answer", parent=base, leftIndent=10, textColor=green, spaceAfter=2)
    explain = ParagraphStyle("explain", parent=base, leftIndent=10, textColor=muted, fontSize=9.2,
                             leading=13, spaceAfter=2)
    small = ParagraphStyle("small", parent=base, fontSize=8.5, textColor=muted, leading=12)
    meta_val = ParagraphStyle("metaval", parent=base, fontSize=9, leading=12.5, spaceAfter=0)
    meta_key = ParagraphStyle("metakey", parent=base, fontName="NunSans-Bold", fontSize=8.5, leading=12.5,
                              textColor=muted, spaceAfter=0)

    def P(text: str, style) -> Paragraph:
        safe = escape(str(text or "")).replace("\n", "<br/>")
        return Paragraph(safe, style)

    story = []
    story.append(P("NUNMATHI", brand))
    story.append(P(KIND_LABELS.get(qs.kind, "Question Set").upper(), brand))
    story.append(P(qs.title or f"{qs.subject} — {qs.topic}", title))
    story.append(P(f"Generated {_generated_label()}", subtitle))
    story.append(Spacer(1, 3 * mm))

    meta_rows = [[P(k, meta_key), P(v, meta_val)] for k, v in _meta_lines(qs)]
    meta_table = Table(meta_rows, colWidths=[34 * mm, 138 * mm])
    meta_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), soft),
        ("BOX", (0, 0), (-1, -1), 0.6, line),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, line),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 2 * mm))
    if include_answers:
        story.append(P("This copy includes answers, key points and explanations.", small))
    else:
        story.append(P("Question paper copy — answers are not included.", small))

    questions = (qs.content or {}).get("questions", [])
    letters = "ABCD"
    for i, q in enumerate(questions, start=1):
        block = [P(escape(_q_heading(i, q)), qhead), P(q.get("question", ""), qtext)]
        if q.get("question_type") == "mcq":
            for j, opt in enumerate(q.get("options", [])):
                block.append(P(f"{letters[j] if j < 4 else j + 1}.  {opt}", option))
        if include_answers:
            block.append(Spacer(1, 1.5 * mm))
            if q.get("question_type") == "mcq":
                ci = q.get("correct_index")
                opts = q.get("options", [])
                correct_text = f"{letters[ci]}. {opts[ci]}" if isinstance(ci, int) and 0 <= ci < len(opts) else str(q.get("answer", ""))
                block.append(P(f"Correct answer: {correct_text}", answer))
            else:
                label = "Suggested answer" if q.get("question_type") == "short" else "Model answer"
                block.append(P(f"{label}:", answer))
                for para in str(q.get("answer", "")).split("\n"):
                    if para.strip():
                        block.append(P(para, base))
                kp = q.get("key_points") or []
                if kp:
                    block.append(P("Key points: " + " • ".join(kp), explain))
            if q.get("explanation"):
                block.append(P(f"Explanation: {q.get('explanation')}", explain))
        story.append(KeepTogether(block))

    story.append(Spacer(1, 8 * mm))
    story.append(P("Generated with NUNMATHI — AI-powered learning & assessment platform.", small))
    if qs.kind in ("mcq", "short", "long", "bank"):
        story.append(P("Questions were AI-generated for study purposes. Verify important facts with your course material.", small))

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("NunSans", 8)
        canvas.setFillColor(muted)
        canvas.drawString(18 * mm, 11 * mm, "NUNMATHI")
        canvas.drawRightString(A4[0] - 18 * mm, 11 * mm, f"Page {doc.page}")
        canvas.setStrokeColor(line)
        canvas.setLineWidth(0.5)
        canvas.line(18 * mm, 15 * mm, A4[0] - 18 * mm, 15 * mm)
        canvas.restoreState()

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm,
        bottomMargin=20 * mm, title=qs.title, author="NUNMATHI", subject=f"{qs.subject} — {qs.topic}",
    )
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buffer.getvalue()


# ==========================================================================
# DOCX (python-docx)
# ==========================================================================
def _docx(qs, include_answers: bool) -> bytes:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt, RGBColor, Cm

    doc = Document()
    for section in doc.sections:
        section.left_margin = Cm(2.0)
        section.right_margin = Cm(2.0)
        section.top_margin = Cm(1.8)
        section.bottom_margin = Cm(1.8)

    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)

    accent = RGBColor(0x4F, 0x46, 0xE5)
    muted = RGBColor(0x64, 0x74, 0x8B)
    green = RGBColor(0x04, 0x78, 0x57)

    def para(text: str = "", *, bold=False, size=None, color=None, space_after=4, italic=False,
             indent=None):
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(space_after)
        if indent:
            p.paragraph_format.left_indent = Cm(indent)
        if text:
            run = p.add_run(text)
            run.bold = bold
            run.italic = italic
            if size:
                run.font.size = Pt(size)
            if color:
                run.font.color.rgb = color
        return p

    p = para("NUNMATHI", bold=True, size=10, color=accent, space_after=0)
    para(KIND_LABELS.get(qs.kind, "Question Set").upper(), bold=True, size=9, color=accent, space_after=6)
    para(qs.title or f"{qs.subject} — {qs.topic}", bold=True, size=20, space_after=2)
    para(f"Generated {_generated_label()}", size=9.5, color=muted, space_after=10)

    meta = doc.add_table(rows=0, cols=2)
    meta.style = "Light Grid Accent 1"
    for k, v in _meta_lines(qs):
        row = meta.add_row().cells
        row[0].text = ""
        run = row[0].paragraphs[0].add_run(k)
        run.bold = True
        run.font.size = Pt(9.5)
        row[1].text = ""
        run = row[1].paragraphs[0].add_run(v)
        run.font.size = Pt(9.5)
    para("This copy includes answers, key points and explanations." if include_answers
         else "Question paper copy — answers are not included.", size=9, color=muted, space_after=8, italic=True)

    letters = "ABCD"
    for i, q in enumerate((qs.content or {}).get("questions", []), start=1):
        para(_q_heading(i, q).replace("  ·  ", "  |  "), bold=True, size=9, color=accent, space_after=2)
        para(q.get("question", ""), bold=True, size=11, space_after=3)
        if q.get("question_type") == "mcq":
            for j, opt in enumerate(q.get("options", [])):
                para(f"{letters[j] if j < 4 else j + 1}.  {opt}", indent=0.6, space_after=2)
        if include_answers:
            if q.get("question_type") == "mcq":
                ci = q.get("correct_index")
                opts = q.get("options", [])
                correct_text = f"{letters[ci]}. {opts[ci]}" if isinstance(ci, int) and 0 <= ci < len(opts) else str(q.get("answer", ""))
                para(f"Correct answer: {correct_text}", bold=True, color=green, indent=0.6, space_after=2)
            else:
                label = "Suggested answer" if q.get("question_type") == "short" else "Model answer"
                para(f"{label}:", bold=True, color=green, indent=0.6, space_after=2)
                for part in str(q.get("answer", "")).split("\n"):
                    if part.strip():
                        para(part, indent=0.6, space_after=3)
                kp = q.get("key_points") or []
                if kp:
                    para("Key points: " + " • ".join(kp), size=10, color=muted, indent=0.6, space_after=3)
            if q.get("explanation"):
                para(f"Explanation: {q.get('explanation')}", size=10, color=muted, indent=0.6, space_after=8)
        else:
            para("", space_after=4)

    para("Generated with NUNMATHI — AI-powered learning & assessment platform.", size=8.5, color=muted, space_after=0)
    doc.core_properties.author = "NUNMATHI"
    doc.core_properties.title = qs.title or "NUNMATHI question set"
    buffer = io.BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


# ==========================================================================
# TXT / JSON
# ==========================================================================
def _txt(qs, include_answers: bool) -> str:
    lines = ["NUNMATHI — " + KIND_LABELS.get(qs.kind, "Question Set").upper(), "=" * 64,
             qs.title or f"{qs.subject} — {qs.topic}", f"Generated {_generated_label()}", ""]
    for k, v in _meta_lines(qs):
        lines.append(f"{k}: {v}")
    lines.append("")
    letters = "ABCD"
    for i, q in enumerate((qs.content or {}).get("questions", []), start=1):
        lines.append(f"Q{i}. [{q.get('marks', 1)} mark(s) | {q.get('bloom_level', '')} | {str(q.get('difficulty', '')).capitalize()}]")
        lines.append(q.get("question", ""))
        if q.get("question_type") == "mcq":
            for j, opt in enumerate(q.get("options", [])):
                lines.append(f"   {letters[j] if j < 4 else j + 1}) {opt}")
        if include_answers:
            if q.get("question_type") == "mcq":
                ci = q.get("correct_index")
                opts = q.get("options", [])
                correct_text = f"{letters[ci]}) {opts[ci]}" if isinstance(ci, int) and 0 <= ci < len(opts) else str(q.get("answer", ""))
                lines.append(f"   Answer: {correct_text}")
            else:
                lines.append("   Answer: " + str(q.get("answer", "")).replace("\n", "\n           "))
                if q.get("key_points"):
                    lines.append("   Key points: " + "; ".join(q.get("key_points", [])))
            lines.append(f"   Explanation: {q.get('explanation', '')}")
        lines.append("")
    lines.append("Generated with NUNMATHI.")
    return "\n".join(lines)


def _json_export(qs) -> str:
    payload = {
        "platform": "NUNMATHI",
        "kind": qs.kind,
        "title": qs.title,
        "subject": qs.subject,
        "topic": qs.topic,
        "subtopic": qs.subtopic,
        "unit": qs.unit,
        "config": qs.config,
        "content": qs.content,
        "exported_at": to_iso(datetime.now(timezone.utc)),
    }
    return json.dumps(payload, indent=2, ensure_ascii=False)


def render_question_set(qs, fmt: str, include_answers: bool = True) -> tuple[bytes, str, str]:
    """Return (file bytes, mimetype, extension)."""
    fmt = (fmt or "pdf").lower()
    if fmt == "pdf":
        return _pdf(qs, include_answers), "application/pdf", "pdf"
    if fmt == "docx":
        return (_docx(qs, include_answers),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx")
    if fmt == "txt":
        return _txt(qs, include_answers).encode("utf-8"), "text/plain; charset=utf-8", "txt"
    if fmt == "json":
        return _json_export(qs).encode("utf-8"), "application/json; charset=utf-8", "json"
    raise ValueError("Unsupported export format")
