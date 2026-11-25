"""Aplicação isolada para os ensaios de navegador, sem ligação ao TDM."""

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from backend.app.api.websocket import router
from backend.app.session.manager import SessionManager
from test_stop_alert import NoMotion

app = FastAPI()
app.state.sessions = SessionManager(NoMotion())
app.include_router(router, prefix="/api")
app.mount("/", StaticFiles(directory="frontend/dist", html=True))
