import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.app.config import Settings


class SettingsTests(unittest.TestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path=Path(directory.name)/".env"
        self.path.write_text("SMARTDRIVE_TDM_NODE_ID=robot-from-file\nSMARTDRIVE_THYMIO_BASE_SPEED=500\n")
        patcher=patch("backend.app.config.ENV_PATH",self.path)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_file_supplies_node_and_speed_without_exported_variables(self):
        with patch.dict(os.environ,{},clear=True):
            settings=Settings.from_env()
        self.assertEqual((settings.node_id,settings.base_speed),("robot-from-file",500))

    def test_terminal_variables_override_file_including_node(self):
        with patch.dict(os.environ,{"SMARTDRIVE_TDM_NODE_ID":" robot-from-terminal ",
                                    "SMARTDRIVE_THYMIO_BASE_SPEED":"100"},clear=True):
            settings=Settings.from_env()
        self.assertEqual((settings.node_id,settings.base_speed),("robot-from-terminal",100))

    def test_invalid_speed_gives_config_error(self):
        for speed in ["39","501","bad",""]:
            with self.subTest(speed=speed), patch.dict(os.environ,{"SMARTDRIVE_THYMIO_BASE_SPEED":speed},clear=True):
                with self.assertRaisesRegex(ValueError,"SMARTDRIVE_THYMIO_BASE_SPEED"):
                    Settings.from_env()

    def test_missing_node_reports_configuration_error(self):
        self.path.write_text("SMARTDRIVE_TDM_NODE_ID=\n")
        with patch.dict(os.environ,{},clear=True):
            with self.assertRaisesRegex(ValueError,"SMARTDRIVE_TDM_NODE_ID"):
                Settings.from_env()


if __name__=="__main__": unittest.main()
