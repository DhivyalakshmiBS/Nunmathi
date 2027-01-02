"""NUNMATHI Flask application factory."""
from __future__ import annotations

import logging
import traceback

from flask import Flask, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException

from .config import FRONTEND_DIR, Config
from .errors import APIError
from .extensions import db
from .security import enforce_csrf, load_auth_state

log = logging.getLogger("nunmathi")


def create_app(config: dict | None = None, ai_client=None) -> Flask:
    app = Flask(
        __name__,
        static_folder=str(FRONTEND_DIR / "static"),
        static_url_path="/static",
    )
    app.config.from_object(Config)
    if config:
        app.config.update(config)
    app.json.sort_keys = False

    db.init_app(app)

    # --- AI client (injectable for tests) -------------------------------------
    if ai_client is None:
        from .ai.gemini import GeminiClient

        ai_client = GeminiClient(
            api_key=app.config.get("GEMINI_API_KEY", ""),
            model=app.config.get("GEMINI_MODEL", "gemini-2.5-flash"),
            timeout_ms=int(app.config.get("GEMINI_TIMEOUT_MS", 90000)),
            max_retries=int(app.config.get("GEMINI_MAX_RETRIES", 2)),
        )
    app.extensions["ai"] = ai_client

    # --- Request lifecycle hooks ----------------------------------------------
    app.before_request(load_auth_state)
    app.before_request(enforce_csrf)

    _register_blueprints(app)
    _register_error_handlers(app)
    _register_spa_routes(app)

    @app.after_request
    def security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        if not request.path.startswith("/static/"):
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
                "script-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; "
                "base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
            )
        return response

    with app.app_context():
        db.create_all()

    return app


def _register_blueprints(app: Flask) -> None:
    from .routes.assessments_staff import assessments_staff_bp
    from .routes.assessments_student import assessments_student_bp
    from .routes.auth import auth_bp
    from .routes.dashboard import dashboard_bp
    from .routes.generation import generation_bp
    from .routes.uploads import uploads_bp
    from .routes.visual import visual_bp

    for blueprint in (
        auth_bp,
        dashboard_bp,
        uploads_bp,
        generation_bp,
        visual_bp,
        assessments_staff_bp,
        assessments_student_bp,
    ):
        app.register_blueprint(blueprint)


def _register_error_handlers(app: Flask) -> None:
    from .ai.gemini import AIError

    @app.errorhandler(AIError)
    def handle_ai_error(err: AIError):
        response = jsonify({"error": {"code": err.code, "message": err.message}})
        response.status_code = err.status
        return response

    @app.errorhandler(APIError)
    def handle_api_error(err: APIError):
        response = jsonify(err.to_response_body())
        response.status_code = err.status
        for key, value in err.headers.items():
            response.headers[key] = value
        return response

    @app.errorhandler(HTTPException)
    def handle_http_error(err: HTTPException):
        if err.code == 413:
            body = {"error": {"code": "payload_too_large",
                              "message": "The uploaded file is too large. The maximum size is 6 MB."}}
        elif err.code == 404:
            body = {"error": {"code": "not_found", "message": "The requested resource was not found."}}
        elif err.code == 405:
            body = {"error": {"code": "method_not_allowed", "message": "This method is not allowed here."}}
        else:
            body = {"error": {"code": "http_error", "message": err.description or "Request failed."}}
        response = jsonify(body)
        response.status_code = err.code or 500
        return response

    @app.errorhandler(Exception)
    def handle_unexpected_error(err: Exception):
        db.session.rollback()
        log.error("Unhandled error on %s %s: %s\n%s", request.method, request.path, err,
                  traceback.format_exc())
        response = jsonify({"error": {"code": "server_error",
                                      "message": "Something went wrong on the server. Please try again."}})
        response.status_code = 500
        return response


def _register_spa_routes(app: Flask) -> None:
    @app.get("/")
    def serve_index():
        response = send_from_directory(FRONTEND_DIR, "index.html")
        response.headers["Cache-Control"] = "no-cache"
        return response

    @app.get("/favicon.ico")
    def favicon():
        return send_from_directory(FRONTEND_DIR / "static", "favicon.svg", mimetype="image/svg+xml")

    @app.get("/<path:path>")
    def spa_fallback(path: str):
        # Unknown API routes keep JSON semantics; everything else is the SPA shell.
        if path.startswith("api/"):
            return jsonify({"error": {"code": "not_found", "message": "API endpoint not found."}}), 404
        response = send_from_directory(FRONTEND_DIR, "index.html")
        response.headers["Cache-Control"] = "no-cache"
        return response
