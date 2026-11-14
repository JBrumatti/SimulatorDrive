from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from .api import health, websocket
from .session.manager import SessionManager

app = FastAPI(title="Thymio SmartDrive")
app.state.sessions = SessionManager()
app.include_router(health.router, prefix="/api")
app.include_router(websocket.router, prefix="/api")

frontend_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if (frontend_dist / "index.html").is_file():
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")
