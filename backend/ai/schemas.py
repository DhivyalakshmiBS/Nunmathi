"""Pydantic schemas used as Gemini structured-output definitions."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

BloomLit = Literal["Remember", "Understand", "Apply", "Analyze", "Evaluate", "Create"]
DifficultyLit = Literal["easy", "medium", "hard"]


# ----------------------------- Question batches -----------------------------
class MCQItem(BaseModel):
    question: str = Field(description="The complete, self-contained question stem.")
    options: list[str] = Field(min_length=4, max_length=4,
                               description="Exactly four answer options. Do not prefix them with A/B/C/D.")
    correct_index: int = Field(description="Zero-based index (0-3) of the single correct option.")
    explanation: str = Field(description="Why the correct option is right and the key distractor is wrong.")
    bloom_level: BloomLit = Field(description="Bloom's level assigned to this question; echo the slot value.")
    difficulty: DifficultyLit = Field(description="Difficulty assigned to this question; echo the slot value.")


class MCQBatch(BaseModel):
    questions: list[MCQItem]


class ShortItem(BaseModel):
    question: str
    suggested_answer: str = Field(description="Model answer with depth appropriate to the marks.")
    key_points: list[str] = Field(min_length=1, description="Creditable points a marker looks for.")
    explanation: str = Field(description="Explanation of the concept and how marks are earned.")
    bloom_level: BloomLit
    difficulty: DifficultyLit


class ShortBatch(BaseModel):
    questions: list[ShortItem]


class LongItem(BaseModel):
    question: str
    model_answer: str = Field(description="Structured model answer scaled to the marks (headings, paragraphs, examples).")
    key_points: list[str] = Field(min_length=3, description="Important points any full-mark answer must contain.")
    explanation: str = Field(description="Why the model answer is structured this way and how marks are distributed.")
    bloom_level: BloomLit
    difficulty: DifficultyLit


class LongBatch(BaseModel):
    questions: list[LongItem]


# --------------------------------- Visuals ----------------------------------
class FlowchartNode(BaseModel):
    id: str = Field(description="Short unique identifier such as n1, n2, ...")
    label: str = Field(description="Concise text shown inside the shape.")
    type: Literal["start", "process", "decision", "end"]


class FlowchartEdge(BaseModel):
    source: str = Field(description="id of the node the arrow leaves")
    target: str = Field(description="id of the node the arrow enters")
    label: str = Field(description="Short label (e.g. Yes / No) or an empty string when unlabeled.")


class FlowchartOut(BaseModel):
    title: str
    nodes: list[FlowchartNode]
    edges: list[FlowchartEdge]


class MindMapNode(BaseModel):
    id: str = Field(description="Short unique identifier such as m1, m2, ...")
    label: str = Field(description="Concise concept label (at most 6 words).")
    parent: str = Field(description="id of the parent node, or an empty string for the root node.")


class MindMapOut(BaseModel):
    title: str
    nodes: list[MindMapNode]


# --------------------------------- Grading ---------------------------------
class GradeItem(BaseModel):
    question_id: int
    awarded_marks: float = Field(description="Marks awarded, between 0 and the maximum for the question.")
    feedback: str = Field(description="One or two sentences of specific, constructive feedback for the student.")


class GradeBatch(BaseModel):
    results: list[GradeItem]
