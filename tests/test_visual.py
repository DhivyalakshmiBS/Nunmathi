"""Phase 6 backend tests: flowchart / mind map generation, validation and saved diagrams."""
from __future__ import annotations

from backend import create_app
from backend.ai.service import validate_flowchart, validate_mindmap
from tests.conftest import Actor
from tests.fakes import FakeAI


def ai_flowchart():
    return {
        "title": "Water Cycle",
        "nodes": [
            {"id": "n1", "label": "Start", "type": "start"},
            {"id": "n2", "label": "Evaporation", "type": "process"},
            {"id": "n3", "label": "Condensation?", "type": "decision"},
            {"id": "n4", "label": "Form clouds", "type": "process"},
            {"id": "n5", "label": "Precipitation", "type": "process"},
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


def ai_mindmap():
    nodes = [{"id": "m1", "label": "Photosynthesis", "parent": ""}]
    idx = 2
    for branch in ["Light Reactions", "Calvin Cycle", "Pigments", "Factors"]:
        bid = f"m{idx}"; idx += 1
        nodes.append({"id": bid, "label": branch, "parent": "m1"})
        for j in range(2):
            nodes.append({"id": f"m{idx}", "label": f"{branch} Part {j + 1}", "parent": bid})
            idx += 1
    nodes.append({"id": f"m{idx}", "label": "Chlorophyll Detail", "parent": "m6"})
    return {"title": "Photosynthesis", "nodes": nodes}


# ---------------------------------------------------------------------------
# Validator unit tests
# ---------------------------------------------------------------------------
def test_flowchart_validator_accepts_valid_graph():
    errors, result = validate_flowchart(ai_flowchart())
    assert errors == []
    assert result["title"] == "Water Cycle"
    graph = result["graph"]
    assert len(graph["nodes"]) == 6 and len(graph["edges"]) == 6
    assert graph["nodes"][0]["type"] == "start"
    assert graph["edges"][2]["label"] == "Yes"


def test_flowchart_validator_rejects_invalid_graphs():
    base = ai_flowchart()

    def mut(fn):
        data = {**base, "nodes": [dict(n) for n in base["nodes"]], "edges": [dict(e) for e in base["edges"]]}
        fn(data)
        return validate_flowchart(data)[0]

    assert mut(lambda d: d["nodes"].append({"id": "n7", "label": "Second start", "type": "start"}))
    assert mut(lambda d: d["nodes"][5].update(type="process"))  # no end
    assert mut(lambda d: d["nodes"][5].update(type="end") or d["edges"].append({"source": "n6", "target": "n2", "label": ""}))
    assert mut(lambda d: d["edges"].append({"source": "n3", "target": "n2", "label": "Maybe"}))  # 3 branches from decision
    assert mut(lambda d: d["edges"][2].update(label=""))  # decision edge without label
    assert mut(lambda d: d["nodes"].append({"id": "n7", "label": "Orphan", "type": "process"}))
    assert mut(lambda d: d["edges"].append({"source": "n1", "target": "nope", "label": ""}))
    assert mut(lambda d: d["edges"].append({"source": "n2", "target": "n2", "label": ""}))  # self-loop
    assert mut(lambda d: d["edges"].clear())  # disconnected
    assert mut(lambda d: d["nodes"][1].update(label=""))  # empty label


def test_mindmap_validator_accepts_valid_and_rejects_invalid():
    errors, result = validate_mindmap(ai_mindmap())
    assert errors == []
    graph = result["graph"]
    assert graph["nodes"][0]["type"] == "center"
    root_id = graph["nodes"][0]["id"]
    assert root_id == "m1"
    branch_count = sum(1 for n in graph["nodes"] if n["type"] == "branch")
    leaf_count = sum(1 for n in graph["nodes"] if n["type"] == "leaf")
    assert branch_count == 4 and leaf_count == 9
    assert len(graph["edges"]) == len(graph["nodes"]) - 1

    def bad(fn):
        data = {"title": "X", "nodes": [dict(n) for n in ai_mindmap()["nodes"]]}
        fn(data)
        return validate_mindmap(data)[0]

    assert bad(lambda d: d["nodes"].append({"id": "m99", "label": "Second Root", "parent": ""}))
    assert bad(lambda d: d["nodes"].append({"id": "m98", "label": "Orphan", "parent": "missing"}))
    assert bad(lambda d: d["nodes"].append({"id": "m97", "label": "Too Deep", "parent": "m14"}))  # depth 4
    assert bad(lambda d: d["nodes"][2].update(label=d["nodes"][1]["label"]) )  # duplicate label
    assert bad(lambda d: [n.update(parent="m1") for n in d["nodes"][1:]])  # no subtopics under branches
    assert bad(lambda d: d["nodes"].pop(2))  # broken parent reference + branch with 1 child


# ---------------------------------------------------------------------------
# API tests
# ---------------------------------------------------------------------------
def test_generate_flowchart(student):
    r = student.post("/api/visual/generate", json={
        "kind": "flowchart", "topic": "Water cycle", "subject": "Geography",
        "content": "Evaporation, condensation, precipitation"})
    assert r.status_code == 201
    d = r.get_json()["diagram"]
    assert d["kind"] == "flowchart" and d["is_saved"] is False
    assert d["title"] == "Water cycle Flowchart"
    nodes = d["data"]["nodes"]
    edges = d["data"]["edges"]
    assert len(nodes) == 6 and len(edges) == 6
    assert [n["type"] for n in nodes].count("start") == 1
    assert any(n["type"] == "end" for n in nodes)
    assert any(n["type"] == "decision" for n in nodes)
    assert all(e["from"] in {n["id"] for n in nodes} and e["to"] in {n["id"] for n in nodes} for e in edges)
    assert d["data"]["layout"] == "vertical"


def test_generate_mindmap(student, fake_ai):
    r = student.post("/api/visual/generate", json={"kind": "mindmap", "topic": "Cell structure"})
    assert r.status_code == 201
    d = r.get_json()["diagram"]
    assert d["kind"] == "mindmap" and d["is_saved"] is False
    nodes = d["data"]["nodes"]
    assert len(nodes) == 14
    assert nodes[0]["type"] == "center"
    assert d["data"]["layout"] == "radial"
    assert "mindmap" in fake_ai.calls


def test_generate_diagram_validation(student):
    assert student.post("/api/visual/generate", json={"kind": "pie", "topic": "Data"}).status_code == 400
    assert student.post("/api/visual/generate", json={"kind": "flowchart", "topic": ""}).status_code == 400
    assert student.post("/api/visual/generate", json={"kind": "mindmap"}).status_code == 400
    cfg = student.post("/api/visual/generate", json={"kind": "flowchart", "topic": "X"}).status_code
    assert cfg == 400  # topic too short


def test_diagram_edit_save_reopen_download_again(student):
    r = student.post("/api/visual/generate", json={"kind": "flowchart", "topic": "Water cycle"})
    d = r.get_json()["diagram"]
    did = d["id"]
    data = d["data"]
    # edit node text, add a node, delete an edge, add an edge, change colors, layout, positions
    data["nodes"][1]["label"] = "Evaporation from oceans"
    data["nodes"].append({"id": "n7", "label": "Collection", "type": "process", "color": "#22c55e",
                          "x": 120.5, "y": -40})
    data["nodes"][0]["color"] = "#6d5df6"
    data["edges"] = [e for e in data["edges"] if not (e["from"] == "n5" and e["to"] == "n6")]
    data["edges"].append({"id": "e7", "from": "n5", "to": "n7", "label": ""})
    data["edges"].append({"id": "e8", "from": "n7", "to": "n6", "label": ""})
    data["layout"] = "horizontal"

    r = student.put(f"/api/diagrams/{did}", json={
        "title": "My Water Cycle", "is_saved": True, "data": data})
    assert r.status_code == 200
    saved = r.get_json()["diagram"]
    assert saved["is_saved"] is True and saved["title"] == "My Water Cycle"
    assert saved["data"]["layout"] == "horizontal"
    assert saved["data"]["nodes"][1]["label"] == "Evaporation from oceans"
    assert saved["data"]["nodes"][0]["color"] == "#6d5df6"
    assert saved["data"]["nodes"][6]["x"] == 120.5 and saved["data"]["nodes"][6]["y"] == -40

    # reopen in a fresh request
    r = student.get(f"/api/diagrams/{did}")
    assert r.status_code == 200
    reopened = r.get_json()["diagram"]
    assert reopened["title"] == "My Water Cycle"
    assert len(reopened["data"]["nodes"]) == 7
    assert [n["label"] for n in reopened["data"]["nodes"]][1] == "Evaporation from oceans"
    assert {"id": "e7", "from": "n5", "to": "n7", "label": "", "color": None} in reopened["data"]["edges"]

    # saved list contains it, kind filter works
    saved_list = student.get("/api/diagrams?saved=1").get_json()
    assert saved_list["total"] == 1 and saved_list["items"][0]["title"] == "My Water Cycle"
    assert student.get("/api/diagrams?kind=mindmap").get_json()["total"] == 0
    assert student.get("/api/diagrams?kind=flowchart").get_json()["total"] == 1

    # delete a node together with its connections
    data = reopened["data"]
    data["nodes"] = [n for n in data["nodes"] if n["id"] != "n7"]
    data["edges"] = [e for e in data["edges"] if e["from"] != "n7" and e["to"] != "n7"]
    r = student.put(f"/api/diagrams/{did}", json={"data": data, "is_saved": False})
    assert r.status_code == 200 and len(r.get_json()["diagram"]["data"]["nodes"]) == 6
    assert r.get_json()["diagram"]["is_saved"] is False

    assert student.delete(f"/api/diagrams/{did}").status_code == 200
    assert student.get(f"/api/diagrams/{did}").status_code == 404


def test_diagram_update_validation(student):
    r = student.post("/api/visual/generate", json={"kind": "mindmap", "topic": "Cell structure"})
    did = r.get_json()["diagram"]["id"]
    assert student.put(f"/api/diagrams/{did}", json={}).status_code == 400
    assert student.put(f"/api/diagrams/{did}", json={"title": ""}).status_code == 400
    assert student.put(f"/api/diagrams/{did}", json={"is_saved": "yes"}).status_code == 400
    bad = r.get_json()["diagram"]["data"]
    bad["nodes"][1]["label"] = "   "
    assert student.put(f"/api/diagrams/{did}", json={"data": bad}).status_code == 400
    bad = r.get_json()["diagram"]["data"]
    bad["nodes"][2]["id"] = bad["nodes"][1]["id"]
    assert student.put(f"/api/diagrams/{did}", json={"data": bad}).status_code == 400


def test_visual_generation_failure_and_invalid_structure(tmp_path):
    class FailingAI(FakeAI):
        def _flowchart(self, user, n):
            self.calls.append("bad-flowchart")
            return {"title": "Broken", "nodes": [
                {"id": "n1", "label": "Start", "type": "start"},
                {"id": "n2", "label": "Lonely", "type": "process"},
            ], "edges": []}

    ai = FailingAI()
    app = create_app({
        "TESTING": True,
        "SQLALCHEMY_DATABASE_URI": "sqlite:///" + (tmp_path / "visual-fail.sqlite").as_posix(),
        "STAFF_SIGNUP_CODE": "X",
    }, ai_client=ai)
    actor = Actor(app, role="student")
    r = actor.post("/api/visual/generate", json={"kind": "flowchart", "topic": "Broken chart"})
    assert r.status_code == 502
    assert r.get_json()["error"]["code"] == "ai_invalid_response"
    assert "flowchart" in r.get_json()["error"]["message"].lower()
    assert ai.calls.count("bad-flowchart") == 3  # initial try + 2 corrective retries
    assert actor.get("/api/diagrams").get_json()["total"] == 0

    ai.fail_tasks.add("mindmap")
    r = actor.post("/api/visual/generate", json={"kind": "mindmap", "topic": "Any topic"})
    assert r.status_code == 503 and r.get_json()["error"]["code"] == "ai_unavailable"
