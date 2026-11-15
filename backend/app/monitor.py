"""Arranque do SmartDrive com um painel de leitura local."""

from argparse import ArgumentParser
from contextlib import ExitStack
from os import environ, fstat, name as os_name
from pathlib import Path
from socket import SO_REUSEADDR, SOL_SOCKET, socket
from time import time

import uvicorn
from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .main import app

LOCAL_HOST = "127.0.0.1"
DEFAULT_LOG = Path(__file__).resolve().parents[2] / "certs" / "thymio-bancada.log"
LOG_LINE_COUNT = 30
LOG_READ_LIMIT = 256 * 1024
NO_STORE = {"Cache-Control": "no-store"}
STATIC_DIR = Path(__file__).with_name("monitor_static")

monitor = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
monitor.add_middleware(TrustedHostMiddleware, allowed_hosts=[LOCAL_HOST, "localhost"])


@monitor.get("/")
async def monitor_page():
    return FileResponse(STATIC_DIR / "index.html", headers={
        **NO_STORE,
        "Content-Security-Policy": "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    })


@monitor.get("/api/monitor")
async def monitor_status():
    manager = app.state.sessions
    return JSONResponse(
        {
            "server": {"robotMode": app.state.settings.robot_mode, "updatedAt": int(time() * 1000)},
            "robot": manager.physical.status() if manager.physical else None,
            "sessions": manager.monitor_sessions(),
        },
        headers=NO_STORE,
    )


def read_bench_log(path: Path) -> dict[str, object]:
    # Reopen by path on each read, so a missing or rotated file is picked up again.
    try:
        with path.open("rb") as log:
            metadata = fstat(log.fileno())
            offset = max(0, metadata.st_size - LOG_READ_LIMIT)
            first_incomplete = False
            if offset:
                log.seek(offset - 1)
                first_incomplete = log.read(1) != b"\n"
            data = log.read(LOG_READ_LIMIT)
    except FileNotFoundError:
        return {"state": "missing", "source": path.name, "lines": []}
    except OSError:
        return {"state": "unreadable", "source": path.name, "lines": []}

    lines = data.split(b"\n") if data else []
    if data.endswith(b"\n"):
        lines.pop()
    limited = offset > 0 and (
        len(lines) < LOG_LINE_COUNT or (len(lines) == LOG_LINE_COUNT and first_incomplete)
    )
    return {
        "state": "ready",
        "source": path.name,
        "lines": [line.rstrip(b"\r").decode("utf-8", errors="replace") for line in lines[-LOG_LINE_COUNT:]],
        "modifiedAt": int(metadata.st_mtime * 1000),
        "limited": limited,
    }


@monitor.get("/api/monitor/log")
async def monitor_log():
    path = Path(environ.get("SMARTDRIVE_BENCH_LOG") or DEFAULT_LOG).expanduser()
    log = await run_in_threadpool(read_bench_log, path)
    return JSONResponse(log, headers=NO_STORE)


monitor.mount("/monitor-assets", StaticFiles(directory=STATIC_DIR))


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--app-port", type=int, default=8765, help="Porta da aplicação dos telemóveis")
    parser.add_argument("--monitor-port", type=int, default=8766, help="Porta do painel local")
    args = parser.parse_args()
    ports = (args.app_port, args.monitor_port)
    if len(set(ports)) != 2 or any(port < 1 or port > 65535 for port in ports):
        parser.error("Usa duas portas diferentes entre 1 e 65535.")

    async def route_listener(scope, receive, send):
        # ASGI's server address is from the bound socket, independent of request headers.
        address = scope.get("server")
        application = monitor if address and address[1] == args.monitor_port else app
        await application(scope, receive, send)

    config = uvicorn.Config(
        route_listener, proxy_headers=True, forwarded_allow_ips=LOCAL_HOST, lifespan="on",
    )
    with ExitStack() as stack:
        listeners = []
        for port in ports:
            listener = stack.enter_context(socket())
            if os_name != "nt":
                listener.setsockopt(SOL_SOCKET, SO_REUSEADDR, 1)
            try:
                listener.bind((LOCAL_HOST, port))
            except OSError as error:
                raise SystemExit(f"Não foi possível abrir {LOCAL_HOST}:{port}: {error}") from error
            listeners.append(listener)
        print(
            f"Aplicação: http://{LOCAL_HOST}:{args.app_port} | Painel: http://{LOCAL_HOST}:{args.monitor_port}",
            flush=True,
        )
        uvicorn.Server(config).run(sockets=listeners)


if __name__ == "__main__":
    main()
