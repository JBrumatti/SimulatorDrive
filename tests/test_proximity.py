"""Proximity pipeline checks, using simulated events and no physical connection."""
import asyncio
import os
import unittest
from asyncio import Queue
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, WebSocketDisconnect
from fastapi.testclient import TestClient

from backend.app.api.websocket import router, send_messages
from backend.app.config import Settings
from backend.app.robot.controller import PhysicalController
from backend.app.robot.proximity import ProximityTelemetry
from backend.app.robot.thymio import ThymioLink, read_program
from backend.app.session.manager import SessionManager, enqueue_latest_sensors
from test_stop_alert import NoMotion


class CacheTests(unittest.TestCase):
    def setUp(self):
        self.now = 10.0
        self.cache = ProximityTelemetry(clock=lambda:self.now)

    def test_normalization_clamping_and_actual_sample_age(self):
        self.assertIsNone(self.cache.snapshot()["raw"])
        self.assertTrue(self.cache.update([0,1350,2650,3950,5000,6000,32767]))
        self.assertEqual(self.cache.snapshot()["percent"], [0,27,53,79,100,100,100])
        self.now += 1.2
        self.assertAlmostEqual(self.cache.snapshot()["ageMs"], 1200)
        self.cache.clear()
        self.assertIsNone(self.cache.snapshot()["percent"])

    def test_invalid_data_cannot_refresh_or_replace_the_sample(self):
        raw = [100]*7
        self.cache.update(raw)
        raw[0]=999
        self.now += 2
        for bad in [[], [0]*8, [-1]*7, [True]*7, [float('nan')]*7, [32768]*7]:
            self.assertFalse(self.cache.update(bad))
        self.assertEqual(self.cache.snapshot()["raw"], [100]*7)
        self.assertAlmostEqual(self.cache.snapshot()["ageMs"], 2000)
        copy = self.cache.snapshot()
        copy["raw"][0] = 200
        self.assertEqual(self.cache.snapshot()["raw"][0],100)

    def test_reference_is_configurable_and_validated(self):
        cache = ProximityTelemetry(1000)
        cache.update([270]*7)
        self.assertEqual(cache.snapshot()["percent"], [27]*7)
        for invalid in [0,-1,32768,True,1.5]:
            with self.assertRaises(ValueError): ProximityTelemetry(invalid)
        with patch.dict(os.environ, {"SMARTDRIVE_TDM_NODE_ID":"fake", "SMARTDRIVE_THYMIO_BASE_SPEED":"100", "SMARTDRIVE_PROXIMITY_REFERENCE":"2500"}, clear=True):
            self.assertEqual(Settings.from_env().proximity_reference, 2500)
            for invalid in ["0","-1","32768","bad"]:
                with patch.dict(os.environ, {"SMARTDRIVE_PROXIMITY_REFERENCE":invalid}):
                    with self.assertRaises(ValueError): Settings.from_env()


class SensorEventsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        client=SimpleNamespace(add_event_received_listener=lambda listener:None)
        self.node=SimpleNamespace(id_str="fake")
        self.link=ThymioLink(client,self.node)
        self.link.channel=(7,9)
        self.samples=[]
        self.link.on_sensors=self.samples.append

    def event(self, seq, values=None, node=None, channel=(7,9)):
        self.link._on_event(node or self.node, "sd_sensors", [*channel, seq, *(values if values is not None else [100]*7)])

    async def test_shape_channel_order_duplicates_and_wrap(self):
        self.event(32767)
        self.event(32767)
        self.event(32766)
        self.event(0)
        self.event(1,values=[True]*7)
        self.event(1,values=[])
        self.event(1,channel=(1,2))
        self.event(1,node=SimpleNamespace(id_str="other"))
        self.assertEqual(len(self.samples),2)
        self.event(1)
        self.assertEqual(len(self.samples),3)

    async def test_sensor_event_does_not_resolve_a_motor_confirmation(self):
        future=asyncio.get_running_loop().create_future()
        self.link.pending=((2,5,8),future)
        self.event(1)
        self.assertFalse(future.done())
        self.link._on_event(self.node,"sd_ack",[7,9,2,5,8,5,100,80])
        self.assertEqual(await future,(5,100,80))
        self.assertEqual(self.samples,[[100]*7])

    async def test_program_registers_telemetry_without_changing_ack_size(self):
        program, events=read_program((7,9))
        self.assertIn(("sd_sensors",10),events)
        self.assertIn(("sd_ack",8),events)
        self.assertIn("onevent prox",program)
        self.assertIn("var channel_high = 7",program)


