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
# Logo após carregar o programa, o rádio pode demorar 0,4–0,7 s a responder.
STARTUP_PROBE_ATTEMPTS = 13
logger = logging.getLogger("uvicorn.error").getChild("thymio")


def compatible_node(client, node, connection: str) -> bool:
    # Accept both physical node types in USB mode, including a Wireless-capable
    # robot connected directly by cable. This does not switch the TDM transport.
    allowed = (client.NODE_TYPE_THYMIO2, client.NODE_TYPE_THYMIO2WIRELESS) if connection == "usb" else (
        client.NODE_TYPE_THYMIO2WIRELESS,
    )
    return node.props.get("type") in allowed


def apply_node_type_defaults(client):
    """Restore the omitted NodeType=0 default misread as -1 by tdmclient 0.1.x."""
    from tdmclient import FlatBuffer, Union

    last_packet = None

    def remember_packet(packet):
        nonlocal last_packet
        last_packet = packet
        return packet

    def normalize_nodes(_nodes):
        # This callback runs synchronously while processing NodesChanged.
        # Parse only that packet, avoiding extra work for motor ACKs/sensors.
        message = FlatBuffer()
        message.parse(last_packet, client.SCHEMA)
        if not isinstance(message.root, Union) or message.root.union_type != client.MESSAGE_TYPE_NODES_CHANGED:
            return
        data = message.root.union_data[0]
        if data is None or data.fields[0] is None:
            return
        for encoded_node in data.fields[0][0]:
            if encoded_node.fields[3] is not None:
                continue  # Preserve explicit types, including unknown/invalid ones.
            node = client.find_node(client.bytes_to_id_str(encoded_node.fields[0]))
            if node is not None and node.props.get("type") == -1:
                node.props["type"] = client.NODE_TYPE_THYMIO2

    client.intercept_incoming_message = remember_packet
    client.on_nodes_changed = normalize_nodes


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
        self.on_sensors = None
        self.last_sensor_seq = None
        self.on_signal = None
        self.on_horn = None
        client.add_event_received_listener(self._on_event)

    @classmethod
    async def open(cls, client, node_id: str, connection: str = "wireless"):
        node = await asyncio.wait_for(client.wait_for_node(node_id=node_id), timeout=2)
        if node is None:
            raise RuntimeError("O Thymio configurado não foi encontrado no TDM local.")
        if not compatible_node(client, node, connection):
            raise RuntimeError(f"O nó selecionado não é um Thymio físico compatível com {connection}.")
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
            raise RuntimeError("O grupo TDM tem mais de um nó. Mantém um único Thymio nesse grupo.")

    def poll(self):
        if self.client.tdm.input_thread.comm_error is not None:
            raise ConnectionError("Ligação ao TDM interrompida.")
        self.client.process_waiting_messages()
        if self.node not in self.client.nodes or self.node.status != self.client.NODE_STATUS_READY:
            raise ConnectionError("O Thymio deixou de estar disponível.")
        self.check_group()

    def _on_event(self, node, name, data):
        if node.id_str != self.node.id_str or not isinstance(data, (list, tuple)):
            return
        if len(data) < 2 or tuple(data[:2]) != self.channel:
            return
        if name == "sd_horn_ack":
            if (len(data) == 5 and type(data[2]) is int and 0 <= data[2] <= 32767
                    and type(data[3]) is int and data[3] in (0, 1)
                    and type(data[4]) is int and data[4] in (0, 1) and self.on_horn is not None):
                self.on_horn(*data[2:])
            return
        if name == "sd_signal_ack":
            if (len(data) == 4 and type(data[2]) is int and 0 <= data[2] <= 32767
                    and type(data[3]) is int and 0 <= data[3] <= 3 and self.on_signal is not None):
                self.on_signal(data[2], data[3])
            return
        if name == "sd_sensors":
            if len(data) != 10 or any(type(value) is not int or not 0 <= value <= 32767 for value in data[2:]):
                return
            seq = data[2]
            if self.last_sensor_seq is not None and not 0 < (seq - self.last_sensor_seq) % 32768 < 16384:
                return
            self.last_sensor_seq = seq
            if self.on_sensors is not None:
                self.on_sensors(list(data[3:]))
            return
        if name != "sd_ack" or len(data) != 8:
            return
        data = data[2:]
        if data[0] == 5:
            self.expired_epoch = data[1]
        if self.pending and tuple(data[:3]) == self.pending[0]:
            future = self.pending[1]
            if not future.done():
                future.set_result(tuple(data[3:]))

    async def _send_unconfirmed(self, name: str, data: list[int]):
        # O ACK do robô chega pelo listener; nunca esperar por ele à frente dos motores.
        try:
            error = await asyncio.wait_for(self.node.send_events({name: [*self.channel, *data]}), timeout=0.03)
        except asyncio.TimeoutError as timeout:
            # Em Python 3.10, asyncio.TimeoutError não é TimeoutError: sem esta conversão,
            # um envio lento de buzina ou piscas cortava a ligação ao Thymio.
            raise TimeoutError(f"O TDM local não aceitou {name} em 30 ms.") from timeout
        if error is not None:
            raise RuntimeError(f"Evento {name} recusado pelo TDM: {error}")

    async def send_signal(self, seq: int, side: int):
        await self._send_unconfirmed("sd_signal", [seq, side])

    async def send_horn(self, seq: int, active: int):
        await self._send_unconfirmed("sd_horn", [seq, active])

    async def probe(self, seq: int, attempts: int = PROBE_ATTEMPTS):
        # A consulta é idempotente. Uma resposta perdida com o robô
        # desarmado não precisa de provocar o recarregamento do programa.
        for attempt in range(1, attempts + 1):
            try:
                ack = await self.exchange("sd_probe", [seq], (4, seq, 0), timeout=PROBE_TIMEOUT)
            except TimeoutError:
                if attempt == attempts:
                    raise
            else:
                logger.info("TDM confirmado: sd_probe seq=%d tentativa=%d/%d.",
                            seq, attempt, attempts)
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
    apply_node_type_defaults(client)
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
