"""AI orchestration + strict output validation.

The model is never trusted blindly: every batch is validated against its slots
(question type, marks, Bloom's level, difficulty), structural rules and duplicate
checks. Failed batches are retried with corrective feedback. If the model still
cannot satisfy the request, a clear AIError is raised instead of returning
mismatched content.
"""
from __future__ import annotations

import random
import re

from flask import current_app

from ..config import BLOOM_LEVELS, DIFFICULTY_LEVELS
from ..services.generation_config import build_slots
from . import prompts, schemas
from .gemini import AIError

BATCH_LIMITS = {"mcq": 8, "short": 6, "long": 4}
MAX_ATTEMPTS = 3

_SCHEMAS = {"mcq": schemas.MCQBatch, "short": schemas.ShortBatch, "long": schemas.LongBatch}
_TYPE_NAMES = {"mcq": "multiple-choice", "short": "short-answer", "long": "long-answer"}


def _norm_text(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (text or "").lower()).strip()


def _clean(text) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _get_ai():
    return current_app.extensions["ai"]


# ==========================================================================
# Question generation
# ==========================================================================
def _chunk_slots(slots: list[dict]) -> list[list[dict]]:
    chunks: list[list[dict]] = []
    current: list[dict] = []
    for slot in slots:
        limit = BATCH_LIMITS[slot["question_type"]]
        if current and (slot["question_type"] != current[-1]["question_type"] or len(current) >= limit):
            chunks.append(current)
            current = []
        current.append(slot)
    if current:
        chunks.append(current)
    return chunks


def _validate_batch(qtype: str, raw: dict, chunk: list[dict], existing_norms: set[str]):
    """Validate a batch against its slots. Returns (questions, errors)."""
    errors: list[str] = []
    if not isinstance(raw, dict) or not isinstance(raw.get("questions"), list):
        return [], ['The response did not contain a "questions" list.']
    items = raw["questions"]
    if len(items) != len(chunk):
        errors.append(f"Expected exactly {len(chunk)} questions but received {len(items)}.")
        return [], errors

    local_norms: set[str] = set()
    questions: list[dict] = []

    for i, (item, slot) in enumerate(zip(items, chunk)):
        tag = f"Question {i + 1} (slot {slot['index']})"
        if not isinstance(item, dict):
            errors.append(f"{tag}: not a valid question object.")
            continue
        try:
            parsed = _SCHEMAS[qtype].model_validate({"questions": [item]}).questions[0]
        except Exception as exc:
            errors.append(f"{tag}: incomplete or malformed ({str(exc).splitlines()[0][:140]}).")
            continue

        stem = _clean(parsed.question)
        explanation = _clean(parsed.explanation)
        if not (8 <= len(stem) <= 2000):
            errors.append(f"{tag}: question text must be between 8 and 2000 characters.")
        if not (5 <= len(explanation) <= 2000):
            errors.append(f"{tag}: explanation must be between 5 and 2000 characters.")

        if parsed.bloom_level != slot["bloom_level"]:
            errors.append(
                f"{tag}: bloom_level was '{parsed.bloom_level}' but the slot requires "
                f"'{slot['bloom_level']}'. Rewrite the question so it genuinely targets {slot['bloom_level']} "
                f"and echo '{slot['bloom_level']}'.")
        if parsed.difficulty != slot["difficulty"]:
            errors.append(
                f"{tag}: difficulty was '{parsed.difficulty}' but the slot requires '{slot['difficulty']}'. "
                f"Rewrite it at the required difficulty and echo '{slot['difficulty']}'.")

        options: list[str] = []
        correct_index = None
        answer = ""
        key_points: list[str] = []

        if qtype == "mcq":
            options = [_clean(o) for o in parsed.options]
            if len(options) != 4 or any(not o for o in options):
                errors.append(f"{tag}: exactly four non-empty options are required.")
            elif any(len(o) > 600 for o in options):
                errors.append(f"{tag}: an option is longer than 600 characters.")
            elif len({o.lower() for o in options}) != 4:
                errors.append(f"{tag}: options must be distinct.")
            if isinstance(parsed.correct_index, bool) or not (0 <= parsed.correct_index <= 3):
                errors.append(f"{tag}: correct_index must be between 0 and 3.")
            else:
                correct_index = int(parsed.correct_index)
                if len(options) == 4:
                    answer = options[correct_index]
            if any(re.match(r"^(all|none) of the above", o.lower()) for o in options):
                errors.append(f"{tag}: 'all/none of the above' style options are not allowed.")
        else:
            raw_answer = parsed.suggested_answer if qtype == "short" else parsed.model_answer
            answer = str(raw_answer or "").strip()
            max_answer = 4000 if qtype == "short" else 12000
            if not (1 <= len(answer) <= max_answer):
                errors.append(f"{tag}: the model answer is empty or too long.")
            key_points = [_clean(k) for k in parsed.key_points if _clean(k)]
            if len(key_points) < (1 if qtype == "short" else 3):
                errors.append(f"{tag}: provide at least {1 if qtype == 'short' else 3} key points.")
            elif len(key_points) > 12:
                errors.append(f"{tag}: provide at most 12 key points.")
            if any(len(k) > 500 for k in key_points):
                errors.append(f"{tag}: each key point must be at most 500 characters.")

        norm = _norm_text(stem)
        if norm and (norm in existing_norms or norm in local_norms):
            errors.append(f"{tag}: duplicates (or near-duplicates) an existing question: \"{stem[:70]}\". Write a different question.")
        if norm:
            local_norms.add(norm)

        if errors:
            continue
        questions.append({
            "question_type": qtype,
            "question": stem,
            "options": options,
            "correct_index": correct_index,
            "answer": answer,
            "key_points": key_points,
            "explanation": explanation,
            "marks": int(slot["marks"]),
            "bloom_level": slot["bloom_level"],
            "difficulty": slot["difficulty"],
            "_slot_index": slot["index"],
        })

    if errors:
        return [], errors
    return questions, []


