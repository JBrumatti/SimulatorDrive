"""Indicators through simulated controller/TDM events; no physical connection."""
import asyncio
import unittest
from asyncio import Queue
from types import SimpleNamespace
from unittest.mock import Mock

from fastapi import FastAPI, WebSocketDisconnect
from fastapi.testclient import TestClient

from backend.app.api.protocol import CLIENT_ROLES
from backend.app.api.websocket import handle_control, router
from backend.app.robot.controller import PhysicalController
from backend.app.robot.thymio import ThymioLink, read_program
from backend.app.robot.turn_signals import TurnSignals
from backend.app.session.manager import SessionManager


class SignalStateTests(unittest.TestCase):
    def setUp(self):
        self.now=10.0
        self.updates=[]
        self.signals=TurnSignals(lambda:self.updates.append(True),clock=lambda:self.now)
        self.owner=object()

    def test_only_current_ack_can_confirm_and_cancel_prevents_late_reactivation(self):
        s=self.signals
        s.request(self.owner,"left")
        seq,code=s.packet()
        self.assertEqual((s.requested,s.confirmed,code),("left","off",1))
        s.acknowledge(seq-1,1)
        s.acknowledge(seq,2)
        self.assertEqual(s.confirmed,"off")
        s.acknowledge(seq,1)
        self.assertEqual(s.confirmed,"left")
        s.clear()
        s.acknowledge(seq,1)
        self.assertEqual((s.requested,s.confirmed),("off","off"))
        seq,code=s.packet()
        s.acknowledge(seq,code)
        self.assertFalse(s.due())

    def test_renewal_and_ack_expiry_and_sequence_wrap(self):
        s=self.signals
        s.seq=32766
        s.request(self.owner,"right")
        seq,code=s.packet()
        self.assertEqual((seq,code),(0,2))
        s.acknowledge(seq,code)
        self.now+=0.249
        self.assertFalse(s.due())
        self.now+=0.002
        self.assertTrue(s.due())
        self.assertEqual(s.packet(),(1,2))
        self.now+=1
        s.poll()
        self.assertEqual(s.confirmed,"off")
        self.assertEqual(s.requested,"right")
        s.unavailable()
        self.assertEqual(s.requested,"off")
        self.assertFalse(s.due())

    def test_other_session_cannot_clear_the_indicator(self):
        self.signals.request(self.owner,"left")
        self.signals.clear(object())
        self.assertEqual(self.signals.requested,"left")

    def test_both_uses_code_three_and_cancel_rejects_late_both_ack(self):
        s=self.signals
        s.request(self.owner,"both")
        seq,code=s.packet()
        self.assertEqual(code,3)
        s.acknowledge(seq,code)
        self.assertEqual(s.confirmed,"both")
        s.request(self.owner,"right")
        s.acknowledge(seq,code)
        self.assertEqual(s.confirmed,"off")
        seq,code=s.packet()
        s.acknowledge(seq,code)
        self.assertEqual(s.confirmed,"right")
        s.clear()
        self.assertEqual(s.requested,"off")


class SignalControllerTests(unittest.IsolatedAsyncioTestCase):
    def controller(self):
        c=PhysicalController("fake",100,lambda:None,connect=lambda:self.fail("Must not open TDM"))
        c.phase="idle"
        c.targets=(0,0)
        return c

    async def test_indicators_do_not_arm_or_extend_motor_deadline_and_stop_clears(self):
        c=self.controller()
        owner=object()
        self.assertTrue(c.set_turn_signal(owner,"left"))
        self.assertIsNone(c.owner)
        self.assertIsNone(c.arm_id)
        self.assertIsNone(c._latest)
        c.arm(owner)
        arm=c.arm_id
        deadline=c._deadline
        self.assertTrue(c.set_turn_signal(owner,"right"))
        self.assertEqual((c.arm_id,c._deadline),(arm,deadline))
        c.stop(owner,"operator")
        self.assertEqual(c.signals.requested,"off")
        self.assertFalse(c.set_turn_signal(owner,"left"))

    async def test_motor_owner_excludes_other_sessions_and_driver_leave_clears_at_rest(self):
        c=self.controller()
        manager=SessionManager(c)
        a=manager.join("a","driver")
        b=manager.join("b","driver")
        self.assertTrue(a.set_turn_signal("left"))
        self.assertFalse(b.set_turn_signal("right"))
        c.arm(a)
        self.assertFalse(b.set_turn_signal("off"))
        c.phase="idle"
        c.owner=None
        manager.leave("a","driver",a.participants["driver"])
        self.assertEqual(c.signals.requested,"off")

    async def test_worker_transmits_lights_without_motor_exchange(self):
        c=self.controller()
        c.set_turn_signal(object(),"right")
        packets=[]
        class Link:
            expired_epoch=None
            def poll(self): pass
            async def send_signal(link,seq,side):
                packets.append((seq,side))
                c.signals.acknowledge(seq,side)
                c._closing=True
            async def exchange(*args,**kwargs): self.fail("No motor event expected")
        await c._serve(Link())
        self.assertEqual(packets[0][1],2)
        self.assertEqual(c.signals.confirmed,"right")
        self.assertEqual(c.targets,(0,0))


