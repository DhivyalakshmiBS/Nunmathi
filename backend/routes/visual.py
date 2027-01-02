"""Visual learning: AI flowchart / mind map generation and saved-diagram CRUD."""
from __future__ import annotations

import re

from flask import Blueprint, current_app, g, jsonify, request

from ..ai.service import generate_flowchart, generate_mindmap
from ..errors import APIError
from ..extensions import db
from ..models import Diagram
from ..security import auth_required, check_rate_limit
from ..serializers import diagram_full, diagram_summary
from ..utils import bool_value, json_body, optional_str, require_str

visual_bp = Blueprint("visual", __name__, url_prefix="/api")

DIAGRAM_KINDS = ("flowchart", "mindmap")
NODE_TYPES = {
    "flowchart": {"start", "process", "decision", "end"},
    "mindmap": {"center", "branch", "leaf"},
}
LAYOUTS = ("vertical", "horizontal", "radial")
HEX_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_NODES = 150
MAX_EDGES = 300


def _get_owned(diagram_id: int) -> Diagram:
    d = Diagram.query.filter_by(id=diagram_id, user_id=g.user.id).first()
    if d is None:
        raise APIError("Diagram not found.", 404, "not_found")
    return d


def _validate_color(value, label: str) -> str | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not HEX_COLOR.match(value):
        raise APIError(f"{label} must be a hex colour such as #6d5df6.", 400, "validation_error")
    return value.lower()


def _validate_coordinate(value, label: str) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise APIError(f"{label} must be a number.", 400, "validation_error")
    if not (-100000 <= value <= 100000):
        raise APIError(f"{label} is out of range.", 400, "validation_error")
    return round(float(value), 2)


def sanitize_graph(kind: str, data) -> dict:
    """Validate and normalize the graph JSON stored for a diagram."""
    if not isinstance(data, dict):
        raise APIError("Diagram data must be an object with nodes and edges.", 400, "validation_error")
    raw_nodes = data.get("nodes")
    raw_edges = data.get("edges", [])
    if not isinstance(raw_nodes, list) or not (1 <= len(raw_nodes) <= MAX_NODES):
        raise APIError(f"A diagram must contain between 1 and {MAX_NODES} nodes.", 400, "validation_error")
    if not isinstance(raw_edges, list) or len(raw_edges) > MAX_EDGES:
        raise APIError(f"A diagram can contain at most {MAX_EDGES} connections.", 400, "validation_error")

    allowed_types = NODE_TYPES[kind]
    nodes: list[dict] = []
    node_ids: set[str] = set()
    for i, n in enumerate(raw_nodes):
        if not isinstance(n, dict):
            raise APIError(f"Node {i + 1} is invalid.", 400, "validation_error")
        nid = str(n.get("id", "")).strip()
        if not nid or len(nid) > 40:
            raise APIError(f"Node {i + 1} needs an id of at most 40 characters.", 400, "validation_error")
        if nid in node_ids:
            raise APIError("Node ids must be unique.", 400, "validation_error")
        label = optional_str(n, "label", "Node label", max_len=240)
        if not label:
            raise APIError(f"Node {i + 1} needs a non-empty label.", 400, "validation_error")
        ntype = n.get("type") if n.get("type") in allowed_types else next(iter(allowed_types))
        node_ids.add(nid)
        nodes.append({
            "id": nid,
            "label": label,
            "type": ntype,
            "color": _validate_color(n.get("color"), "Node colour"),
            "x": _validate_coordinate(n.get("x"), "Node x"),
            "y": _validate_coordinate(n.get("y"), "Node y"),
        })

    edges: list[dict] = []
    edge_ids: set[str] = set()
    pairs: set[tuple[str, str]] = set()
    for i, e in enumerate(raw_edges):
        if not isinstance(e, dict):
            raise APIError(f"Connection {i + 1} is invalid.", 400, "validation_error")
        eid = str(e.get("id", "")).strip() or f"e{i + 1}"
        if len(eid) > 40 or eid in edge_ids:
            raise APIError("Connection ids must be unique and at most 40 characters.", 400, "validation_error")
        src = str(e.get("from", "")).strip()
        dst = str(e.get("to", "")).strip()
        if src not in node_ids or dst not in node_ids:
            raise APIError("Every connection must link two existing nodes.", 400, "validation_error")
        if src == dst:
            raise APIError("A node cannot be connected to itself.", 400, "validation_error")
        if (src, dst) in pairs:
            raise APIError("Duplicate connections are not allowed.", 400, "validation_error")
        pairs.add((src, dst))
        edge_ids.add(eid)
        edges.append({
            "id": eid,
            "from": src,
            "to": dst,
            "label": optional_str(e, "label", "Connection label", max_len=60),
            "color": _validate_color(e.get("color"), "Connection colour"),
        })

    layout = data.get("layout") if data.get("layout") in LAYOUTS else ("vertical" if kind == "flowchart" else "radial")
    return {"version": 1, "layout": layout, "nodes": nodes, "edges": edges}


