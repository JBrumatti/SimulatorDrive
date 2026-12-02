from asyncio import create_task
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, WebSocket
from fastapi.staticfiles import StaticFiles

from .api import health, websocket
from .robot.controller import PhysicalController
from .session.manager import SessionManager
from .startup import select_robot, startup_settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = await select_robot(startup_settings())
    controller = PhysicalController(
        settings.node_id, settings.base_speed, lambda: manager.publish_status(),
        proximity_reference=settings.proximity_reference,
        sensors_changed=lambda message: manager.publish_sensors(message),
        connection=settings.connection,
    )
    manager = app.state.sessions = SessionManager(controller, traffic_light_min_size=settings.traffic_light_min_size)
    worker = create_task(controller.run())
    try:
        yield
    finally:
        controller.close()
        await worker


app = FastAPI(title="Thymio SmartDrive", lifespan=lifespan)
app.include_router(health.router, prefix="/api")
app.include_router(websocket.router, prefix="/api")

# Keep unmatched WebSockets out of the HTTP-only static frontend.
@app.websocket("/{path:path}")
async def reject_unknown_socket(socket: WebSocket):
    await socket.close(code=1008)


frontend_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if (frontend_dist / "index.html").is_file():
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")
