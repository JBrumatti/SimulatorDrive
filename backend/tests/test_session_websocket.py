from contextlib import ExitStack
from unittest import TestCase
from unittest.mock import patch

from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient

from backend.app.main import app


class SessionWebSocketTests(TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.client = stack.enter_context(TestClient(app))

    def assert_status(self, socket, *, driver, camera, streaming=False, stop_reason=None):
        message = socket.receive_json()
        pair_id = message["pairId"]
        self.assertEqual(
            message,
            {
                "type": "status",
                "driverConnected": driver,
                "cameraConnected": camera,
                "cameraStreaming": streaming,
                "pairId": pair_id,
                "robot": {"mode": "simulated", "left": 0, "right": 0, "stopReason": stop_reason},
            },
        )
        if driver and camera:
            self.assertIsInstance(pair_id, str)
            self.assertTrue(pair_id)
        else:
            self.assertIsNone(pair_id)
        return pair_id

    def assert_rejected(self, socket, code):
        self.assertEqual(socket.receive_json(), {"type": "error", "code": code})
        with self.assertRaises(WebSocketDisconnect) as closed:
            socket.receive_json()
        self.assertEqual(closed.exception.code, 1008)

    def test_health(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "robotMode": "simulated"})

    def test_either_role_can_join_first(self):
        for first_role, second_role in (("driver", "camera"), ("camera", "driver")):
            with self.subTest(first=first_role):
                with self.client.websocket_connect(f"/api/ws/pista/{first_role}") as first:
                    self.assert_status(first, driver=first_role == "driver", camera=first_role == "camera")
                    with self.client.websocket_connect(f"/api/ws/pista/{second_role}") as second:
                        pair_id = self.assert_status(second, driver=True, camera=True)
                        self.assertEqual(self.assert_status(first, driver=True, camera=True), pair_id)

    def test_duplicate_roles_are_rejected(self):
        with self.client.websocket_connect("/api/ws/pista/driver") as driver:
            self.assert_status(driver, driver=True, camera=False)
            with self.client.websocket_connect("/api/ws/pista/camera") as camera:
                pair_id = self.assert_status(camera, driver=True, camera=True)
                self.assertEqual(self.assert_status(driver, driver=True, camera=True), pair_id)

                for role in ("driver", "camera"):
                    with self.subTest(role=role):
                        with self.client.websocket_connect(f"/api/ws/pista/{role}") as duplicate:
                            self.assert_rejected(duplicate, "role-in-use")

            self.assert_status(driver, driver=True, camera=False)

    def test_sessions_are_isolated(self):
        with self.client.websocket_connect("/api/ws/pista-a/driver") as driver_a:
            self.assert_status(driver_a, driver=True, camera=False)
            with self.client.websocket_connect("/api/ws/pista-b/camera") as camera_b:
                self.assert_status(camera_b, driver=False, camera=True)
                with self.client.websocket_connect("/api/ws/pista-b/driver") as driver_b:
                    pair_b = self.assert_status(driver_b, driver=True, camera=True)
                    self.assertEqual(self.assert_status(camera_b, driver=True, camera=True), pair_b)

            with self.client.websocket_connect("/api/ws/pista-a/camera") as camera_a:
                pair_a = self.assert_status(camera_a, driver=True, camera=True)
                self.assertEqual(self.assert_status(driver_a, driver=True, camera=True), pair_a)
                self.assertNotEqual(pair_a, pair_b)

    def test_leave_rejoin_and_remove_empty_session(self):
        with self.client.websocket_connect("/api/ws/pista/driver") as driver:
            self.assert_status(driver, driver=True, camera=False)
            with self.client.websocket_connect("/api/ws/pista/camera") as camera:
                old_pair_id = self.assert_status(camera, driver=True, camera=True)
                self.assertEqual(self.assert_status(driver, driver=True, camera=True), old_pair_id)

            self.assert_status(driver, driver=True, camera=False)
            with self.client.websocket_connect("/api/ws/pista/camera") as new_camera:
                new_pair_id = self.assert_status(new_camera, driver=True, camera=True)
                self.assertEqual(self.assert_status(driver, driver=True, camera=True), new_pair_id)
                self.assertNotEqual(old_pair_id, new_pair_id)

        self.assertNotIn("pista", app.state.sessions._sessions)
        with self.client.websocket_connect("/api/ws/pista/camera") as camera:
            self.assert_status(camera, driver=False, camera=True)

    def test_invalid_session_and_role(self):
        for session_id in ("Pista%201", "-pista", "a" * 33, "%C3%A9"):
            with self.subTest(session_id=session_id):
                with self.client.websocket_connect(f"/api/ws/{session_id}/driver") as invalid:
                    self.assert_rejected(invalid, "invalid-session-id")
        with self.client.websocket_connect("/api/ws/pista/viewer") as invalid:
            self.assert_rejected(invalid, "invalid-role")

    def test_client_data_is_rejected_and_releases_role(self):
        with self.client.websocket_connect("/api/ws/pista/driver") as driver:
            self.assert_status(driver, driver=True, camera=False)
            driver.send_json({"type": "stop"})
            self.assert_rejected(driver, "invalid-message")

        with self.client.websocket_connect("/api/ws/pista/driver") as driver:
            self.assert_status(driver, driver=True, camera=False)

    def test_motion_without_camera_reports_latest_sample_and_resets_after_leave(self):
        def sample(seq, alpha):
            return {
                "type": "motion-sample", "seq": seq,
                "rotationRate": {"alpha": alpha, "beta": None, "gamma": 0},
            }

        with patch("backend.app.api.websocket.monotonic", side_effect=[100, 100.5, 101, 102]):
            with self.assertLogs("uvicorn.error.motion", level="INFO") as logs:
                with self.client.websocket_connect("/api/ws/gyro/driver") as driver:
                    self.assert_status(driver, driver=True, camera=False)
                    driver.send_json(sample(0, 0))
                    self.assertEqual(driver.receive_json(), {"type": "motion-ack", "seq": 0, "received": 1})
                    driver.send_json(sample(1, 6.3))
                    driver.send_json(sample(2, -4.5))
                    self.assertEqual(driver.receive_json(), {"type": "motion-ack", "seq": 2, "received": 3})
                with self.client.websocket_connect("/api/ws/gyro/driver") as driver:
                    self.assert_status(driver, driver=True, camera=False)
                    driver.send_json(sample(0, 0))
                    self.assertEqual(driver.receive_json(), {"type": "motion-ack", "seq": 0, "received": 1})
            self.assertEqual(len(logs.output), 3)
            self.assertIn("sessao=gyro recebidas=3 alpha=-4.5", logs.output[1])

    def test_camera_cannot_send_motion(self):
        with self.client.websocket_connect("/api/ws/gyro/camera") as camera:
            self.assert_status(camera, driver=False, camera=True)
            camera.send_json({
                "type": "motion-sample", "seq": 0,
                "rotationRate": {"alpha": 1, "beta": 2, "gamma": 3},
            })
            self.assert_rejected(camera, "forbidden-message")

    def test_invalid_motion_frames(self):
        for frame in (
            "{",
            '{"type":"motion-sample","seq":true,"rotationRate":{"alpha":0,"beta":0,"gamma":0}}',
            '{"type":"motion-sample","seq":0,"rotationRate":{"alpha":1e400,"beta":0,"gamma":0}}',
            '{"type":"motion-sample","seq":0,"rotationRate":{"alpha":null,"beta":null,"gamma":null}}',
        ):
            with self.subTest(frame=frame), self.client.websocket_connect("/api/ws/gyro/driver") as driver:
                self.assert_status(driver, driver=True, camera=False)
                driver.send_text(frame)
                self.assert_rejected(driver, "invalid-message")

    def test_duplicate_sequence_is_invalid(self):
        with self.client.websocket_connect("/api/ws/gyro/driver") as driver:
            self.assert_status(driver, driver=True, camera=False)
            sample = {"type": "motion-sample", "seq": 0, "rotationRate": {"alpha": 0, "beta": 0, "gamma": 0}}
            driver.send_json(sample)
            self.assertEqual(driver.receive_json()["received"], 1)
            driver.send_json(sample)
            self.assert_rejected(driver, "invalid-message")

    def test_video_signaling_and_motion_share_the_session(self):
        with (
            self.client.websocket_connect("/api/ws/video/camera") as camera,
            self.client.websocket_connect("/api/ws/outro/driver") as other_driver,
        ):
            self.assert_status(camera, driver=False, camera=True)
            self.assert_status(other_driver, driver=True, camera=False)
            camera.send_json({"type": "camera-status", "streaming": True})
            self.assert_status(camera, driver=False, camera=True, streaming=True)

            with self.client.websocket_connect("/api/ws/video/driver") as driver:
                pair_id = self.assert_status(driver, driver=True, camera=True, streaming=True)
                self.assertEqual(self.assert_status(camera, driver=True, camera=True, streaming=True), pair_id)
                offer = {"type": "offer", "pairId": pair_id, "sdp": "v=0\r\n" + "a=test\r\n" * 200}
                camera.send_json(offer)
                self.assertEqual(driver.receive_json(), offer)
                answer = {"type": "answer", "pairId": pair_id, "sdp": "v=0\r\n"}
                driver.send_json(answer)
                self.assertEqual(camera.receive_json(), answer)
                ice = {
                    "type": "ice-candidate", "pairId": pair_id,
                    "candidate": {
                        "candidate": "candidate:test", "sdpMid": "0",
                        "sdpMLineIndex": 0, "usernameFragment": None,
                    },
                }
                driver.send_json(ice)
                self.assertEqual(camera.receive_json(), ice)
                camera.send_json(ice)
                self.assertEqual(driver.receive_json(), ice)

                driver.send_json({"type": "arm", "control": "tilt"})
                armed = driver.receive_json()
                arm_id = armed["armId"]
                self.assertTrue(armed["cameraStreaming"])
                self.assertEqual(armed["pairId"], pair_id)
                self.assert_status(camera, driver=True, camera=True, streaming=True)
                driver.send_json({
                    "type": "drive", "armId": arm_id, "seq": 0,
                    "throttle": 0.5, "steering": 0,
                })
                for socket in (driver, camera):
                    moving = socket.receive_json()
                    self.assertEqual(moving["robot"]["left"], 0.5)
                    self.assertTrue(moving["cameraStreaming"])
                driver.send_json({"type": "stop", "reason": "operator"})
                for socket in (driver, camera):
                    stopped = socket.receive_json()
                    self.assertNotIn("armId", stopped)
                    self.assertEqual(stopped["robot"], {
                        "mode": "simulated", "left": 0, "right": 0, "stopReason": "operator",
                    })
                    self.assertTrue(stopped["cameraStreaming"])

                sample = {
                    "type": "motion-sample", "seq": 0,
                    "rotationRate": {"alpha": 1, "beta": 2, "gamma": 3},
                }
                for socket in (driver, other_driver):
                    socket.send_json(sample)
                    self.assertEqual(socket.receive_json(), {"type": "motion-ack", "seq": 0, "received": 1})

                camera.send_json({"type": "camera-status", "streaming": False})
                next_pair = self.assert_status(driver, driver=True, camera=True, stop_reason="operator")
                self.assertNotEqual(next_pair, pair_id)
                self.assertEqual(self.assert_status(camera, driver=True, camera=True, stop_reason="operator"), next_pair)
                camera.send_json({**offer, "pairId": next_pair})  # Capture is off.
                camera.send_json({"type": "camera-status", "streaming": True})
                self.assertEqual(self.assert_status(
                    driver, driver=True, camera=True, streaming=True, stop_reason="operator"
                ), next_pair)
                self.assert_status(camera, driver=True, camera=True, streaming=True, stop_reason="operator")
                camera.send_json(offer)  # The previous negotiation is stale.
                next_offer = {**offer, "pairId": next_pair}
                camera.send_json(next_offer)
                self.assertEqual(driver.receive_json(), next_offer)

            self.assert_status(camera, driver=False, camera=True, streaming=True, stop_reason="operator")
            with self.client.websocket_connect("/api/ws/video/driver") as driver:
                rejoined_pair = self.assert_status(
                    driver, driver=True, camera=True, streaming=True, stop_reason="operator"
                )
                self.assertNotEqual(rejoined_pair, next_pair)
                self.assertEqual(self.assert_status(
                    camera, driver=True, camera=True, streaming=True, stop_reason="operator"
                ), rejoined_pair)

    def test_invalid_signaling_is_rejected(self):
        cases = (
            ("driver", {"type": "offer", "pairId": "id", "sdp": "v=0"}, "forbidden-message"),
            ("driver", {"type": "camera-status", "streaming": True}, "forbidden-message"),
            ("camera", {"type": "camera-status", "streaming": 1}, "invalid-message"),
            ("camera", {"type": "offer", "pairId": "id", "sdp": " "}, "invalid-message"),
            ("camera", {"type": "offer", "pairId": "id", "sdp": "a" * 65536}, "invalid-message"),
            ("camera", {"type": "ice-candidate", "pairId": "id", "candidate": {}}, "invalid-message"),
        )
        for role, message, error in cases:
            with self.subTest(role=role, kind=message["type"]), self.client.websocket_connect(
                f"/api/ws/video/{role}"
            ) as source:
                self.assert_status(source, driver=role == "driver", camera=role == "camera")
                source.send_json(message)
                self.assert_rejected(source, error)
