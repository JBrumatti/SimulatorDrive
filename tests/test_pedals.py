"""Control-protocol checks, without starting a TDM client or robot worker."""
import unittest
from asyncio import Queue
from unittest.mock import Mock

from backend.app.api.protocol import parse_drive
from backend.app.api.websocket import handle_control
from backend.app.robot.controller import PhysicalController, bench_targets


class PedalProtocolTests(unittest.TestCase):
    def test_pedal_arm_requires_https_and_reaches_the_session(self):
        session = Mock()
        session.arm.return_value = True
        participant = Queue()
        command = {"type": "arm", "control": "pedals"}
        self.assertIsNone(handle_control(command, session, participant, secure=False, session_id="test"))
        self.assertEqual(participant.get_nowait()["code"], "https-required")
        session.arm.assert_not_called()
        self.assertIsNone(handle_control(command, session, participant, secure=True, session_id="test"))
        session.arm.assert_called_once_with()

    def test_legacy_arm_remains_compatible_and_unknown_control_is_rejected(self):
        session = Mock()
        session.arm.return_value = True
        participant = Queue()
        self.assertIsNone(handle_control({"type": "arm", "control": "tilt"}, session, participant,
                                         secure=True, session_id="test"))
        self.assertEqual(handle_control({"type": "arm", "control": "unknown"}, session, participant,
                                        secure=True, session_id="test"), "invalid-message")
        session.arm.assert_called_once_with()

    def test_signed_ramp_uses_existing_drive_validation(self):
        for throttle in [0, 0.2, 1, -0.2, -1]:
            with self.subTest(throttle=throttle):
                command = {"type": "drive", "armId": "a", "seq": 10,
                           "throttle": throttle, "steering": 0.5}
                self.assertEqual(parse_drive(command), ("a", 10, throttle, 0.5))
                session = Mock()
                session.drive.return_value = True
                self.assertIsNone(handle_control(command, session, Queue(), secure=True, session_id="test"))
                session.drive.assert_called_once_with("a", 10, throttle, 0.5)
        for invalid in [1.1, -1.1, float("nan"), True]:
            self.assertIsNone(parse_drive({"armId": "a", "seq": 1, "throttle": invalid, "steering": 0}))

    def test_operator_and_focus_loss_use_immediate_stop_path(self):
        for message in [{"type": "stop", "reason": "operator"},
                        {"type": "stop", "reason": "input-unavailable", "inputCause": "focus-lost"}]:
            session = Mock()
            session.stop.return_value = True
            self.assertIsNone(handle_control(message, session, Queue(), secure=True, session_id="test"))
            session.stop.assert_called_once_with(message["reason"])
            session.drive.assert_not_called()


class PedalControllerTests(unittest.IsolatedAsyncioTestCase):
    async def test_arm_needs_initial_zero_and_preserves_sequence_and_stop(self):
        controller = PhysicalController("fake", 100, lambda: None,
                                        connect=lambda: self.fail("A test must not connect to TDM"))
        controller.phase = "idle"
        session = object()
        self.assertTrue(controller.arm(session))
        arm_id = controller.arm_id
        self.assertFalse(controller.drive(session, arm_id, 0, 0.3, 0))
        self.assertTrue(controller.drive(session, arm_id, 0, 0, 0))
        controller.phase = "armed"  # Simulate the robot's neutral confirmation.
        self.assertTrue(controller.drive(session, arm_id, 1, 0.3, 0))
        self.assertEqual(controller._latest, (30, 30))
        self.assertFalse(controller.drive(session, arm_id, 1, 0.4, 0))
        self.assertTrue(controller.drive(session, arm_id, 2, 0, 0))
        self.assertEqual(controller._latest, (0, 0))
        self.assertTrue(controller.drive(session, arm_id, 3, -0.2, 0))
        self.assertEqual(controller._latest, (-20, -20))
        self.assertTrue(controller.stop(session, "operator"))
        self.assertEqual(controller.phase, "stopping")
        self.assertIsNone(controller._latest)
        self.assertIsNone(controller.arm_id)
        self.assertFalse(controller.drive(session, arm_id, 4, 1, 0))


class SteeringTargetsTests(unittest.TestCase):
    def test_outer_wheel_stays_at_pedal_target_and_inner_reaches_zero(self):
        self.assertEqual(bench_targets(150, 1, 0), (150,150))
        self.assertEqual(bench_targets(150, 1, 0.5), (150,75))
        self.assertEqual(bench_targets(150, 1, 1), (150,0))
        self.assertEqual(bench_targets(150, 1, -0.5), (75,150))
        self.assertEqual(bench_targets(150, 1, -1), (0,150))

    def test_curve_tightens_monotonically_with_no_wheel_reversal(self):
        for throttle in [0, 0.1, 0.5, 1, -0.1, -0.5, -1]:
            for base in [40,150,200,500]:
                right = [bench_targets(base, throttle, steering)[1] for steering in [0,0.2,0.4,0.6,0.8,1]]
                self.assertEqual([abs(v) for v in right], sorted([abs(v) for v in right], reverse=True))
                for turn in [-1,-0.5,0,0.5,1]:
                    left, right_target = bench_targets(base, throttle, turn)
                    self.assertGreaterEqual(left*right_target, 0)
                    self.assertLessEqual(max(abs(left),abs(right_target)), base)

    def test_reverse_curves_and_input_clamp(self):
        self.assertEqual(bench_targets(100,-0.5,1), (-50,0))
        self.assertEqual(bench_targets(100,-0.5,-1), (0,-50))
        self.assertEqual(bench_targets(100,0,1), (0,0))
        self.assertEqual(bench_targets(100,1,2), (100,0))


if __name__ == "__main__":
    unittest.main()
