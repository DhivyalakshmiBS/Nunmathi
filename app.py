"""NUNMATHI entry point.

Run with:  python app.py
"""
from __future__ import annotations

import os

from backend import create_app

app = create_app()

if __name__ == "__main__":
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "5000"))
    debug = app.config.get("DEBUG", False)
    print(f"\n  NUNMATHI is starting on http://{host}:{port}\n")
    app.run(host=host, port=port, debug=debug, threaded=True)
