import asyncio
from contextlib import ExitStack
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import app
from backend.app.robot.controller import PhysicalController, bench_targets
from backend.app.robot.thymio import ThymioLink, read_program

TOKEN = "test-operator-token"


class BenchLink:
    """Simula confirmações e falhas no limite entre o PC e o TDM."""

    def __init__(self):
        self.expired_epoch = None
        self.targets = (0, 0)
        self.events = []
        self.online = True
        self.arm_started = asyncio.Event()
        self.release_arm = asyncio.Event()
        self.release_arm.set()

    def poll(self):
        if not self.online:
            raise ConnectionError("dongle retirado")

    async def exchange(self, name, data, key):
        self.poll()
        self.events.append((name, data))
        if name == "sd_arm":
            self.arm_started.set()
            await self.release_arm.wait()
            return data[0], 0, 0
        if name == "sd_drive":
            self.targets = tuple(data[2:])
            return data[0], *self.targets
        if name == "sd_stop":
            self.targets = (0, 0)
        return 0, 0, 0


class PhysicalWebSocketTests(TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)

        def make_controller(*args):
            return PhysicalController(*args, connect=ExitStack)

        async def open_link(*args):
            self.link = BenchLink()
            return self.link

        stack.enter_context(patch("backend.app.main.Settings.from_env", return_value=Settings(
            "thymio", "test-node", TOKEN, 40,
        )))
        stack.enter_context(patch("backend.app.main.PhysicalController", side_effect=make_controller))
        stack.enter_context(patch("backend.app.robot.controller.ThymioLink.open", side_effect=open_link))
        self.client = stack.enter_context(TestClient(app))

    def until(self, socket, predicate):
        for _ in range(30):
            message = socket.receive_json()
            if predicate(message):
                return message
        self.fail("O estado esperado não chegou.")

    def phase(self, socket, expected):
        return self.until(socket, lambda msg: msg.get("robot", {}).get("phase") == expected)

    def arm(self, driver, token=TOKEN):
        driver.send_json({"type": "arm", "control": "tilt", "operatorToken": token})

    def drive(self, driver, arm_id, seq, steering):
        driver.send_json({
            "type": "drive", "armId": arm_id, "seq": seq, "throttle": -1, "steering": steering,
        })

    def test_physical_arm_requires_wss(self):
        with self.client.websocket_connect("ws://testserver/api/ws/insecure/driver") as driver:
            self.phase(driver, "idle")
            self.arm(driver)
            self.assertEqual(driver.receive_json()["code"], "https-required")

    def test_forward_curves_stop_and_exclusive_authorization(self):
        self.assertEqual(self.client.get("/api/health").json()["robotMode"], "thymio")
        with self.client.websocket_connect("wss://testserver/api/ws/bancada/driver") as driver, (
            self.client.websocket_connect("wss://testserver/api/ws/other/driver")
        ) as other:
            self.phase(driver, "idle")
            self.phase(other, "idle")
            self.arm(driver, token="incorreto")
            self.assertEqual(driver.receive_json()["code"], "operator-unauthorized")
            self.arm(driver)
            armed = self.phase(driver, "armed")
            arm_id = armed["armId"]
            self.assertEqual((armed["robot"]["left"], armed["robot"]["right"]), (0, 0))
            self.assertNotIn("armId", self.phase(other, "armed"))
            self.arm(other)
            self.assertEqual(other.receive_json()["code"], "invalid-message")

            for seq, steering, expected in ((0, 0, (40, 40)), (1, 1, (60, 20)), (2, -1, (20, 60))):
                self.drive(driver, arm_id, seq, steering)
                state = self.phase(driver, "armed")
                self.assertEqual((state["robot"]["left"], state["robot"]["right"]), expected)

            driver.send_json({"type": "stop", "reason": "operator"})
            self.phase(driver, "stopping")
            stopped = self.phase(driver, "idle")
            self.assertEqual((stopped["robot"]["left"], stopped["robot"]["right"]), (0, 0))
            self.assertNotIn("armId", stopped)
            self.drive(driver, arm_id, 3, 0)
            self.assertEqual(driver.receive_json()["code"], "invalid-message")
            self.arm(driver)
            self.assertNotEqual(self.phase(driver, "armed")["armId"], arm_id)

    def test_watchdog_and_driver_disconnect(self):
        with self.client.websocket_connect("wss://testserver/api/ws/bancada/camera") as camera:
            self.phase(camera, "idle")
            with self.client.websocket_connect("wss://testserver/api/ws/bancada/driver") as driver:
                self.phase(driver, "idle")
                self.phase(camera, "idle")
                self.arm(driver)
                arm_id = self.phase(driver, "armed")["armId"]
                self.drive(driver, arm_id, 0, 0)
                self.phase(driver, "armed")
                stopped = self.phase(driver, "idle")
                self.assertEqual(stopped["robot"]["stopReason"], "watchdog-timeout")
                self.arm(driver)
                self.phase(driver, "armed")
            stopped = self.until(camera, lambda msg: msg.get("robot", {}).get("stopReason") == "driver-disconnected"
                                 and msg["robot"]["phase"] == "idle")
            self.assertEqual(stopped["robot"]["left"], 0)


class PhysicalFailureTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.link = BenchLink()
        self.changed = asyncio.Event()
        self.controller = PhysicalController("test-node", 40, self.changed.set, connect=ExitStack)
        mock = patch("backend.app.robot.controller.ThymioLink.open", side_effect=self.open_link)
        mock.start()
        self.addCleanup(mock.stop)
        self.worker = asyncio.create_task(self.controller.run())
        self.addAsyncCleanup(self.shutdown)
        await self.phase("idle")

    async def open_link(self, *args):
        return self.link

    async def shutdown(self):
        self.controller.close()
        await asyncio.wait_for(self.worker, 3)

    async def phase(self, name):
        async def wait():
            while self.controller.phase != name:
                self.changed.clear()
                await self.changed.wait()
        await asyncio.wait_for(wait(), 2)

    async def test_stop_during_arm_ignores_late_ack(self):
        self.link.release_arm.clear()
        owner = object()
        self.controller.arm(owner)
        await asyncio.wait_for(self.link.arm_started.wait(), 1)
        self.controller.stop(owner, "operator")
        self.link.release_arm.set()
        await self.phase("idle")
        self.assertIsNone(self.controller.arm_id)
        self.assertEqual(self.link.targets, (0, 0))
        self.assertEqual([name for name, _ in self.link.events], ["sd_probe", "sd_arm", "sd_stop"])

    async def test_link_loss_revokes_arm_and_requires_manual_rearm(self):
        owner = object()
        self.controller.arm(owner)
        await self.phase("armed")
        old_id = self.controller.arm_id
        self.link.online = False
        await self.phase("unconfirmed")
        self.assertIsNone(self.controller.status()["left"])
        self.assertIsNone(self.controller.arm_id)
        self.assertFalse(self.controller.arm(owner))
        self.link = BenchLink()
        await self.phase("idle")
        self.assertFalse(self.controller.drive(owner, old_id, 0, 0))
        self.assertEqual(self.link.targets, (0, 0))
        self.assertTrue(self.controller.arm(owner))
        await self.phase("armed")
        self.assertNotEqual(self.controller.arm_id, old_id)


class ThymioLinkTests(IsolatedAsyncioTestCase):
    async def test_only_matching_robot_channel_and_command_confirm_an_exchange(self):
        client = SimpleNamespace(add_event_received_listener=lambda listener: None)
        node = SimpleNamespace(id_str="node")
        link = ThymioLink(client, node)
        link.poll = lambda: None

        async def send(events):
            self.assertEqual(events, {"sd_drive": [*link.channel, 2, 3, 60, 20]})
            reply = [*link.channel, 2, 2, 3, 2, 60, 20]
            link._on_event(SimpleNamespace(id_str="other"), "sd_ack", reply)
            link._on_event(node, "sd_ack", [(link.channel[0] + 1) % 32768, *reply[1:]])
            link._on_event(node, "sd_ack", [*reply[:4], 2, *reply[5:]])
            self.assertFalse(link.pending[1].done())
            link._on_event(node, "sd_ack", reply)

        node.send_events = send
        self.assertEqual(await link.exchange("sd_drive", [2, 3, 60, 20], (2, 2, 3)), (2, 60, 20))

    def test_program_interfaces_and_motor_limits(self):
        program, events = read_program((123, 456))
        self.assertIn("var channel_high = 123", program)
        self.assertIn("timer.period[0] = 10", program)
        self.assertIn("ticks = 30", program)
        self.assertEqual(dict(events), {"sd_arm": 3, "sd_drive": 6, "sd_stop": 3, "sd_probe": 3, "sd_ack": 8})
        self.assertEqual(bench_targets(40, 0), (40, 40))
        self.assertEqual(bench_targets(40, 1), (60, 20))
        self.assertEqual(bench_targets(55, -1), (50, 60))