@visual_bp.post("/visual/generate")
@auth_required
def generate_diagram():
    data = json_body()
    kind = data.get("kind")
    if kind not in DIAGRAM_KINDS:
        raise APIError("Choose a diagram type: flowchart or mind map.", 400, "validation_error",
                       {"field": "kind"})
    topic = require_str(data, "topic", "Topic", min_len=2, max_len=150)
    subject = optional_str(data, "subject", "Subject", max_len=100)
    content = optional_str(data, "content", "Description / notes", max_len=8000)
    source_raw = optional_str(data, "source_material", "Study material", max_len=60000)
    source = source_raw[: int(current_app.config.get("AI_MAX_SOURCE_CHARS", 16000))].rstrip()

    check_rate_limit("ai", int(current_app.config["AI_RATE_LIMIT_PER_10MIN"]))
    if kind == "flowchart":
        result = generate_flowchart(topic, subject=subject, content=content, source=source)
    else:
        result = generate_mindmap(topic, subject=subject, content=content, source=source)

    graph = sanitize_graph(kind, result["graph"])
    diagram = Diagram(
        user_id=g.user.id,
        kind=kind,
        title=(result.get("title") or topic)[:160],
        subject=subject,
        topic=topic,
        source_excerpt=(content or source or "")[:500],
        data=graph,
        is_saved=False,
    )
    db.session.add(diagram)
    db.session.commit()
    return jsonify({"diagram": diagram_full(diagram)}), 201


@visual_bp.get("/diagrams")
@auth_required
def list_diagrams():
    query = Diagram.query.filter_by(user_id=g.user.id)
    kind = request.args.get("kind")
    if kind:
        if kind not in DIAGRAM_KINDS:
            raise APIError("Unknown diagram type.", 400, "validation_error")
        query = query.filter(Diagram.kind == kind)
    saved = request.args.get("saved")
    if saved in ("0", "1"):
        query = query.filter(Diagram.is_saved.is_(saved == "1"))
    limit = max(1, min(200, int(request.args.get("limit", 100) or 100)))
    items = query.order_by(Diagram.updated_at.desc(), Diagram.id.desc()).limit(limit).all()
    return jsonify({"items": [diagram_summary(d) for d in items], "total": len(items)})


@visual_bp.get("/diagrams/<int:diagram_id>")
@auth_required
def get_diagram(diagram_id: int):
    return jsonify({"diagram": diagram_full(_get_owned(diagram_id))})


@visual_bp.put("/diagrams/<int:diagram_id>")
@auth_required
def update_diagram(diagram_id: int):
    diagram = _get_owned(diagram_id)
    data = json_body()
    if not any(k in data for k in ("title", "subject", "is_saved", "data")):
        raise APIError("Nothing to update.", 400, "validation_error")
    if "title" in data:
        diagram.title = require_str(data, "title", "Title", min_len=1, max_len=160)
    if "subject" in data:
        diagram.subject = optional_str(data, "subject", "Subject", max_len=100)
    if "is_saved" in data:
        diagram.is_saved = bool_value(data, "is_saved")
    if "data" in data:
        diagram.data = sanitize_graph(diagram.kind, data["data"])
    db.session.commit()
    return jsonify({"diagram": diagram_full(diagram)})


@visual_bp.delete("/diagrams/<int:diagram_id>")
@auth_required
def delete_diagram(diagram_id: int):
    diagram = _get_owned(diagram_id)
    db.session.delete(diagram)
    db.session.commit()
    return jsonify({"ok": True})
