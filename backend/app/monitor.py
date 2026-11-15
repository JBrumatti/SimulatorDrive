"""Arranque do SmartDrive com um painel de leitura local."""

from argparse import ArgumentParser
from asyncio import sleep
from contextlib import ExitStack, asynccontextmanager
from ipaddress import IPv4Address
from os import environ, name as os_name
from pathlib import Path
from socket import SO_REUSEADDR, SOL_SOCKET, socket

import uvicorn
from anyio import create_task_group, fail_after, move_on_after
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .main import app
from .monitor_state import MonitorUpdates
from .video.preview import PanelConnection, PreviewRelay

LOCAL_HOST = "127.0.0.1"
DEFAULT_LOG = Path(__file__).resolve().parents[2] / "certs" / "thymio-bancada.log"
NO_STORE = {"Cache-Control": "no-store"}
STATIC_DIR = Path(__file__).with_name("monitor_static")
PREVIEW_BUNDLE = Path(__file__).resolve().parents[2] / "frontend" / "dist-monitor" / "preview-peer.js"


@asynccontextmanager
async def monitor_lifespan(monitor_app: FastAPI):
    path = Path(environ.get("SMARTDRIVE_BENCH_LOG") or DEFAULT_LOG).expanduser()
    async with app.router.lifespan_context(app):
        manager = app.state.sessions
        updates = MonitorUpdates(manager, path)
        monitor_app.state.updates = updates
        monitor_app.state.preview = manager.preview = PreviewRelay(manager)
        manager.monitor_changed = updates.changed
        async with create_task_group() as tasks:
            tasks.start_soon(updates.watch_log)
            try:
                yield
            finally:
                tasks.cancel_scope.cancel()


monitor = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=monitor_lifespan)


def monitor_origins(host: str, port: int) -> tuple[str, ...]:
    suffix = f":{port}" if port != 80 else ""
    hosts = (LOCAL_HOST, "localhost") if host == LOCAL_HOST else (host,)
    return tuple(f"http://{name}{suffix}" for name in hosts)


