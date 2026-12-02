"""Escolha local do Thymio antes de iniciar o controlador."""

import asyncio
import logging
import sys
from dataclasses import replace

from .config import Settings
from .robot.thymio import compatible_node, connect_tdm

logger = logging.getLogger("uvicorn.error")
DISCOVERY_SECONDS = 10


def read_choice(prompt: str, count: int) -> int:
    while True:
        try:
            answer = input(prompt).strip()
        except EOFError:
            raise ValueError("Entrada do terminal terminada. Arranque cancelado.") from None
        if answer.isdecimal() and 1 <= int(answer) <= count:
            return int(answer) - 1
        print(f"Escolhe um número entre 1 e {count}.", flush=True)


def startup_settings() -> Settings:
    settings = Settings.from_env()
    if settings.connection != "ask":
        return settings
    if not sys.stdin.isatty():
        raise ValueError(
            "Sem terminal interativo. Define SMARTDRIVE_THYMIO_CONNECTION=usb ou wireless "
            "no ambiente ou no .env."
        )
    print("\nLigação ao Thymio:\n  1. Wireless (dongle USB)\n  2. Cabo USB direto", flush=True)
    connection = ("wireless", "usb")[read_choice("Escolhe [1/2]: ", 2)]
    return Settings.from_env(connection=connection)


async def discover_robots(connection: str):
    # Discovery only: do not lock, compile or send robot commands here.
    with connect_tdm() as client:
        loop = asyncio.get_running_loop()
        started = stable_since = loop.time()
        previous = None
        while True:
            client.process_waiting_messages()
            transport_error = client.tdm.input_thread.comm_error
            if transport_error is not None:
                raise ConnectionError(f"Ligação ao TDM interrompida: {transport_error}")
            nodes = [(node.id_str, node.props.get("name") or "Thymio",
                      node.props.get("type"), node.status) for node in client.nodes]
            snapshot = sorted(nodes)
            if snapshot != previous:
                previous = snapshot
                stable_since = loop.time()
            choices = sorted((node.id_str, node.props.get("name") or "Thymio")
                             for node in client.nodes if compatible_node(client, node, connection)
                             and node.status != client.NODE_STATUS_DISCONNECTED)
            now = loop.time()
            if now - started >= DISCOVERY_SECONDS or (
                choices and now - started >= 2 and now - stable_since >= 1
            ):
                if client.protocol_version is None:
                    raise TimeoutError("O TDM aceitou a ligação, mas não concluiu a negociação inicial.")
                return choices, nodes
            await asyncio.sleep(0.05)


async def select_robot(settings: Settings) -> Settings:
    if not settings.node_id:
        while True:
            logger.info("A procurar Thymio (%s) no TDM local, até %s segundos…",
                        settings.connection, DISCOVERY_SECONDS)
            nodes = []
            choices = []
            problem = ""
            try:
                choices, nodes = await discover_robots(settings.connection)
            except ConnectionRefusedError:
                problem = "O TDM não está a responder em 127.0.0.1:8596. Abre o Thymio Suite e mantém-no aberto."
            except Exception as error:
                problem = f"Não foi possível consultar o TDM local: {error}"
            if choices:
                break
            if not problem:
                problem = (
                    "O TDM respondeu, mas não mostrou nenhum Thymio físico compatível. "
                    "Confirma primeiro que o robô aparece no Thymio Suite."
                )
                if settings.connection == "usb":
                    problem += " Liga o cabo USB diretamente ao robô e retira o dongle durante a verificação."
                for node_id, name, kind, status in nodes:
                    logger.warning("Nó recebido pelo TDM: nome=%s id=%s tipo=%s estado=%s.",
                                   name, node_id, kind, status)
            if not sys.stdin.isatty():
                raise ValueError(problem)
            logger.warning("%s", problem)
            print("\n  1. Voltar a procurar\n  2. Cancelar o arranque", flush=True)
            if read_choice("Escolhe [1/2]: ", 2) == 1:
                raise ValueError("Arranque cancelado pelo utilizador.")
        selected = 0
        if len(choices) > 1:
            if not sys.stdin.isatty():
                raise ValueError(
                    f"Há vários Thymios. Define SMARTDRIVE_TDM_{settings.connection.upper()}_NODE_ID "
                    "com o ID pretendido."
                )
            print("\nThymios encontrados:", flush=True)
            for index, (node_id, name) in enumerate(choices, 1):
                print(f"  {index}. {name} — {node_id}", flush=True)
            selected = read_choice("Escolhe o robô: ", len(choices))
        settings = replace(settings, node_id=choices[selected][0])
    label = "cabo USB direto" if settings.connection == "usb" else "Wireless (dongle USB)"
    logger.info("Thymio selecionado: ligação=%s id=%s.", label, settings.node_id)
    return settings