def _generate_chunk(ai, config: dict, chunk: list[dict], existing_norms: set[str]) -> list[dict]:
    qtype = chunk[0]["question_type"]
    schema = _SCHEMAS[qtype]
    feedback: list[str] = []
    avoid = sorted(existing_norms)[:30]

    for attempt in range(MAX_ATTEMPTS):
        system, user = prompts.build_question_prompts(qtype, config, chunk, avoid_stems=avoid,
                                                       feedback=feedback)
        raw = ai.generate_json(task=f"questions:{qtype}", system=system, user=user, schema=schema,
                               temperature=0.7)
        try:
            raw = schema.model_validate(raw).model_dump()
        except Exception as exc:
            feedback = [f"The JSON did not match the required schema ({str(exc).splitlines()[0][:200]}). "
                        "Return valid JSON for every field."]
            continue
        questions, errors = _validate_batch(qtype, raw, chunk, existing_norms)
        if not errors:
            return questions
        feedback = errors[:10]

    raise AIError(
        "Gemini could not produce questions that matched the requested configuration after several "
        "attempts. Please try again — if it keeps failing, simplify the topic or reduce the number of questions.",
        "ai_invalid_response", 502)


def verify_distribution(questions: list[dict], config: dict) -> None:
    """Final hard check: generated questions must match the requested configuration exactly."""
    problems: list[str] = []
    total = int(config["total_questions"])
    if len(questions) != total:
        problems.append(f"expected {total} questions, got {len(questions)}")
    bloom_counts = {lvl: 0 for lvl in BLOOM_LEVELS}
    diff_counts = {d: 0 for d in DIFFICULTY_LEVELS}
    marks = 0
    cat_counts: dict[tuple, int] = {}
    for q in questions:
        bloom_counts[q["bloom_level"]] = bloom_counts.get(q["bloom_level"], 0) + 1
        diff_counts[q["difficulty"]] = diff_counts.get(q["difficulty"], 0) + 1
        marks += int(q["marks"])
        key = (q["question_type"], int(q["marks"]))
        cat_counts[key] = cat_counts.get(key, 0) + 1
    for lvl in BLOOM_LEVELS:
        if bloom_counts.get(lvl, 0) != int(config["bloom"].get(lvl, 0)):
            problems.append(f"Bloom '{lvl}': expected {config['bloom'].get(lvl, 0)}, got {bloom_counts.get(lvl, 0)}")
    for d in DIFFICULTY_LEVELS:
        if diff_counts.get(d, 0) != int(config["difficulty"].get(d, 0)):
            problems.append(f"Difficulty '{d}': expected {config['difficulty'].get(d, 0)}, got {diff_counts.get(d, 0)}")
    expected_cats: dict[tuple, int] = {}
    for c in config["categories"]:
        key = (c["question_type"], int(c["marks_per_question"]))
        expected_cats[key] = expected_cats.get(key, 0) + int(c["count"])
    if cat_counts != expected_cats:
        problems.append("question type / marks categories do not match the configuration")
    if marks != int(config["total_marks"]):
        problems.append(f"expected total marks {config['total_marks']}, got {marks}")
    if problems:
        raise AIError("The generated questions did not match the requested distribution: "
                      + "; ".join(problems[:5]), "ai_invalid_response", 502)