@monitor.get("/")
async def monitor_page(request: Request):
    sources = " ".join(origin.replace("http://", "ws://") for origin in monitor_origins(*request.scope["server"]))
    return FileResponse(STATIC_DIR / "index.html", headers={
        **NO_STORE,
        "Content-Security-Policy": (
            f"default-src 'self'; connect-src 'self' {sources}; "
            "object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        ),
    })


@monitor.get("/monitor-assets/preview-peer.js")
async def preview_bundle():
    if not PREVIEW_BUNDLE.is_file():
        raise HTTPException(status_code=404)
    return FileResponse(PREVIEW_BUNDLE, media_type="text/javascript", headers=NO_STORE)


async def send_updates(socket: WebSocket, updates: MonitorUpdates, panel: PanelConnection) -> int:
    with fail_after(5):
        await updates.refresh_log()
        previous = updates.state()
        await socket.send_json(previous.snapshot())
    while True:
        await panel.wake.wait()
        await sleep(0.1)
        panel.wake.clear()
        if panel.overloaded:
            return 1013
        for _ in range(len(panel.messages)):
            with fail_after(5):
                await socket.send_json(panel.messages.popleft())
        current = updates.state()
        delta = current.delta_from(previous)
        if delta is not None:
            with fail_after(5):
                await socket.send_json(delta)
        previous = current


@monitor.websocket("/api/monitor/ws")
async def monitor_socket(socket: WebSocket):
    origins = socket.headers.getlist("origin")
    if len(origins) != 1 or origins[0] not in monitor_origins(*socket.scope["server"]):
        await socket.close(code=1008)
        return
    updates = socket.app.state.updates
    preview = socket.app.state.preview
    panel = PanelConnection()
    await socket.accept()
    updates.subscribers.add(panel.wake)
    close_code = None
    try:
        async with create_task_group() as tasks:
            async def publish():
                nonlocal close_code
                try:
                    close_code = await send_updates(socket, updates, panel)
                except TimeoutError:
                    close_code = 1013
                except WebSocketDisconnect:
                    pass
                finally:
                    tasks.cancel_scope.cancel()

            tasks.start_soon(publish)
            while True:
                frame = await socket.receive()
                if frame["type"] == "websocket.disconnect":
                    break
                if not preview.receive_panel(panel, frame.get("text")):
                    close_code = 1008
                    break
            tasks.cancel_scope.cancel()
        if close_code is not None:
            with move_on_after(1):
                await socket.close(code=close_code)
    finally:
        preview.disconnect_panel(panel)
        updates.subscribers.discard(panel.wake)


monitor.mount("/monitor-assets", StaticFiles(directory=STATIC_DIR))


def listener_application(monitor_port: int, lan_host: str | None = None, lan_client: str | None = None):
    local_monitor = TrustedHostMiddleware(monitor, allowed_hosts=[LOCAL_HOST, "localhost"])
    lan_monitor = TrustedHostMiddleware(monitor, allowed_hosts=[lan_host]) if lan_host else None

    async def route_listener(scope, receive, send):
        # ASGI's server address is from the bound socket, independent of request headers.
        address = scope.get("server")
        if scope["type"] == "lifespan":
            await monitor(scope, receive, send)
        elif address and address[1] == monitor_port:
            if lan_monitor is not None and address[0] == lan_host:
                peer = scope.get("client")
                if not peer or peer[0] != lan_client:
                    if scope["type"] == "websocket":
                        await send({"type": "websocket.close", "code": 1008})
                    else:
                        await PlainTextResponse("Acesso ao painel recusado.", status_code=403)(scope, receive, send)
                    return
                await lan_monitor(scope, receive, send)
            else:
                await local_monitor(scope, receive, send)
        else:
            await app(scope, receive, send)

    return route_listener


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--app-port", type=int, default=8765, help="Porta da aplicação dos telemóveis")
    parser.add_argument("--monitor-port", type=int, default=8766, help="Porta do painel local")
    parser.add_argument("--monitor-lan-host", type=IPv4Address, help="IPv4 local adicional para o painel")
    parser.add_argument("--monitor-lan-client", type=IPv4Address, help="IPv4 do único PC autorizado na rede")
    args = parser.parse_args()
    ports = (args.app_port, args.monitor_port)
    if len(set(ports)) != 2 or any(port < 1 or port > 65535 for port in ports):
        parser.error("Usa duas portas diferentes entre 1 e 65535.")
    lan_addresses = (args.monitor_lan_host, args.monitor_lan_client)
    if any(lan_addresses) and (not all(lan_addresses) or any(
        addr.is_loopback or addr.is_unspecified or addr.is_multicast or addr == IPv4Address("255.255.255.255")
        for addr in lan_addresses if addr is not None
    )):
        parser.error("Indica dois endereços IPv4 da rede para o painel e o PC autorizado.")
    lan_host, lan_client = (str(addr) if addr is not None else None for addr in lan_addresses)
    bindings = [(LOCAL_HOST, port) for port in ports]
    if lan_host:
        bindings.append((lan_host, args.monitor_port))

    config = uvicorn.Config(
        listener_application(args.monitor_port, lan_host, lan_client),
        proxy_headers=True, forwarded_allow_ips=LOCAL_HOST, lifespan="on",
    )
    with ExitStack() as stack:
        listeners = []
        for host, port in bindings:
            listener = stack.enter_context(socket())
            if os_name != "nt":
                listener.setsockopt(SOL_SOCKET, SO_REUSEADDR, 1)
            try:
                listener.bind((host, port))
            except OSError as error:
                raise SystemExit(f"Não foi possível abrir {host}:{port}: {error}") from error
            listeners.append(listener)
        print(
            f"Aplicação: http://{LOCAL_HOST}:{args.app_port} | Painel: http://{LOCAL_HOST}:{args.monitor_port}",
            flush=True,
        )
        uvicorn.Server(config).run(sockets=listeners)


if __name__ == "__main__":
    main()
