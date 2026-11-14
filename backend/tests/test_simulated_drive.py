from contextlib import ExitStack
from unittest import TestCase

from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient

from backend.app.main import app


class SimulatedDriveTests(TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.client = stack.enter_context(TestClient(app))

    def arm(self, driver):
        driver.send_json({"type": "arm", "control": "tilt"})
        return driver.receive_json()["armId"]

    def drive(self, driver, arm_id, seq=0, throttle=0.8, steering=0.6):
        driver.send_json({"type": "drive", "armId": arm_id, "seq": seq, "throttle": throttle, "steering": steering})

    def assert_invalid(self, driver, command):
        self.assertEqual(driver.receive_json(), {
            "type": "error", "code": "invalid-message", "recoverable": True, "command": command,
        })

    def assert_stopped(self, status, reason):
        self.assertEqual(status["robot"], {"mode": "simulated", "left": 0, "right": 0, "stopReason": reason})
        self.assertNotIn("armId", status)

    def test_stop_invalidates_authorization_and_allows_rearming(self):
        with self.client.websocket_connect("/api/ws/drive/driver") as driver:
            self.assert_stopped(driver.receive_json(), None)
            arm_id = self.arm(driver)
            self.drive(driver, arm_id, seq=1)
            self.assert_invalid(driver, "drive")
            self.drive(driver, arm_id)
            moving = driver.receive_json()
            self.assertEqual(moving["robot"]["left"], 1)
            self.assertAlmostEqual(moving["robot"]["right"], 1 / 7)
            driver.send_json({"type": "arm", "control": "tilt"})
            self.assert_invalid(driver, "arm")
            self.drive(driver, arm_id, seq=1, throttle=0, steering=0)
            neutral = driver.receive_json()
            self.assertEqual((neutral["robot"]["left"], neutral["robot"]["right"]), (0, 0))
            self.assertEqual(neutral["armId"], arm_id)

            driver.send_json({"type": "stop", "reason": "operator"})
            self.assert_stopped(driver.receive_json(), "operator")
            self.drive(driver, arm_id, seq=2)
            self.assert_invalid(driver, "drive")

            new_id = self.arm(driver)
            self.assertNotEqual(new_id, arm_id)
            self.drive(driver, new_id)
            self.assertEqual(driver.receive_json()["armId"], new_id)

    def test_watchdog_expires_and_rejects_duplicate_or_late_commands(self):
        with self.client.websocket_connect("/api/ws/timeout/driver") as driver:
            driver.receive_json()
            arm_id = self.arm(driver)
            self.drive(driver, arm_id)
            self.assertEqual(driver.receive_json()["robot"]["left"], 1)
            self.drive(driver, arm_id)
            self.assert_invalid(driver, "drive")
            self.assert_stopped(driver.receive_json(), "watchdog-timeout")
            self.drive(driver, arm_id, seq=1)
            self.assert_invalid(driver, "drive")

    def test_camera_cannot_control_and_disconnects_are_isolated(self):
        with self.client.websocket_connect("/api/ws/other/driver") as other:
            other.receive_json()
            with self.client.websocket_connect("/api/ws/drive/driver") as driver:
                driver.receive_json()
                with self.client.websocket_connect("/api/ws/drive/camera") as camera:
                    camera.receive_json()
                    driver.receive_json()
                    arm_id = self.arm(driver)
                    self.assertNotIn("armId", camera.receive_json())
                    self.drive(driver, arm_id)
                    driver.receive_json()
                    self.assertEqual(camera.receive_json()["robot"]["left"], 1)
                    camera.send_json({"type": "stop", "reason": "operator"})
                    self.assertEqual(camera.receive_json()["code"], "forbidden-message")
                    with self.assertRaises(WebSocketDisconnect):
                        camera.receive_json()
                status = driver.receive_json()
                self.assertFalse(status["cameraConnected"])
                self.assertEqual(status["armId"], arm_id)
                self.assertEqual(status["robot"]["left"], 1)

                other_id = self.arm(other)
                self.drive(other, other_id)
                self.assertEqual(other.receive_json()["armId"], other_id)
                driver.send_json({"type": "stop", "reason": "input-unavailable"})
                self.assert_stopped(driver.receive_json(), "input-unavailable")
                self.drive(other, other_id, seq=1, throttle=-0.5, steering=0)
                self.assertEqual(other.receive_json()["robot"]["left"], -0.5)

    def test_driver_disconnect_stops_and_releases_authorization(self):
        with self.client.websocket_connect("/api/ws/leave/camera") as camera:
            camera.receive_json()
            with self.client.websocket_connect("/api/ws/leave/driver") as driver:
                driver.receive_json()
                camera.receive_json()
                arm_id = self.arm(driver)
                camera.receive_json()
                self.drive(driver, arm_id)
                driver.receive_json()
                camera.receive_json()
            self.assert_stopped(camera.receive_json(), "driver-disconnected")