class SignalProtocolTests(unittest.IsolatedAsyncioTestCase):
    async def test_driver_only_https_and_values(self):
        self.assertEqual(CLIENT_ROLES["turn-signal"],("driver",))
        session=Mock()
        queue=Queue()
        for side in ["off","left","right","both"]:
            self.assertIsNone(handle_control({"type":"turn-signal","side":side},session,queue,secure=True,session_id="x"))
            session.set_turn_signal.assert_called_with(side)
        for side in [None,True,1,"LEFT",[],{}]:
            self.assertEqual(handle_control({"type":"turn-signal","side":side},session,queue,secure=True,session_id="x"),"invalid-message")
        session.reset_mock()
        handle_control({"type":"turn-signal","side":"left"},session,queue,secure=False,session_id="x")
        session.set_turn_signal.assert_not_called()
        self.assertEqual(queue.get_nowait()["command"],"turn-signal")

    async def test_light_ack_does_not_resolve_motor_ack_and_checks_channel(self):
        node=SimpleNamespace(id_str="fake")
        sent=[]
        async def send_events(events): sent.append(events)
        node.send_events=send_events
        link=ThymioLink(SimpleNamespace(add_event_received_listener=lambda cb:None),node)
        link.channel=(1,2)
        received=[]
        link.on_signal=lambda seq,side:received.append((seq,side))
        future=asyncio.get_running_loop().create_future()
        link.pending=((2,3,4),future)
        for data in [[1,2,3,1],[1,2,True,1],[1,2,3,4],[9,2,3,1],[1,2,3]]:
            link._on_event(node,"sd_signal_ack",data)
        self.assertEqual(received,[(3,1)])
        self.assertFalse(future.done())
        link._on_event(node,"sd_signal_ack",[1,2,4,3])
        self.assertEqual(received[-1],(4,3))
        await link.send_signal(3,1)
        self.assertEqual(sent,[{"sd_signal":[1,2,3,1]}])
        program,events=read_program((1,2))
        self.assertIn(("sd_signal",4),events)
        self.assertIn(("sd_signal_ack",4),events)
        self.assertIn("signal_ticks = 100",program)
        self.assertIn("signal_blink_ticks = 50",program)
        self.assertIn("if signal_side == 3 then",program)
        for native in ["circle","top","bottom.left","bottom.right","prox.v","buttons","rc","temperature","sound"]:
            self.assertIn(f"call leds.{native}(",program)


class SignalWebSocketTests(unittest.TestCase):
    def app(self):
        app=FastAPI()
        controller=PhysicalController("fake",100,lambda:manager.publish_status(),
                                      connect=lambda:self.fail("Must not open TDM"))
        controller.phase="idle"
        controller.targets=(0,0)
        manager=app.state.sessions=SessionManager(controller)
        app.include_router(router,prefix="/api")
        @app.post("/confirm-signal")
        async def confirm():
            seq,code=controller.signals.packet()
            controller.signals.acknowledge(seq,code)
            return {"ok":True}
        return app,controller

    def test_driver_request_then_robot_ack_are_published_and_leave_clears(self):
        app,c=self.app()
        with TestClient(app) as client:
            with client.websocket_connect("wss://testserver/api/ws/x/driver") as driver:
                self.assertEqual(driver.receive_json()["robot"]["turnSignal"],"off")
                self.assertEqual(driver.receive_json()["type"],"sensors")
                driver.send_json({"type":"turn-signal","side":"left"})
                requested=driver.receive_json()["robot"]
                self.assertEqual((requested["turnSignal"],requested["turnSignalRequested"]),("off","left"))
                client.post("/confirm-signal")
                self.assertEqual(driver.receive_json()["robot"]["turnSignal"],"left")
                driver.send_json({"type":"turn-signal","side":"both"})
                self.assertEqual(driver.receive_json()["robot"]["turnSignalRequested"],"both")
                client.post("/confirm-signal")
                self.assertEqual(driver.receive_json()["robot"]["turnSignal"],"both")
                self.assertIsNone(c.arm_id)
            self.assertEqual(c.signals.requested,"off")

    def test_camera_cannot_control_indicators(self):
        app,c=self.app()
        with TestClient(app) as client:
            with client.websocket_connect("/api/ws/x/camera") as camera:
                camera.receive_json()
                camera.send_json({"type":"turn-signal","side":"right"})
                self.assertEqual(camera.receive_json()["code"],"forbidden-message")
                with self.assertRaises(WebSocketDisconnect): camera.receive_json()
        self.assertEqual(c.signals.requested,"off")


if __name__=="__main__": unittest.main()
