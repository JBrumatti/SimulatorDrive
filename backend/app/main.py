from fastapi import FastAPI

from .api import health, websocket
from .session.manager import SessionManager

app = FastAPI(title="Thymio SmartDrive")
app.state.sessions = SessionManager()
app.include_router(health.router, prefix="/api")
app.include_router(websocket.router, prefix="/api")