def generate_questions(config: dict, rng: random.Random | None = None) -> list[dict]:
    """Generate questions for a normalized config. Returns numbered question dicts."""
    ai = _get_ai()
    slots = build_slots(config, rng or random.Random())
    all_questions: list[dict] = []
    seen: set[str] = set()

    for chunk in _chunk_slots(slots):
        questions = _generate_chunk(ai, config, chunk, seen)
        for q in questions:
            q.pop("_slot_index", None)
            q["number"] = len(all_questions) + 1
            seen.add(_norm_text(q["question"]))
            all_questions.append(q)

    verify_distribution(all_questions, config)
    return all_questions


def build_summary(config: dict, questions: list[dict]) -> dict:
    bloom_counts = {lvl: 0 for lvl in BLOOM_LEVELS}
    diff_counts = {d: 0 for d in DIFFICULTY_LEVELS}
    type_counts: dict[str, int] = {}
    for q in questions:
        bloom_counts[q["bloom_level"]] = bloom_counts.get(q["bloom_level"], 0) + 1
        diff_counts[q["difficulty"]] = diff_counts.get(q["difficulty"], 0) + 1
        type_counts[q["question_type"]] = type_counts.get(q["question_type"], 0) + 1
    return {
        "total_questions": len(questions),
        "total_marks": sum(int(q["marks"]) for q in questions),
        "bloom_distribution": bloom_counts,
        "difficulty_distribution": diff_counts,
        "type_distribution": type_counts,
        "categories": [
            {
                "question_type": c["question_type"],
                "marks_per_question": c["marks_per_question"],
                "count": c["count"],
                "subtotal_marks": c["marks_per_question"] * c["count"],
            }
            for c in config["categories"]
        ],
        "verified": True,
    }


def build_content(config: dict, questions: list[dict]) -> dict:
    return {"questions": questions, "summary": build_summary(config, questions)}


# ==========================================================================
# Flowchart generation
# ==========================================================================
_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,24}$")


