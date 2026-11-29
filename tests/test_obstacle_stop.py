"""Obstacle stops with simulated sensors/ACKs; never opens TDM."""
import unittest

from backend.app.robot.controller import PhysicalController
from backend.app.robot.proximity import ProximityTelemetry


class ObstacleStopTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.changes=[]
        self.controller=PhysicalController("fake",150,lambda:self.changes.append(self.controller.status()),
                                           connect=lambda:self.fail("Must not open TDM"))
        self.now=10.0
        self.controller.proximity=ProximityTelemetry(clock=lambda:self.now)
        self.controller.phase="idle"
        self.controller.targets=(0,0)
        self.session=object()
        self.controller.arm(self.session)
        self.arm=self.controller.arm_id
        self.controller.drive(self.session,self.arm,0,0,0)
        self.controller.phase="armed"

    def sample(self, raw=2501, index=0):
        values=[0]*7
        values[index]=raw
        self.controller._on_sensors(values)

    async def test_full_forward_stops_for_any_sensor_and_invalidates_pending_commands(self):
        for index in range(7):
            with self.subTest(index=index):
                c=self.controller
                c.phase="armed"
                c.owner=self.session
                c.arm_id=self.arm
                c.targets=(150,150)
                c._latest=(150,150)
                self.sample(index=index)
                self.assertEqual(c.phase,"stopping")
                self.assertEqual(c.stop_reason,"obstacle-detected")
                self.assertIsNone(c.arm_id)
                self.assertIsNone(c._latest)
                self.assertFalse(c.drive(self.session,self.arm,index+1,1,0))
        self.assertEqual(self.changes[-1]["stopReason"],"obstacle-detected")

    async def test_threshold_is_strictly_above_50_and_partial_speed_keeps_driving(self):
        c=self.controller
        c.targets=(150,150)
        for raw in [0,2499,2500]:
            self.sample(raw)
            self.assertEqual(c.phase,"armed")
        c.targets=(149,149)
        self.sample(5000)
        self.assertEqual(c.phase,"armed")
        self.assertTrue(c.drive(self.session,self.arm,1,0.5,0))
        self.assertEqual(c._latest,(75,75))
        self.assertEqual(c.phase,"armed")

    async def test_existing_obstacle_blocks_new_maximum_with_curves_and_reverse(self):
        for throttle,steering in [(1,0),(1,1),(1,-1),(-1,0),(-1,1),(-1,-1)]:
            with self.subTest(throttle=throttle,steering=steering):
                c=self.controller
                c.phase="armed"
                c.arm_id=self.arm
                c.owner=self.session
                c._latest_seq=0
                c._latest=None
                c.targets=(0,0)
                self.sample()
                self.assertEqual(c.phase,"armed")
                self.assertTrue(c.drive(self.session,self.arm,1,throttle,steering))
                self.assertEqual(c.phase,"stopping")
                self.assertIsNone(c._latest)

    async def test_invalid_and_expired_samples_do_not_trigger_or_refresh(self):
        c=self.controller
        self.sample()
        self.now+=1.001
        c._on_sensors([True]*7)
        self.assertTrue(c.drive(self.session,self.arm,1,1,0))
        self.assertEqual(c.phase,"armed")
        self.sample()
        self.assertEqual(c.phase,"stopping")

    async def test_configured_reference_and_speed_are_used(self):
        c=self.controller
        c.base_speed=40
        c.proximity=ProximityTelemetry(1000,clock=lambda:self.now)
        c.targets=(40,0)
        self.sample(500)
        self.assertEqual(c.phase,"armed")
        self.sample(501)
        self.assertEqual(c.phase,"stopping")

    async def test_stop_confirmed_after_sensor_arrives_during_drive_ack(self):
        c=self.controller
        c.drive(self.session,self.arm,1,1,0)
        calls=[]
        class Link:
            expired_epoch=None
            def poll(self): pass
            async def exchange(link,name,data,key,timeout):
                calls.append((name,list(data)))
                if name=="sd_drive":
                    # Confirmed targets are still zero; full targets are in flight.
                    self.assertEqual(c.targets,(0,0))
                    self.sample()
                    return (c._epoch,*data[-2:])
                self.assertEqual(name,"sd_stop")
                c._closing=True
                return (0,0,0)
        await c._serve(Link())
        self.assertEqual([name for name,_ in calls],["sd_drive","sd_stop"])
        self.assertEqual(c.phase,"idle")
        self.assertEqual(c.targets,(0,0))
        self.assertIsNone(c.arm_id)
        self.assertIsNone(c._inflight)
        self.assertEqual(c.stop_reason,"obstacle-detected")
        self.assertFalse(c.drive(self.session,self.arm,2,1,0))
        c._closing=False
        self.assertTrue(c.arm(self.session))
        self.assertIsNone(c.stop_reason)
        self.assertTrue(c.drive(self.session,c.arm_id,0,0,0))
        self.assertEqual(c._latest,(0,0))


if __name__=="__main__": unittest.main()