class DeliveryTests(unittest.TestCase):
    def test_time_in_websocket_queue_is_included_in_sample_age(self):
        async def verify():
            queue=Queue()
            original={"type":"sensors","ageMs":50,"_queuedAt":1.0}
            queue.put_nowait(original)
            sent=[]
            class Socket:
                async def send_json(self,message):
                    sent.append(message)
                    raise WebSocketDisconnect()
            scope=SimpleNamespace(cancel=lambda:None)
            with patch("backend.app.api.websocket.monotonic",return_value=3.0):
                await send_messages(Socket(),queue,scope)
            self.assertEqual(sent,[{"type":"sensors","ageMs":2050}])
            self.assertEqual(original["ageMs"],50)
        asyncio.run(verify())

    def test_queue_keeps_latest_sample_and_preserves_control_messages(self):
        queue=Queue()
        first={"type":"status","robot":"armed"}
        second={"type":"error","code":"test"}
        queue.put_nowait(first)
        enqueue_latest_sensors(queue,{"type":"sensors","raw":[1]*7})
        queue.put_nowait(second)
        enqueue_latest_sensors(queue,{"type":"sensors","raw":[2]*7})
        self.assertEqual(queue.get_nowait(),first)
        self.assertEqual(queue.get_nowait(),second)
        self.assertEqual(queue.get_nowait()["raw"],[2]*7)
        self.assertTrue(queue.empty())

    def test_controller_telemetry_never_commands_motors_and_clears_on_close(self):
        updates=[]
        controller=PhysicalController("fake",100,lambda:None,sensors_changed=updates.append,
                                      connect=lambda:self.fail("Must not connect to TDM"))
        before=controller.status()
        controller._on_sensors([100]*7)
        self.assertEqual(controller.status(),before)
        self.assertIsNone(controller.owner)
        self.assertIsNone(controller._latest)
        self.assertEqual(updates[-1]["raw"],[100]*7)
        controller.close()
        self.assertIsNone(updates[-1]["raw"])

    def test_driver_only_late_join_gets_original_age_and_clients_cannot_inject_sensors(self):
        class SensorRobot(NoMotion):
            def __init__(self): self.proximity=ProximityTelemetry(clock=lambda:clock[0])
            def sensor_snapshot(self): return self.proximity.snapshot()
        clock=[10.0]
        robot=SensorRobot()
        robot.proximity.update([1350]*7)
        clock[0]=11.2
        app=FastAPI()
        manager=app.state.sessions=SessionManager(robot)
        app.include_router(router,prefix="/api")
        @app.post("/test-sample")
        async def inject():
            robot.proximity.update([2650]*7)
            manager.publish_sensors(robot.sensor_snapshot())
            return {"ok":True}
        with TestClient(app) as client:
            with client.websocket_connect("/api/ws/pista/camera") as camera:
                self.assertEqual(camera.receive_json()["type"],"status")
                with client.websocket_connect("/api/ws/pista/driver") as driver:
                    self.assertEqual(driver.receive_json()["type"],"status")
                    sample=driver.receive_json()
                    self.assertEqual(sample["raw"],[1350]*7)
                    self.assertGreaterEqual(sample["ageMs"],1199.9)
                    self.assertLess(sample["ageMs"],1400)
                    self.assertNotIn("_queuedAt",sample)
                    camera.receive_json() # Driver join updates pairing status.
                    client.post("/test-sample")
                    self.assertEqual(driver.receive_json()["percent"],[53]*7)
                    self.assertTrue(manager._sessions["pista"].participants["camera"].empty())
                    driver.send_json({"type":"sensors","raw":[0]*7})
                    self.assertEqual(driver.receive_json()["code"],"forbidden-message")
                    with self.assertRaises(WebSocketDisconnect): driver.receive_json()


if __name__ == "__main__": unittest.main()
