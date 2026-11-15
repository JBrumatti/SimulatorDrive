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

    async def probe(self, seq):
        return await self.exchange("sd_probe", [seq], (4, seq, 0))

    async def exchange(self, name, data, key, *, timeout=0.18):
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
            "thymio", "test-node", 50,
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

    def arm(self, driver):
        driver.send_json({"type": "arm", "control": "tilt"})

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
            self.arm(driver)
            pending = self.phase(driver, "arming")
            arm_id = pending["armId"]
            self.assertEqual(self.link.targets, (0, 0))
            self.assertFalse(any(name == "sd_arm" for name, _ in self.link.events))
            self.drive(driver, arm_id, 0, 0)
            armed = self.phase(driver, "armed")
            self.assertEqual((armed["robot"]["left"], armed["robot"]["right"]), (0, 0))
            self.assertNotIn("armId", self.phase(other, "armed"))
            self.arm(other)
            self.assertEqual(self.until(other, lambda msg: msg["type"] == "error")["code"], "invalid-message")

            for seq, steering, expected in ((0, 0, (50, 50)), (1, 1, (60, 40)), (2, -1, (40, 60))):
                if seq > 0:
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
            self.assertNotEqual(self.phase(driver, "arming")["armId"], arm_id)

    def test_watchdog_and_driver_disconnect(self):
        with self.client.websocket_connect("wss://testserver/api/ws/bancada/camera") as camera:
            self.phase(camera, "idle")
            with self.client.websocket_connect("wss://testserver/api/ws/bancada/driver") as driver:
                self.phase(driver, "idle")
                self.phase(camera, "idle")
                self.arm(driver)
                arm_id = self.phase(driver, "arming")["armId"]
                self.drive(driver, arm_id, 0, 0)
                self.phase(driver, "armed")
                stopped = self.phase(driver, "idle")
                self.assertEqual(stopped["robot"]["stopReason"], "watchdog-timeout")
                self.arm(driver)
                self.phase(driver, "arming")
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

    async def wait_targets(self, targets):
        async def wait():
            while self.controller.targets != targets:
                self.changed.clear()
                await self.changed.wait()
        await asyncio.wait_for(wait(), 1)

    async def test_watchdog_with_no_driver_input_never_arms_hardware(self):
        owner = object()
        self.assertTrue(self.controller.arm(owner))
        with self.assertLogs("uvicorn.error.thymio", level="INFO") as logs:
            await self.phase("idle")
        self.assertEqual(self.controller.stop_reason, "watchdog-timeout")
        self.assertTrue(any("origem=driver" in line for line in logs.output))
        self.assertFalse(any(name in ("sd_arm", "sd_drive") for name, _ in self.link.events))

    async def test_idle_probe_timeout_recovers_without_reloading(self):
        exchange = self.link.exchange
        original = self.link

        async def miss_one_probe(name, data, key, **kwargs):
            if name == "sd_probe" and data == [1]:
                raise TimeoutError("sem confirmação de sd_probe")
            return await exchange(name, data, key, **kwargs)

        self.link.exchange = miss_one_probe
        await self.phase("unavailable")
        self.assertFalse(self.controller.arm(object()))
        await self.phase("idle")
        self.assertIs(self.link, original)
        self.assertEqual(self.controller.targets, (0, 0))

    async def test_stop_during_arm_ignores_late_ack(self):
        self.link.release_arm.clear()
        owner = object()
        self.controller.arm(owner)
        self.controller.drive(owner, self.controller.arm_id, 0, 0)
        await asyncio.wait_for(self.link.arm_started.wait(), 1)
        self.controller.stop(owner, "operator")
        self.link.release_arm.set()
        await self.phase("idle")
        self.assertIsNone(self.controller.arm_id)
        self.assertEqual(self.link.targets, (0, 0))
        self.assertEqual([name for name, _ in self.link.events], ["sd_probe", "sd_arm", "sd_stop"])

    async def test_radio_rate_limit_keeps_only_latest_targets_and_stop_bypasses_it(self):
        self.controller.DRIVE_INTERVAL_SECONDS = 0.2
        owner = object()
        self.controller.arm(owner)
        arm_id = self.controller.arm_id
        self.changed.clear()
        self.assertTrue(self.controller.drive(owner, arm_id, 0, 0))
        await self.wait_targets((40, 40))

        self.changed.clear()
        self.assertTrue(self.controller.drive(owner, arm_id, 1, -1))
        self.assertTrue(self.controller.drive(owner, arm_id, 2, 1))
        await asyncio.sleep(0.03)
        self.assertEqual(self.controller.targets, (40, 40))
        await asyncio.wait_for(self.changed.wait(), 1)
        self.assertEqual(self.controller.targets, (60, 20))
        drives = [data for name, data in self.link.events if name == "sd_drive"]
        self.assertEqual([data[2:] for data in drives], [[40, 40], [60, 20]])

        self.assertTrue(self.controller.drive(owner, arm_id, 3, -1))
        self.controller.stop(owner, "operator")
        await self.phase("idle")
        motion_events = [name for name, _ in self.link.events if name != "sd_probe"]
        self.assertEqual(motion_events, ["sd_arm", "sd_drive", "sd_drive", "sd_stop"])
        self.assertEqual(self.link.targets, (0, 0))

    async def test_third_attempt_recovers_the_same_command(self):
        owner = object()
        self.controller.arm(owner)
        exchange = self.link.exchange
        attempted = []

        async def drop_first_two_drive_acks(name, data, key, **kwargs):
            reply = await exchange(name, data, key, **kwargs)
            if name == "sd_drive":
                attempted.append((data, key))
                if len(attempted) < 3:
                    raise TimeoutError()
            return reply

        self.link.exchange = drop_first_two_drive_acks
        self.changed.clear()
        with self.assertLogs("uvicorn.error.thymio", level="INFO") as records:
            self.controller.drive(owner, self.controller.arm_id, 0, 0.5)
            await self.wait_targets((50, 30))
        self.assertTrue(any("sd_drive" in line and "tentativa=3/3" in line for line in records.output))
        self.assertEqual(len(attempted), 3)
        self.assertEqual(attempted, [attempted[0]] * 3)
        self.assertEqual(self.controller.targets, (50, 30))

    async def test_all_attempts_lost_revokes_arm_and_stops(self):
        owner = object()
        self.controller.arm(owner)
        arm_id = self.controller.arm_id
        exchange = self.link.exchange

        async def lose_drive(name, data, key, **kwargs):
            reply = await exchange(name, data, key, **kwargs)
            if name == "sd_drive":
                raise TimeoutError("sem confirmação do Thymio")
            return reply

        self.link.exchange = lose_drive
        self.assertTrue(self.controller.drive(owner, arm_id, 0, 0))
        await self.phase("idle")
        self.assertEqual(self.controller.stop_reason, "thymio-link-lost")
        self.assertIsNone(self.controller.arm_id)
        self.assertFalse(self.controller.drive(owner, arm_id, 1, 0))
        motion_events = [name for name, _ in self.link.events if name != "sd_probe"]
        self.assertEqual(motion_events, ["sd_arm", "sd_drive", "sd_drive", "sd_drive", "sd_stop"])
        self.assertEqual(self.link.targets, (0, 0))

    async def test_stop_during_lost_drive_ack_prevents_retry(self):
        owner = object()
        self.controller.arm(owner)
        exchange = self.link.exchange
        sent = asyncio.Event()
        release = asyncio.Event()

        async def drop_drive_ack(name, data, key, **kwargs):
            reply = await exchange(name, data, key, **kwargs)
            if name == "sd_drive":
                sent.set()
                await release.wait()
                raise TimeoutError()
            return reply

        self.link.exchange = drop_drive_ack
        self.controller.drive(owner, self.controller.arm_id, 0, 0)
        await asyncio.wait_for(sent.wait(), 1)
        self.controller.stop(owner, "operator")
        release.set()
        await self.phase("idle")
        self.assertEqual([name for name, _ in self.link.events].count("sd_drive"), 1)
        self.assertEqual(self.link.targets, (0, 0))

    async def test_stop_can_confirm_on_tenth_attempt_without_rearming(self):
        self.controller.base_speed = 50
        owner = object()
        self.controller.arm(owner)
        arm_id = self.controller.arm_id
        self.controller.drive(owner, arm_id, 0, 0)
        await self.wait_targets((50, 50))
        exchange = self.link.exchange
        stops = []

        async def drop_nine_stop_acks(name, data, key, *, timeout):
            reply = await exchange(name, data, key, timeout=timeout)
            if name == "sd_stop":
                stops.append((data, key, timeout))
                self.assertFalse(self.controller.arm(owner))
                self.assertFalse(self.controller.drive(owner, arm_id, 1, 0))
                if len(stops) < 10:
                    raise TimeoutError("sem confirmação de STOP")
            return reply

        self.link.exchange = drop_nine_stop_acks
        with self.assertLogs("uvicorn.error.thymio", level="INFO") as records:
            self.assertTrue(self.controller.stop(owner, "operator"))
            await self.phase("idle")
        self.assertEqual(len(stops), 10)
        self.assertTrue(all(stop[:2] == stops[0][:2] and stop[2] <= 0.06 for stop in stops))
        self.assertTrue(any("sd_stop" in line and "tentativa=10/10" in line for line in records.output))
        self.assertEqual(self.controller.targets, (0, 0))
        self.assertIsNone(self.controller.arm_id)
        self.assertEqual(PhysicalController.WATCHDOG_SECONDS, 0.3)

    async def test_stop_exhaustion_stays_unconfirmed_and_does_not_send_an_eleventh(self):
        owner = object()
        self.controller.arm(owner)
        arm_id = self.controller.arm_id
        self.controller.drive(owner, arm_id, 0, 0)
        await self.wait_targets((40, 40))
        exchange = self.link.exchange
        previous_link = self.link

        async def lose_stop_ack(name, data, key, **kwargs):
            reply = await exchange(name, data, key, **kwargs)
            if name == "sd_stop":
                raise TimeoutError("sem confirmação de STOP")
            return reply

        self.link.exchange = lose_stop_ack
        self.controller.stop(owner, "operator")
        await self.phase("unconfirmed")
        self.assertEqual([name for name, _ in previous_link.events].count("sd_stop"), 10)
        self.assertIsNone(self.controller.targets)
        self.assertFalse(self.controller.arm(owner))
        self.assertFalse(self.controller.drive(owner, arm_id, 1, 0))

    async def test_link_loss_revokes_arm_and_requires_manual_rearm(self):
        owner = object()
        self.controller.arm(owner)
        old_id = self.controller.arm_id
        self.controller.drive(owner, old_id, 0, 0)
        await self.phase("armed")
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
        self.assertEqual(self.controller.phase, "arming")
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

    async def test_idle_probe_retries_a_lost_response(self):
        client = SimpleNamespace(add_event_received_listener=lambda listener: None)
        link = ThymioLink(client, SimpleNamespace(id_str="node"))
        with patch.object(link, "exchange", side_effect=[TimeoutError(), TimeoutError(), (0, 0, 0)]) as exchange:
            with self.assertLogs("uvicorn.error.thymio", level="INFO") as records:
                self.assertEqual(await link.probe(8), (0, 0, 0))
            self.assertIn("sd_probe seq=8 tentativa=3/3", records.output[0])
            self.assertEqual(exchange.await_count, 3)

    def test_program_interfaces_and_motor_limits(self):
        program, events = read_program((123, 456))
        self.assertIn("var channel_high = 123", program)
        self.assertIn("timer.period[0] = 10", program)
        self.assertIn("ticks = 30", program)
        self.assertEqual(dict(events), {"sd_arm": 3, "sd_drive": 6, "sd_stop": 3, "sd_probe": 3, "sd_ack": 8})
        self.assertEqual(bench_targets(40, 0), (40, 40))
        self.assertEqual(bench_targets(40, 1), (60, 20))
        self.assertEqual(bench_targets(55, -1), (50, 60))
