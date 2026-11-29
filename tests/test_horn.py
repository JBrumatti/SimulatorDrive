"""Horn command tests use simulated ACKs and never open TDM."""
import asyncio
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace
from asyncio import Queue
from unittest.mock import Mock

from fastapi import FastAPI, WebSocketDisconnect
from fastapi.testclient import TestClient

from backend.app.api.protocol import CLIENT_ROLES
from backend.app.api.websocket import handle_control, router
from backend.app.robot.controller import PhysicalController
from backend.app.robot.horn import HornPlayback
from backend.app.robot.thymio import ThymioLink, read_program
from backend.app.session.manager import SessionManager


class HornStateTests(unittest.TestCase):
    def setUp(self):
        self.now=10.0
        self.owner=object()
        self.horn=HornPlayback(lambda:None,clock=lambda:self.now)

    def test_retry_does_not_change_request_sequence_and_natural_end_does_not_restart(self):
        h=self.horn
        h.request(self.owner,True)
        seq,active=h.packet()
        self.assertEqual(active,1)
        h.acknowledge(seq,1,0)
        self.assertTrue(h.active)
        self.now+=0.251
        self.assertTrue(h.due())
        self.assertEqual(h.packet(),(seq,1))
        h.acknowledge(seq,0,0)
        self.assertFalse(h.requested)
        self.assertFalse(h.due())
        h.acknowledge(seq,1,0)
        self.assertFalse(h.active)

    def test_cancel_and_missing_card_and_expired_confirmation(self):
        h=self.horn
        h.request(self.owner,True)
        seq,_=h.packet()
        h.clear()
        h.acknowledge(seq,1,0)
        self.assertFalse(h.active)
        h.request(self.owner,True)
        h.acknowledge(h.seq,0,1)
        self.assertEqual(h.error,"sd-missing")
        self.assertFalse(h.requested)
        h.request(self.owner,True)
        self.assertIsNone(h.error)
        self.now+=1.001
        h.poll()
        self.assertFalse(h.requested)
        self.assertEqual(h.error,"unconfirmed")
        h.unavailable()
        self.assertFalse(h.due())

    def test_prepared_sound_is_canonical_thymio_wave(self):
        path=Path(__file__).resolve().parents[1]/"robot/sdcard/P0.wav"
        if not path.is_file():
            self.skipTest("P0.wav não está localmente; o utilizador confirmou que o moveu para o cartão.")
        with wave.open(str(path),"rb") as wav:
            self.assertEqual((wav.getnchannels(),wav.getsampwidth(),wav.getframerate(),wav.getcomptype()),(1,1,8000,"NONE"))
            self.assertGreater(wav.getnframes()/8000,109)
            self.assertLess(wav.getnframes()/8000,111)
            frames=wav.getnframes()
        self.assertEqual(path.stat().st_size,44+frames)


class HornControllerTests(unittest.IsolatedAsyncioTestCase):
    async def test_sound_does_not_arm_or_extend_motor_lease_and_stop_cancels(self):
        c=PhysicalController("fake",100,lambda:None,connect=lambda:self.fail("No TDM"))
        c.phase="idle"
        owner=object()
        self.assertTrue(c.set_horn(owner,True))
        self.assertIsNone(c.arm_id)
        self.assertIsNone(c._latest)
        self.assertFalse(c.set_horn(object(),False))
        c.arm(owner)
        deadline=c._deadline
        c.horn.acknowledge(c.horn.seq,1,0)
        self.assertEqual(c._deadline,deadline)
        c.stop(owner,"obstacle-detected")
        self.assertFalse(c.horn.requested)
        self.assertFalse(c.set_horn(owner,True))

    async def test_worker_sends_audio_without_motor_exchange(self):
        c=PhysicalController("fake",100,lambda:None,connect=lambda:self.fail("No TDM"))
        c.phase="idle"
        c.set_horn(object(),True)
        calls=[]
        class Link:
            expired_epoch=None
            def poll(self): pass
            async def send_horn(link,seq,active):
                calls.append((seq,active))
                c.horn.acknowledge(seq,active,0)
                c._closing=True
        await c._serve(Link())
        self.assertEqual(calls,[(c.horn.seq,1)])
        self.assertTrue(c.horn.active)

    async def test_independent_ack_channel_validation_and_motor_ack_untouched(self):
        sent=[]
        async def send_events(events): sent.append(events)
        node=SimpleNamespace(id_str="fake",send_events=send_events)
        link=ThymioLink(SimpleNamespace(add_event_received_listener=lambda cb:None),node)
        link.channel=(1,2)
        acks=[]
        link.on_horn=lambda *args:acks.append(args)
        future=asyncio.get_running_loop().create_future()
        link.pending=((2,5,8),future)
        for data in [[1,2,4,1,0],[1,2,4,True,0],[2,2,4,1,0],[1,2,4,1,9],[1,2,4]]:
            link._on_event(node,"sd_horn_ack",data)
        self.assertEqual(acks,[(4,1,0)])
        self.assertFalse(future.done())
        await link.send_horn(4,1)
        self.assertEqual(sent,[{"sd_horn":[1,2,4,1]}])
        program,events=read_program((1,2))
        self.assertIn(("sd_horn",4),events)
        self.assertIn(("sd_horn_ack",5),events)
        self.assertIn("onevent sound.finished",program)
        self.assertIn("if sd.present > 0 then",program)


class HornProtocolTests(unittest.TestCase):
    def test_driver_only_https_and_boolean_active(self):
        self.assertEqual(CLIENT_ROLES["horn"],("driver",))
        session=Mock()
        queue=Queue()
        for active in [True,False]:
            self.assertIsNone(handle_control({"type":"horn","active":active},session,queue,secure=True,session_id="x"))
            session.set_horn.assert_called_with(active)
        for bad in [1,0,None,"true",[],{}]:
            self.assertEqual(handle_control({"type":"horn","active":bad},session,queue,secure=True,session_id="x"),"invalid-message")
        session.reset_mock()
        handle_control({"type":"horn","active":True},session,queue,secure=False,session_id="x")
        session.set_horn.assert_not_called()
        self.assertEqual(queue.get_nowait()["code"],"https-required")

    def test_websocket_request_ack_natural_end_and_driver_leave(self):
        app=FastAPI()
        c=PhysicalController("fake",100,lambda:manager.publish_status(),connect=lambda:self.fail("No TDM"))
        c.phase="idle"
        manager=app.state.sessions=SessionManager(c)
        app.include_router(router,prefix="/api")
        @app.post("/ack/{active}")
        async def ack(active:int):
            c.horn.acknowledge(c.horn.seq,active,0)
            return {"ok":True}
        with TestClient(app) as client:
            with client.websocket_connect("wss://testserver/api/ws/x/driver") as driver:
                self.assertFalse(driver.receive_json()["robot"]["hornActive"])
                driver.receive_json()
                driver.send_json({"type":"horn","active":True})
                self.assertTrue(driver.receive_json()["robot"]["hornRequested"])
                client.post("/ack/1")
                self.assertTrue(driver.receive_json()["robot"]["hornActive"])
                client.post("/ack/0")
                self.assertFalse(driver.receive_json()["robot"]["hornRequested"])
                driver.send_json({"type":"horn","active":True})
                driver.receive_json()
            self.assertFalse(c.horn.requested)
            with client.websocket_connect("/api/ws/x/camera") as camera:
                camera.receive_json()
                camera.send_json({"type":"horn","active":True})
                self.assertEqual(camera.receive_json()["code"],"forbidden-message")
                with self.assertRaises(WebSocketDisconnect): camera.receive_json()


if __name__=="__main__": unittest.main()
