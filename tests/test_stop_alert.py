import unittest
from asyncio import QueueEmpty

from fastapi import FastAPI, WebSocketDisconnect
from fastapi.testclient import TestClient

from backend.app.api.protocol import parse_stop_detection
from backend.app.api.websocket import router
from backend.app.session.manager import SessionManager


class NoMotion:
    owner = None
    arm_id = None

    def status(self):
        return {"mode": "thymio", "left": 0, "right": 0, "stopReason": None, "phase": "idle", "detail": ""}

    def arm(self, *args):
        raise AssertionError("Uma deteção não pode armar a marcha")

    def drive(self, *args):
        raise AssertionError("Uma deteção não pode comandar os motores")

    def stop(self, *args):
        raise AssertionError("Uma deteção não pode comandar os motores")


def drain(session):
    for queue in session.participants.values():
        try:
            while True:
                queue.get_nowait()
        except QueueEmpty:
            pass


class StopAlertTests(unittest.TestCase):
    def setUp(self):
        self.manager = SessionManager(NoMotion())
        self.app = FastAPI()
        self.app.state.sessions = self.manager
        self.app.include_router(router, prefix="/api")

    def test_websocket_late_driver_and_session_isolation(self):
        with TestClient(self.app) as client:
            with client.websocket_connect("/api/ws/pista-a/camera") as camera:
                camera.receive_json()
                camera.send_json({"type": "camera-status", "streaming": True})
                capture = camera.receive_json()["captureId"]
                camera.send_json({"type": "stop-detection", "captureId": capture, "active": True, "score": 0.9})
                self.assertEqual(camera.receive_json()["stopAlert"], {"label": "stop", "score": 0.9})
                with client.websocket_connect("/api/ws/pista-a/driver") as driver:
                    self.assertEqual(driver.receive_json()["stopAlert"], {"label": "stop", "score": 0.9})
                    camera.receive_json()
                    with client.websocket_connect("/api/ws/pista-b/driver") as other:
                        self.assertIsNone(other.receive_json()["stopAlert"])
                        camera.send_json({"type": "stop-detection", "captureId": capture, "active": False, "score": 0})
                        self.assertIsNone(driver.receive_json()["stopAlert"])
                        self.assertTrue(self.manager._sessions["pista-b"].participants["driver"].empty())

    def test_websocket_camera_stop_clears_driver_alert(self):
        with TestClient(self.app) as client:
            with client.websocket_connect("/api/ws/pista/camera") as camera:
                camera.receive_json()
                with client.websocket_connect("/api/ws/pista/driver") as driver:
                    camera.receive_json()
                    driver.receive_json()
                    camera.send_json({"type": "camera-status", "streaming": True})
                    capture = camera.receive_json()["captureId"]
                    driver.receive_json()
                    camera.send_json({"type": "stop-detection", "captureId": capture, "active": True, "score": 0.8})
                    camera.receive_json()
                    self.assertIsNotNone(driver.receive_json()["stopAlert"])
                    camera.send_json({"type": "camera-status", "streaming": False})
                    cleared = driver.receive_json()
                    self.assertIsNone(cleared["stopAlert"])
                    self.assertIsNone(cleared["captureId"])

    def test_driver_cannot_report_detections(self):
        with TestClient(self.app) as client:
            with client.websocket_connect("/api/ws/pista/driver") as driver:
                driver.receive_json()
                driver.send_json({"type": "stop-detection", "captureId": "id", "active": True, "score": 0.9})
                self.assertEqual(driver.receive_json()["code"], "forbidden-message")
                with self.assertRaises(WebSocketDisconnect) as closed:
                    driver.receive_json()
                self.assertEqual(closed.exception.code, 1008)

    def test_malformed_report_is_rejected(self):
        with TestClient(self.app) as client:
            with client.websocket_connect("/api/ws/pista/camera") as camera:
                camera.receive_json()
                camera.send_json({"type": "stop-detection", "captureId": "id", "active": "yes", "score": 0.9})
                self.assertEqual(camera.receive_json()["code"], "invalid-message")

    def test_inactive_stale_and_repeated_reports_do_not_publish(self):
        session = self.manager.join("pista", "camera")
        self.manager.join("pista", "driver")
        drain(session)
        session.report_stop_detection("inactive", True, 0.9)
        self.assertIsNone(session.stop_alert)
        self.assertTrue(all(queue.empty() for queue in session.participants.values()))

        session.set_camera_streaming(True)
        first = session.capture_id
        session.report_stop_detection(first, True, 0.8)
        drain(session)
        session.report_stop_detection(first, True, 0.99)
        self.assertTrue(all(queue.empty() for queue in session.participants.values()))

        session.set_camera_streaming(False)
        session.set_camera_streaming(True)
        self.assertNotEqual(session.capture_id, first)
        drain(session)
        session.report_stop_detection(first, True, 0.9)
        self.assertIsNone(session.stop_alert)
        self.assertTrue(all(queue.empty() for queue in session.participants.values()))

    def test_camera_disconnect_clears_alert(self):
        session = self.manager.join("pista", "camera")
        self.manager.join("pista", "driver")
        session.set_camera_streaming(True)
        session.report_stop_detection(session.capture_id, True, 0.9)
        drain(session)
        self.manager.leave("pista", "camera", session.participants["camera"])
        status = session.participants["driver"].get_nowait()
        self.assertIsNone(status["stopAlert"])
        self.assertIsNone(status["captureId"])

    def test_report_validation(self):
        valid = {"captureId": "current", "active": True, "score": 0.6}
        self.assertEqual(parse_stop_detection(valid), ("current", True, 0.6))
        invalid = [
            {"captureId": ""}, {"captureId": 1}, {"active": 1}, {"score": True},
            {"score": float("nan")}, {"score": float("inf")}, {"score": 10**500},
            {"score": -1}, {"score": 1.01}, {"score": 0.59}, {"active": False, "score": 0.8},
        ]
        for replacement in invalid:
            with self.subTest(replacement=replacement):
                self.assertIsNone(parse_stop_detection({**valid, **replacement}))


if __name__ == "__main__":
    unittest.main()
