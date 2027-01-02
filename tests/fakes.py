"""Deterministic Gemini test double used ONLY by the automated test-suite and the E2E harness.

It is injected into the app via ``create_app(ai_client=FakeAI())``. The real application
always uses ``GeminiClient`` from backend/ai/gemini.py.
"""
from __future__ import annotations

import itertools
import json
import re
import threading

from backend.ai.gemini import AIError

SLOT_RE = re.compile(
    r"^\s*\d+\.\s*marks=(\d+)\s*\|\s*bloom_level=([A-Za-z]+)\s*\|\s*difficulty=(easy|medium|hard)\s*$",
    re.MULTILINE,
)


class FakeAI:
    provider = "fake"

    def __init__(self):
        self._counter = itertools.count(1)
        self._lock = threading.Lock()
        self.calls: list[str] = []
        self.fail_tasks: set[str] = set()
        self.fail_tasks_exc: dict[str, AIError] = {}
        self.invalid_tasks: dict[str, int] = {}       # task -> number of malformed responses to return
        self.mismatch_tasks: dict[str, int] = {}      # task -> number of responses with wrong bloom echo
        self.delay_seconds: float = 0.0

    # ------------------------------------------------------------------
    def describe(self) -> dict:
        return {"provider": "fake", "model": "fake-gemini", "configured": True}

    def is_configured(self) -> bool:
        return True

    # ------------------------------------------------------------------
    def generate_json(self, *, task: str, system: str, user: str, schema, temperature: float = 0.7) -> dict:
        import time

        if self.delay_seconds:
            time.sleep(self.delay_seconds)
        self.calls.append(task)
        if task in self.fail_tasks:
            raise self.fail_tasks_exc.get(task, AIError("Simulated AI failure for tests.", "ai_unavailable", 503))
        with self._lock:
            n = next(self._counter)
        if self.invalid_tasks.get(task, 0) > 0:
            self.invalid_tasks[task] -= 1
            return {"unexpected": "payload"}
        if self.mismatch_tasks.get(task, 0) > 0:
            self.mismatch_tasks[task] -= 1
            return self._questions_mismatch(task, user, n)
        if task.startswith("questions:"):
            return self._questions(task.split(":", 1)[1], user, n)
        if task == "flowchart":
            return self._flowchart(user, n)
        if task == "mindmap":
            return self._mindmap(user, n)
        if task == "grading":
            return self._grading(user)
        raise AssertionError(f"FakeAI received an unknown task: {task}")

    # ------------------------------------------------------------------
    def _questions_mismatch(self, task: str, user: str, n: int) -> dict:
        data = self._questions(task.split(":", 1)[1], user, n)
        for q in data["questions"]:
            q["bloom_level"] = "Remember" if q["bloom_level"] != "Remember" else "Create"
        return data

    def _questions(self, qtype: str, user: str, n: int) -> dict:
        slots = SLOT_RE.findall(user)
        topic_match = re.search(r"^- Topic: (.+)$", user, re.MULTILINE)
        subject_match = re.search(r"^- Subject: (.+)$", user, re.MULTILINE)
        topic = topic_match.group(1).strip() if topic_match else "General"
        subject = subject_match.group(1).strip() if subject_match else "General"
        questions = []
        if not slots:
            # No slots found: return an empty list so the validator rejects it.
            return {"questions": []}
        for i, (marks, bloom, diff) in enumerate(slots):
            token = f"{n}.{i + 1}"
            stem = (f"In {subject}, {topic}: which statement best reflects {bloom} thinking at {diff} level "
                    f"for practice item {token}?")
            if qtype == "mcq":
                correct = (n + i) % 4
                options = [f"Distractor {chr(65 + j)} for item {token}" for j in range(4)]
                options[correct] = f"Accurate {bloom.lower()} statement for item {token}"
                questions.append({
                    "question": stem,
                    "options": options,
                    "correct_index": correct,
                    "explanation": (f"Option {chr(65 + correct)} is the accurate statement for item {token}; "
                                    f"the other options are distractors."),
                    "bloom_level": bloom,
                    "difficulty": diff,
                })
            elif qtype == "short":
                questions.append({
                    "question": stem,
                    "suggested_answer": (f"For item {token} ({marks} marks), the answer should explain {topic} "
                                         f"at the {bloom} level with accurate reasoning."),
                    "key_points": [f"Key point one for {token}", f"Key point two for {token}"],
                    "explanation": f"A complete answer to item {token} earns marks by covering both key points.",
                    "bloom_level": bloom,
                    "difficulty": diff,
                })
            else:
                questions.append({
                    "question": stem,
                    "model_answer": (f"Introduction\nItem {token} requires {bloom} thinking about {topic} at "
                                     f"{diff} difficulty.\n\nBody\nDevelop the argument with relevant principles, "
                                     f"reasoning and examples for item {token}.\n\nConclusion\nSummarise how the "
                                     f"evidence supports the answer for item {token}."),
                    "key_points": [f"Introduction for {token}", f"Core principle for {token}",
                                   f"Example for {token}", f"Conclusion for {token}"],
                    "explanation": f"Marks for item {token} are distributed across introduction, reasoning, example and conclusion.",
                    "bloom_level": bloom,
                    "difficulty": diff,
                })
        return {"questions": questions}

    # ------------------------------------------------------------------
    def _flowchart(self, user: str, n: int) -> dict:
        topic = "Topic"
        match = re.search(r"Create a flowchart about: (.+)", user)
        if match:
            topic = match.group(1).strip().splitlines()[0]
        return {
            "title": f"{topic} Flowchart",
            "nodes": [
                {"id": "n1", "label": "Start", "type": "start"},
                {"id": "n2", "label": f"Identify key elements of {topic}"[:80], "type": "process"},
                {"id": "n3", "label": "Are all conditions satisfied?", "type": "decision"},
                {"id": "n4", "label": "Apply the main rule", "type": "process"},
                {"id": "n5", "label": "Revise the approach", "type": "process"},
                {"id": "n6", "label": "End", "type": "end"},
            ],
            "edges": [
                {"source": "n1", "target": "n2", "label": ""},
                {"source": "n2", "target": "n3", "label": ""},
                {"source": "n3", "target": "n4", "label": "Yes"},
                {"source": "n3", "target": "n5", "label": "No"},
                {"source": "n4", "target": "n6", "label": ""},
                {"source": "n5", "target": "n6", "label": ""},
            ],
        }

    def _mindmap(self, user: str, n: int) -> dict:
        topic = "Topic"
        match = re.search(r"Create a mind map for the topic: (.+)", user)
        if match:
            topic = match.group(1).strip().splitlines()[0]
        nodes = [{"id": "m1", "label": topic[:60], "parent": ""}]
        counter = 2
        branches = ["Definition", "Key Types", "Uses", "Examples"]
        for b in branches:
            bus = f"m{counter}"
            counter += 1
            nodes.append({"id": bus, "label": b, "parent": "m1"})
            for j in range(2):
                child_id = f"m{counter}"
                counter += 1
                nodes.append({"id": child_id, "label": f"{b} detail {j + 1}", "parent": bus})
        nodes.append({"id": f"m{counter}", "label": "Worked example", "parent": "m6"})
        return {"title": f"{topic} Mind Map", "nodes": nodes}

    # ------------------------------------------------------------------
    def _grading(self, user: str) -> dict:
        payload = json.loads(user.split("ITEMS:\n", 1)[1])
        results = []
        for item in payload:
            model = (item.get("model_answer") or "") + " " + " ".join(item.get("key_points") or [])
            model_tokens = {t for t in re.findall(r"[a-z0-9]+", model.lower()) if len(t) >= 4}
            ans_tokens = {t for t in re.findall(r"[a-z0-9]+", (item.get("student_answer") or "").lower()) if len(t) >= 4}
            ratio = len(model_tokens & ans_tokens) / max(1, min(len(model_tokens), 40))
            ratio = min(1.0, ratio)
            max_marks = float(item["max_marks"])
            if ratio >= 0.5:
                awarded = max_marks
            elif ratio >= 0.2:
                awarded = round(max_marks * 0.5 * 2) / 2
            else:
                awarded = 0.0
            results.append({
                "question_id": item["question_id"],
                "awarded_marks": awarded,
                "feedback": f"Fake grader: the answer covered about {int(ratio * 100)}% of the expected terms.",
            })
        return {"results": results}
