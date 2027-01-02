"""SQLAlchemy models for NUNMATHI.

Stored datetimes are naive UTC. JSON columns are SQLAlchemy JSON (TEXT on SQLite).
"""
from __future__ import annotations

from .extensions import db
from .utils import to_iso, utcnow


class User(db.Model):
    __tablename__ = "users"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), nullable=False)
    email = db.Column(db.String(254), nullable=False, unique=True, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    role = db.Column(db.String(16), nullable=False, index=True)  # 'student' | 'staff'
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    sessions = db.relationship("UserSession", back_populates="user", cascade="all, delete-orphan")
    question_sets = db.relationship("QuestionSet", back_populates="owner", cascade="all, delete-orphan")
    diagrams = db.relationship("Diagram", back_populates="owner", cascade="all, delete-orphan")

    @property
    def public_id(self) -> str:
        prefix = "STU" if self.role == "student" else "STF"
        return f"{prefix}-{self.id:05d}"

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "public_id": self.public_id,
            "name": self.name,
            "email": self.email,
            "role": self.role,
            "created_at": to_iso(self.created_at),
        }


class UserSession(db.Model):
    __tablename__ = "user_sessions"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = db.Column(db.String(64), nullable=False, unique=True, index=True)
    csrf_token = db.Column(db.String(64), nullable=False)
    ip_address = db.Column(db.String(64))
    user_agent = db.Column(db.String(255))
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    last_seen_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    expires_at = db.Column(db.DateTime, nullable=False, index=True)
    revoked_at = db.Column(db.DateTime)

    user = db.relationship("User", back_populates="sessions")


class QuestionSet(db.Model):
    """Any generated question set: mcq | short | long | bank. Also the generation history."""

    __tablename__ = "question_sets"
    __table_args__ = (
        db.Index("ix_question_sets_user_kind", "user_id", "kind"),
        db.Index("ix_question_sets_user_saved", "user_id", "is_saved"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind = db.Column(db.String(16), nullable=False)  # mcq | short | long | bank
    title = db.Column(db.String(160), nullable=False)
    subject = db.Column(db.String(120), nullable=False)
    topic = db.Column(db.String(160), nullable=False, default="")
    subtopic = db.Column(db.String(160), nullable=False, default="")
    unit = db.Column(db.String(160), nullable=False, default="")
    config = db.Column(db.JSON, nullable=False)
    content = db.Column(db.JSON, nullable=False)
    is_saved = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow, index=True)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    owner = db.relationship("User", back_populates="question_sets")


class Diagram(db.Model):
    """Saved / draft flowchart or mind map."""

    __tablename__ = "diagrams"
    __table_args__ = (
        db.Index("ix_diagrams_user_kind", "user_id", "kind"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind = db.Column(db.String(16), nullable=False)  # flowchart | mindmap
    title = db.Column(db.String(160), nullable=False)
    subject = db.Column(db.String(120), nullable=False, default="")
    topic = db.Column(db.String(200), nullable=False, default="")
    source_excerpt = db.Column(db.Text, nullable=False, default="")
    data = db.Column(db.JSON, nullable=False)
    is_saved = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow, index=True)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    owner = db.relationship("User", back_populates="diagrams")


class Assessment(db.Model):
    __tablename__ = "assessments"

    id = db.Column(db.Integer, primary_key=True)
    staff_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = db.Column(db.String(160), nullable=False)
    subject = db.Column(db.String(120), nullable=False)
    description = db.Column(db.Text, nullable=False, default="")
    instructions = db.Column(db.Text, nullable=False, default="")
    duration_minutes = db.Column(db.Integer, nullable=False)
    start_at = db.Column(db.DateTime, nullable=False)
    end_at = db.Column(db.DateTime, nullable=False)
    total_marks = db.Column(db.Float, nullable=False, default=0)
    access_code = db.Column(db.String(16), unique=True, nullable=True, index=True)
    status = db.Column(db.String(16), nullable=False, default="draft", index=True)  # draft | published | closed
    show_results = db.Column(db.Boolean, nullable=False, default=True)
    allow_multiple_attempts = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)
    published_at = db.Column(db.DateTime)

    staff = db.relationship("User")
    questions = db.relationship(
        "AssessmentQuestion",
        back_populates="assessment",
        cascade="all, delete-orphan",
        order_by="AssessmentQuestion.order_index",
    )
    attempts = db.relationship("Attempt", back_populates="assessment", cascade="all, delete-orphan")


class AssessmentQuestion(db.Model):
    __tablename__ = "assessment_questions"

    id = db.Column(db.Integer, primary_key=True)
    assessment_id = db.Column(db.Integer, db.ForeignKey("assessments.id", ondelete="CASCADE"), nullable=False,
                              index=True)
    order_index = db.Column(db.Integer, nullable=False, default=0)
    question_type = db.Column(db.String(16), nullable=False)  # mcq | short | long
    question_text = db.Column(db.Text, nullable=False)
    options = db.Column(db.JSON)  # list[str] for mcq
    correct_option = db.Column(db.Integer)  # index into options for mcq
    model_answer = db.Column(db.Text)  # model/suggested answer for subjective questions
    key_points = db.Column(db.JSON)  # list[str] key points for subjective questions
    explanation = db.Column(db.Text)
    marks = db.Column(db.Integer, nullable=False)
    bloom_level = db.Column(db.String(16), nullable=False, default="Understand")
    difficulty = db.Column(db.String(16), nullable=False, default="medium")

    assessment = db.relationship("Assessment", back_populates="questions")


class Attempt(db.Model):
    __tablename__ = "attempts"
    __table_args__ = (
        db.Index("ix_attempts_assessment_student", "assessment_id", "student_id"),
    )

    id = db.Column(db.Integer, primary_key=True)
    assessment_id = db.Column(db.Integer, db.ForeignKey("assessments.id", ondelete="CASCADE"), nullable=False)
    student_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    status = db.Column(db.String(16), nullable=False, default="in_progress")  # in_progress | submitted
    started_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    expires_at = db.Column(db.DateTime, nullable=False)
    submitted_at = db.Column(db.DateTime)
    score = db.Column(db.Float)
    max_score = db.Column(db.Float, nullable=False, default=0)
    grading_status = db.Column(db.String(16), nullable=False, default="pending")  # pending | graded
    grading_method = db.Column(db.String(16))  # auto | ai | mixed | heuristic
    submission_reason = db.Column(db.String(24))  # manual | time_expired | staff_closed
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    assessment = db.relationship("Assessment", back_populates="attempts")
    student = db.relationship("User")
    answers = db.relationship("AttemptAnswer", back_populates="attempt", cascade="all, delete-orphan")


class AttemptAnswer(db.Model):
    __tablename__ = "attempt_answers"
    __table_args__ = (
        db.UniqueConstraint("attempt_id", "question_id", name="uq_attempt_answer"),
    )

    id = db.Column(db.Integer, primary_key=True)
    attempt_id = db.Column(db.Integer, db.ForeignKey("attempts.id", ondelete="CASCADE"), nullable=False, index=True)
    question_id = db.Column(db.Integer, db.ForeignKey("assessment_questions.id", ondelete="CASCADE"), nullable=False)
    selected_option = db.Column(db.Integer)
    answer_text = db.Column(db.Text)
    awarded_marks = db.Column(db.Float)
    is_correct = db.Column(db.Boolean)
    feedback = db.Column(db.Text)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    attempt = db.relationship("Attempt", back_populates="answers")
    question = db.relationship("AssessmentQuestion")