def validate_flowchart(out: dict) -> tuple[list[str], dict | None]:
    """Validate a flowchart against structural rules. Returns (errors, graph)."""
    errors: list[str] = []
    nodes_raw = out.get("nodes") if isinstance(out, dict) else None
    edges_raw = out.get("edges") if isinstance(out, dict) else None
    title = _clean(out.get("title") if isinstance(out, dict) else "")[:160]
    if not isinstance(nodes_raw, list) or not isinstance(edges_raw, list):
        return ["Response must contain node and edge lists."], None
    if not (5 <= len(nodes_raw) <= 24):
        errors.append(f"Use between 5 and 24 nodes (got {len(nodes_raw)}).")

    nodes: list[dict] = []
    ids: list[str] = []
    for n in nodes_raw:
        if not isinstance(n, dict):
            errors.append("Every node must be an object with id, label and type.")
            continue
        nid = str(n.get("id", "")).strip()
        label = _clean(n.get("label"))
        ntype = str(n.get("type", "")).strip()
        if not _ID_RE.match(nid):
            errors.append(f"Node id '{nid}' is invalid (use short ids like n1).")
        if nid in ids:
            errors.append(f"Duplicate node id '{nid}'.")
        if not (1 <= len(label) <= 90):
            errors.append(f"Node '{nid}': label must be 1-90 characters.")
        if ntype not in ("start", "process", "decision", "end"):
            errors.append(f"Node '{nid}': type '{ntype}' is invalid.")
        ids.append(nid)
        nodes.append({"id": nid, "label": label, "type": ntype})

    id_set = set(ids)
    if not errors:
        starts = [n for n in nodes if n["type"] == "start"]
        ends = [n for n in nodes if n["type"] == "end"]
        processes = [n for n in nodes if n["type"] == "process"]
        if len(starts) != 1:
            errors.append(f"There must be exactly one start node (found {len(starts)}).")
        if len(ends) < 1:
            errors.append("There must be at least one end node.")
        if len(processes) < 1:
            errors.append("There must be at least one process node.")
        max_decisions = max(1, len(nodes) // 2)
        if len([n for n in nodes if n["type"] == "decision"]) > max_decisions:
            errors.append("Too many decision nodes relative to process nodes.")

    edges: list[dict] = []
    seen_pairs: set[tuple[str, str]] = set()
    for e in edges_raw:
        if not isinstance(e, dict):
            errors.append("Every edge must be an object with source, target and label.")
            continue
        src = str(e.get("source", "")).strip()
        dst = str(e.get("target", "")).strip()
        label = _clean(e.get("label"))[:40]
        if src not in id_set or dst not in id_set:
            errors.append(f"Edge {src}->{dst} references a node id that does not exist.")
            continue
        if src == dst:
            errors.append(f"Edge {src}->{dst} is a self-loop.")
            continue
        if (src, dst) in seen_pairs:
            errors.append(f"Duplicate edge {src}->{dst}.")
            continue
        seen_pairs.add((src, dst))
        edges.append({"source": src, "target": dst, "label": label})

    if not errors:
        outgoing: dict[str, list[dict]] = {nid: [] for nid in ids}
        incoming: dict[str, int] = {nid: 0 for nid in ids}
        for e in edges:
            outgoing[e["source"]].append(e)
            incoming[e["target"]] += 1
        if len(edges) < len(nodes) - 1:
            errors.append("The flowchart has too few connections to be a complete flow.")
        for n in nodes:
            out_edges = outgoing[n["id"]]
            if n["type"] == "start" and incoming[n["id"]] > 0:
                errors.append(f"Start node '{n['id']}' must not have incoming arrows.")
            if n["type"] == "end":
                if out_edges:
                    errors.append(f"End node '{n['id']}' must not have outgoing arrows.")
            elif not out_edges:
                errors.append(f"Node '{n['id']}' ({n['type']}) has no outgoing arrow.")
            if n["type"] != "start" and incoming[n["id"]] == 0:
                errors.append(f"Node '{n['id']}' is unreachable (no incoming arrow).")
            if n["type"] == "decision":
                if len(out_edges) != 2:
                    errors.append(f"Decision node '{n['id']}' must have exactly two outgoing arrows "
                                  f"(found {len(out_edges)}).")
                if any(not e["label"] for e in out_edges):
                    errors.append(f"Both arrows leaving decision node '{n['id']}' need labels (e.g. Yes / No).")
        # reachability
        start = next((n["id"] for n in nodes if n["type"] == "start"), None)
        if start:
            reachable = {start}
            stack = [start]
            while stack:
                cur = stack.pop()
                for e in outgoing.get(cur, []):
                    if e["target"] not in reachable:
                        reachable.add(e["target"])
                        stack.append(e["target"])
            missing = [nid for nid in ids if nid not in reachable]
            if missing:
                errors.append(f"Nodes not reachable from the start: {', '.join(missing[:6])}.")

    if errors:
        return errors[:12], None

    graph_nodes = [
        {"id": n["id"], "label": n["label"], "type": n["type"], "color": None, "x": None, "y": None}
        for n in nodes
    ]
    graph_edges = [
        {"id": f"e{i + 1}", "from": e["source"], "to": e["target"], "label": e["label"]}
        for i, e in enumerate(edges)
    ]
    graph = {"version": 1, "layout": "vertical", "nodes": graph_nodes, "edges": graph_edges}
    return [], {"title": title or "Flowchart", "graph": graph}


def generate_flowchart(topic: str, subject: str = "", content: str = "", source: str = "") -> dict:
    ai = _get_ai()
    feedback: list[str] = []
    for _ in range(MAX_ATTEMPTS):
        user = prompts.build_flowchart_user(topic, subject, content, source, feedback=feedback)
        raw = ai.generate_json(task="flowchart", system=prompts.FLOWCHART_SYSTEM, user=user,
                               schema=schemas.FlowchartOut, temperature=0.6)
        try:
            raw = schemas.FlowchartOut.model_validate(raw).model_dump()
        except Exception as exc:
            feedback = [f"The JSON did not match the required schema: {str(exc).splitlines()[0][:200]}"]
            continue
        errors, result = validate_flowchart(raw)
        if not errors and result:
            return result
        feedback = errors
    raise AIError("Gemini could not produce a valid flowchart for this topic. Try adding more descriptive "
                  "content or rephrasing the topic.", "ai_invalid_response", 502)


# ==========================================================================
# Mind map generation
# ==========================================================================
def validate_mindmap(out: dict) -> tuple[list[str], dict | None]:
    errors: list[str] = []
    nodes_raw = out.get("nodes") if isinstance(out, dict) else None
    title = _clean(out.get("title") if isinstance(out, dict) else "")[:160]
    if not isinstance(nodes_raw, list):
        return ["Response must contain a node list."], None
    if not (10 <= len(nodes_raw) <= 45):
        errors.append(f"Use between 10 and 45 nodes (got {len(nodes_raw)}).")

    nodes: list[dict] = []
    ids: list[str] = []
    for n in nodes_raw:
        if not isinstance(n, dict):
            errors.append("Every node must be an object with id, label and parent.")
            continue
        nid = str(n.get("id", "")).strip()
        label = _clean(n.get("label"))
        parent = str(n.get("parent", "") or "").strip()
        if not _ID_RE.match(nid):
            errors.append(f"Node id '{nid}' is invalid (use short ids like m1).")
        if nid in ids:
            errors.append(f"Duplicate node id '{nid}'.")
        if not (1 <= len(label) <= 80):
            errors.append(f"Node '{nid}': label must be 1-80 characters.")
        if parent == nid:
            errors.append(f"Node '{nid}' cannot be its own parent.")
        ids.append(nid)
        nodes.append({"id": nid, "label": label, "parent": parent})

    if not errors:
        id_set = set(ids)
        roots = [n for n in nodes if n["parent"] == ""]
        if len(roots) != 1:
            errors.append(f"There must be exactly one root node with an empty parent (found {len(roots)}).")
        else:
            parent_of = {n["id"]: n["parent"] for n in nodes}
            children: dict[str, list[dict]] = {nid: [] for nid in ids}
            bad_parent = False
            for n in nodes:
                if n["parent"] == "":
                    continue
                if n["parent"] not in id_set:
                    errors.append(f"Node '{n['id']}' references missing parent '{n['parent']}'.")
                    bad_parent = True
                else:
                    children[n["parent"]].append(n)
            if not bad_parent:
                root = roots[0]
                branches = children[root["id"]]
                if not (3 <= len(branches) <= 9):
                    errors.append(f"The root must have 3-9 main branches (found {len(branches)}).")
                depth: dict[str, int] = {root["id"]: 0}
                visited: set[str] = set()
                stack = [root["id"]]
                while stack:
                    cur = stack.pop()
                    if cur in visited:
                        continue
                    visited.add(cur)
                    for ch in children.get(cur, []):
                        depth[ch["id"]] = depth[cur] + 1
                        stack.append(ch["id"])
                unreachable = [nid for nid in ids if nid not in visited]
                if unreachable:
                    errors.append(f"Nodes with a broken or cyclic parent chain: {', '.join(unreachable[:6])}.")
                max_depth = max(depth.values()) if depth else 0
                if max_depth > 3:
                    errors.append(f"Maximum depth below the root is 3 levels (found {max_depth}).")
                if max_depth < 2:
                    errors.append("Add subtopics under the main branches (depth must reach at least 2).")
                for b in branches:
                    if len(children.get(b["id"], [])) < 2:
                        errors.append(f"Main branch '{b['label']}' needs at least 2 subtopics.")
                    if len(children.get(b["id"], [])) > 9:
                        errors.append(f"Main branch '{b['label']}' has too many subtopics (max 9).")
                if not any(children.get(ch["id"]) for b in branches for ch in children.get(b["id"], [])):
                    errors.append("Add at least a few third-level detail nodes under the most important subtopics.")
                # sibling duplicates
                for pid, kids in children.items():
                    labels = [_norm_text(k["label"]) for k in kids]
                    if len(labels) != len(set(labels)):
                        errors.append(f"Sibling nodes under '{pid}' must have unique labels.")
                # global label duplicates (non-siblings are allowed but keep it tidy)
                all_labels = [_norm_text(n["label"]) for n in nodes]
                if len(all_labels) != len(set(all_labels)):
                    errors.append("Node labels must be unique across the mind map.")

    if errors:
        return errors[:12], None

    children_map: dict[str, list[dict]] = {nid: [] for nid in ids}
    root = next(n for n in nodes if n["parent"] == "")
    for n in nodes:
        if n["parent"]:
            children_map[n["parent"]].append(n)

    graph_nodes: list[dict] = []
    graph_edges: list[dict] = []
    order: list[tuple[dict, int]] = [(root, 0)]
    idx = 0
    while idx < len(order):
        node, depth = order[idx]
        idx += 1
        ntype = "center" if depth == 0 else ("branch" if depth == 1 else "leaf")
        graph_nodes.append({"id": node["id"], "label": node["label"], "type": ntype, "color": None,
                            "x": None, "y": None})
        for ch in children_map.get(node["id"], []):
            order.append((ch, depth + 1))
    seen_edges: set[tuple[str, str]] = set()
    ecount = 0
    for n in nodes:
        if n["parent"] and (n["parent"], n["id"]) not in seen_edges:
            seen_edges.add((n["parent"], n["id"]))
            ecount += 1
            graph_edges.append({"id": f"e{ecount}", "from": n["parent"], "to": n["id"], "label": ""})

    graph = {"version": 1, "layout": "radial", "nodes": graph_nodes, "edges": graph_edges}
    return [], {"title": title or "Mind Map", "graph": graph}


def generate_mindmap(topic: str, subject: str = "", content: str = "", source: str = "") -> dict:
    ai = _get_ai()
    feedback: list[str] = []
    for _ in range(MAX_ATTEMPTS):
        user = prompts.build_mindmap_user(subject, topic, content, source, feedback=feedback)
        raw = ai.generate_json(task="mindmap", system=prompts.MINDMAP_SYSTEM, user=user,
                               schema=schemas.MindMapOut, temperature=0.6)
        try:
            raw = schemas.MindMapOut.model_validate(raw).model_dump()
        except Exception as exc:
            feedback = [f"The JSON did not match the required schema: {str(exc).splitlines()[0][:200]}"]
            continue
        errors, result = validate_mindmap(raw)
        if not errors and result:
            return result
        feedback = errors
    raise AIError("Gemini could not produce a valid mind map for this topic. Try adding notes or rephrasing "
                  "the topic.", "ai_invalid_response", 502)


# ==========================================================================
# Grading (subjective answers)
# ==========================================================================
GRADING_BATCH_SIZE = 8


def grade_subjective(items: list[dict]) -> dict[int, dict]:
    """Grade subjective answers with Gemini. Raises AIError if grading fails validation.

    items: [{question_id, question, model_answer, key_points, max_marks, student_answer}]
    Returns {question_id: {awarded_marks, feedback}} for every item, or raises.
    """
    ai = _get_ai()
    results: dict[int, dict] = {}
    for start in range(0, len(items), GRADING_BATCH_SIZE):
        chunk = items[start:start + GRADING_BATCH_SIZE]
        by_id = {int(it["question_id"]): it for it in chunk}
        raw = ai.generate_json(task="grading", system=prompts.GRADING_SYSTEM,
                               user=prompts.build_grading_user(chunk), schema=schemas.GradeBatch,
                               temperature=0.1)
        try:
            data = schemas.GradeBatch.model_validate(raw).model_dump()
        except Exception:
            raise AIError("Gemini returned grading data in an unexpected format.", "ai_invalid_response", 502)
        chunk_results: dict[int, dict] = {}
        for r in data["results"]:
            qid = int(r["question_id"])
            if qid not in by_id:
                continue
            max_marks = float(by_id[qid]["max_marks"])
            try:
                marks = float(r["awarded_marks"])
            except (TypeError, ValueError):
                continue
            if marks != marks:  # NaN
                continue
            marks = round(max(0.0, min(max_marks, marks)) * 2) / 2.0  # nearest half mark
            marks = max(0.0, min(max_marks, marks))
            chunk_results[qid] = {
                "awarded_marks": marks,
                "feedback": _clean(r.get("feedback"))[:600] or "Graded against the model answer.",
            }
        if set(chunk_results.keys()) != set(by_id.keys()):
            raise AIError("Gemini did not grade every submitted answer.", "ai_invalid_response", 502)
        results.update(chunk_results)
    return results
