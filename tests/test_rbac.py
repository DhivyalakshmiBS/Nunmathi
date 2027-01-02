"""Role-based access control and ownership isolation tests."""
from __future__ import annotations

from tests.conftest import bank_config, make_flowchart_graph, mcq_config


def test_student_cannot_access_staff_endpoints(student):
    checks = [
        ("post", "/api/staff/assessments/ai-questions", bank_config()),
        ("post", "/api/staff/assessments", {}),
        ("get", "/api/staff/assessments", None),
        ("get", "/api/staff/assessments/1", None),
        ("put", "/api/staff/assessments/1", {}),
        ("delete", "/api/staff/assessments/1", None),
        ("post", "/api/staff/assessments/1/publish", {}),
        ("post", "/api/staff/assessments/1/close", {}),
        ("get", "/api/staff/assessments/1/results", None),
    ]
    for method, url, payload in checks:
        fn = getattr(student, method)
        r = fn(url, payload) if payload is not None else fn(url)
        assert r.status_code == 403, (method, url, r.status_code)
        assert r.get_json()["error"]["code"] == "forbidden"


def test_staff_cannot_access_student_endpoints(staff):
    checks = [
        ("post", "/api/generate/mcq", mcq_config()),
        ("get", "/api/question-sets", None),
        ("get", "/api/question-sets/1", None),
        ("post", "/api/question-sets/1/regenerate", {}),
        ("get", "/api/question-sets/1/export?format=pdf", None),
        ("post", "/api/student/assessments/lookup", {"code": "ABCD-EFGH"}),
        ("post", "/api/student/assessments/start", {"code": "ABCD-EFGH"}),
        ("get", "/api/student/attempts", None),
        ("get", "/api/student/attempts/1", None),
        ("put", "/api/student/attempts/1/answers", {"answers": []}),
        ("post", "/api/student/attempts/1/submit", {}),
        ("get", "/api/student/attempts/1/result", None),
    ]
    for method, url, payload in checks:
        fn = getattr(staff, method)
        r = fn(url, payload) if payload is not None else fn(url)
        assert r.status_code == 403, (method, url, r.status_code)
        assert r.get_json()["error"]["code"] == "forbidden"


def test_unauthenticated_requests_rejected(client):
    assert client.get("/api/staff/assessments").status_code == 401
    assert client.get("/api/question-sets").status_code == 401
    assert client.post("/api/visual/generate", json={}).status_code == 401
    assert client.post("/api/student/assessments/lookup", json={"code": "X"}).status_code == 401


def test_students_cannot_read_each_others_content(actor_factory):
    a = actor_factory("student")
    b = actor_factory("student")
    r = a.post("/api/generate/mcq", json=mcq_config())
    assert r.status_code == 201
    set_id = r.get_json()["question_set"]["id"]

    assert b.get(f"/api/question-sets/{set_id}").status_code == 404
    assert b.patch(f"/api/question-sets/{set_id}", json={"is_saved": True}).status_code == 404
    assert b.delete(f"/api/question-sets/{set_id}").status_code == 404
    assert b.post(f"/api/question-sets/{set_id}/regenerate").status_code == 404
    assert b.get(f"/api/question-sets/{set_id}/export?format=pdf").status_code == 404
    assert b.get("/api/question-sets").get_json()["total"] == 0

    d = a.post("/api/visual/generate", json={"kind": "flowchart", "topic": "Water cycle"})
    assert d.status_code == 201
    diagram = d.get_json()["diagram"]
    assert b.get(f"/api/diagrams/{diagram['id']}").status_code == 404
    assert b.put(f"/api/diagrams/{diagram['id']}", json={"title": "Mine now"}).status_code == 404
    assert b.delete(f"/api/diagrams/{diagram['id']}").status_code == 404
    assert b.get("/api/diagrams").get_json()["total"] == 0
    # Diagram data cannot be smuggled into another diagram record
    assert b.put("/api/diagrams/999999", json={"is_saved": True}).status_code == 404


def test_staff_cannot_read_other_staff_assessments_or_results(actor_factory):
    staff_a = actor_factory("staff")
    staff_b = actor_factory("staff")
    payload = {
        "title": "Staff A Quiz", "subject": "Maths", "description": "", "instructions": "Answer all",
        "duration_minutes": 20,
        "start_at": "2026-01-01T00:00:00Z", "end_at": "2030-01-01T00:00:00Z",
        "questions": [{
            "question_type": "mcq", "question_text": "What is 2 + 2?", "options": ["3", "4", "5", "6"],
            "correct_option": 1, "marks": 1, "bloom_level": "Remember", "difficulty": "easy",
            "explanation": "2 + 2 = 4.",
        }],
    }
    r = staff_a.post("/api/staff/assessments", json=payload)
    assert r.status_code == 201
    aid = r.get_json()["assessment"]["id"]

    assert staff_b.get(f"/api/staff/assessments/{aid}").status_code == 404
    assert staff_b.get(f"/api/staff/assessments/{aid}/results").status_code == 404
    assert staff_b.put(f"/api/staff/assessments/{aid}", json=payload).status_code == 404
    assert staff_b.post(f"/api/staff/assessments/{aid}/publish").status_code == 404
    assert staff_b.post(f"/api/staff/assessments/{aid}/close").status_code == 404
    assert staff_b.delete(f"/api/staff/assessments/{aid}").status_code == 404
    assert staff_b.get("/api/staff/assessments").get_json()["total"] == 0
    # Staff B's results list must not contain staff A's assessment
    assert staff_a.get("/api/staff/assessments").get_json()["total"] == 1


def test_visual_and_diagram_crud_shared_by_both_roles_but_scoped(staff, student):
    for actor in (staff, student):
        r = actor.post("/api/visual/generate", json={"kind": "mindmap", "topic": "Cell structure"})
        assert r.status_code == 201
        item = r.get_json()["diagram"]
        assert item["kind"] == "mindmap"
        r = actor.put(f"/api/diagrams/{item['id']}", json={"is_saved": True, "title": "My map"})
        assert r.status_code == 200 and r.get_json()["diagram"]["is_saved"] is True
    # each role only sees its own diagrams
    assert staff.get("/api/diagrams").get_json()["total"] == 1
    assert student.get("/api/diagrams").get_json()["total"] == 1


def test_diagram_update_rejects_malformed_graph(student):
    r = student.post("/api/visual/generate", json={"kind": "flowchart", "topic": "Water cycle"})
    did = r.get_json()["diagram"]["id"]
    bad_graph = make_flowchart_graph()
    bad_graph["nodes"][3]["type"] = "center"  # mindmap-only type in a flowchart
    r = student.put(f"/api/diagrams/{did}", json={"data": bad_graph})
    assert r.status_code == 200  # invalid type falls back to a valid flowchart type
    assert r.get_json()["diagram"]["data"]["nodes"][3]["type"] in {"start", "process", "decision", "end"}

    bad = make_flowchart_graph()
    bad["edges"].append({"id": "e9", "from": "n1", "to": "missing", "label": ""})
    assert student.put(f"/api/diagrams/{did}", json={"data": bad}).status_code == 400

    bad = make_flowchart_graph()
    bad["nodes"][0]["color"] = "red; background:url(x)"
    assert student.put(f"/api/diagrams/{did}", json={"data": bad}).status_code == 400

    bad = make_flowchart_graph()
    bad["edges"].append({"id": "e10", "from": "n1", "to": "n1", "label": ""})
    assert student.put(f"/api/diagrams/{did}", json={"data": bad}).status_code == 400
