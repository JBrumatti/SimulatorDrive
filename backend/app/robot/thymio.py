"""Ligação ao programa de bancada do Thymio via TDM local."""

import asyncio
import logging
from contextlib import contextmanager
from pathlib import Path
from secrets import randbelow
from socket import SHUT_RD
from xml.etree import ElementTree

PROGRAM_PATH = Path(__file__).resolve().parents[3] / "robot" / "aseba" / "watchdog.aesl"
ACK_TIMEOUT = 0.18
PROBE_TIMEOUT = 0.15
PROBE_ATTEMPTS = 3
logger = logging.getLogger("uvicorn.error").getChild("thymio")


def read_program(channel: tuple[int, int]) -> tuple[str, list[tuple[str, int]]]:
    root = ElementTree.parse(PROGRAM_PATH).getroot()
    program = root.findtext("node").replace("var channel_high = 0", f"var channel_high = {channel[0]}")
    program = program.replace("var channel_low = 0", f"var channel_low = {channel[1]}")
    return program, [
        (event.attrib["name"], int(event.attrib["size"])) for event in root.findall("event")
    ]


class ThymioLink:
    def __init__(self, client, node):
        self.client = client
        self.node = node
        self.channel = (randbelow(32768), randbelow(32768))
        self.pending: tuple[tuple[int, int, int], asyncio.Future] | None = None
        self.expired_epoch: int | None = None
        client.add_event_received_listener(self._on_event)

    @classmethod
    async def open(cls, client, node_id: str):
        node = await asyncio.wait_for(client.wait_for_node(node_id=node_id), timeout=2)
        if node is None:
            raise RuntimeError("O Thymio configurado não foi encontrado no TDM local.")
        if node.props.get("type") != client.NODE_TYPE_THYMIO2WIRELESS:
            raise RuntimeError("O nó selecionado não é um Thymio Wireless.")
        if node.status != client.NODE_STATUS_AVAILABLE:
            raise RuntimeError("O nó selecionado está ocupado ou indisponível.")
        link = cls(client, node)
        link.check_group()
        await asyncio.wait_for(node.lock(), timeout=1)
        program, events = read_program(link.channel)
        for action, args, kwargs in (
            (node.register_events, (events,), {}),
            (node.compile, (program,), {}),
            (node.watch, (), {"events": True}),
            (node.run, (), {}),
        ):
            error = await asyncio.wait_for(action(*args, **kwargs), timeout=2)
            if error is not None:
                raise RuntimeError(f"O Thymio recusou a preparação do programa: {error}")
        return link

    def check_group(self):
        # O TDM entrega eventos ao grupo do nó.
        if any(peer.id_str != self.node.id_str
               and peer.props.get("group_id_str") == self.node.props.get("group_id_str")
               for peer in self.client.nodes):
            raise RuntimeError("O grupo TDM tem mais de um nó. Emparelha um único Thymio com o dongle.")

    def poll(self):
        if self.client.tdm.input_thread.comm_error is not None:
            raise ConnectionError("Ligação ao TDM interrompida.")
        self.client.process_waiting_messages()
        if self.node not in self.client.nodes or self.node.status != self.client.NODE_STATUS_READY:
            raise ConnectionError("O Thymio deixou de estar disponível.")
        self.check_group()

    def _on_event(self, node, name, data):
        if node.id_str != self.node.id_str or name != "sd_ack" or len(data) != 8:
            return
        if tuple(data[:2]) != self.channel:
            return
        data = data[2:]
        if data[0] == 5:
            self.expired_epoch = data[1]
        if self.pending and tuple(data[:3]) == self.pending[0]:
            future = self.pending[1]
            if not future.done():
                future.set_result(tuple(data[3:]))

    async def probe(self, seq: int):
        # A consulta é idempotente. Uma resposta perdida com o robô
        # desarmado não precisa de provocar o recarregamento do programa.
        for attempt in range(1, PROBE_ATTEMPTS + 1):
            try:
                ack = await self.exchange("sd_probe", [seq], (4, seq, 0), timeout=PROBE_TIMEOUT)
            except TimeoutError:
                if attempt == PROBE_ATTEMPTS:
                    raise
            else:
                logger.info("TDM confirmado: sd_probe seq=%d tentativa=%d/%d.",
                            seq, attempt, PROBE_ATTEMPTS)
                return ack

    async def exchange(
        self, name: str, data: list[int], key: tuple[int, int, int], timeout: float = ACK_TIMEOUT,
    ):
        self.poll()
        reply = asyncio.get_running_loop().create_future()
        self.pending = key, reply
        forwarded = False

        async def send_and_confirm():
            nonlocal forwarded
            error = await self.node.send_events({name: [*self.channel, *data]})
            if error is not None:
                raise RuntimeError(f"Evento {name} recusado pelo TDM: {error}")
            forwarded = True
            while not reply.done():
                self.poll()
                await asyncio.sleep(0.005)
            return reply.result()

        try:
            return await asyncio.wait_for(send_and_confirm(), timeout=timeout)
        except asyncio.TimeoutError as error:
            if not forwarded and reply.done():
                return reply.result()
            source = "O Thymio" if forwarded else "O TDM local"
            raise TimeoutError(f"{source} não confirmou {name} dentro do prazo.") from error
        finally:
            self.pending = None


@contextmanager
def connect_tdm():
    from tdmclient import ClientAsync

    client = ClientAsync(tdm_addr="127.0.0.1")
    # Send/wait in the library otherwise sleeps 100 ms between polls.
    client.DEFAULT_SLEEP = 0.001
    transport = client.tdm
    try:
        yield client
    finally:
        # Unblock tdmclient's reader even if the peer has stopped responding.
        transport.request_shutdown()
        try:
            transport.io.socket.shutdown(SHUT_RD)
        except OSError:
            pass
        transport.input_thread.join(timeout=0.1)
        transport.io.socket.close()
        client.tdm = None
