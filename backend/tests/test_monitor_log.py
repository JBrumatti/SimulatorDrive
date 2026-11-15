from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from backend.app.monitor import LOG_READ_LIMIT, read_bench_log


class MonitorLogTests(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "thymio-bancada.log"

    def test_last_thirty_lines_and_new_entry_without_newline(self):
        self.path.write_bytes(b"".join(f"Linha {index}\r\n".encode() for index in range(1, 46)))
        self.assertEqual(read_bench_log(self.path)["lines"], [f"Linha {i}" for i in range(16, 46)])
        with self.path.open("ab") as log:
            log.write(b"Nova linha")
        updated = read_bench_log(self.path)
        self.assertEqual(len(updated["lines"]), 30)
        self.assertEqual(updated["lines"][0], "Linha 17")
        self.assertEqual(updated["lines"][-1], "Nova linha")

    def test_truncation_missing_and_rotation_are_visible_on_the_next_read(self):
        self.path.write_text("Antigo\n", encoding="utf-8")
        self.assertEqual(read_bench_log(self.path)["lines"], ["Antigo"])
        self.path.write_bytes(b"")
        self.assertEqual(read_bench_log(self.path)["lines"], [])
        self.path.rename(self.path.with_suffix(".log.1"))
        self.assertEqual(read_bench_log(self.path)["state"], "missing")
        self.path.write_text("Novo ficheiro\n", encoding="utf-8")
        self.assertEqual(read_bench_log(self.path)["lines"], ["Novo ficheiro"])

    def test_unreadable_path_and_large_lines(self):
        self.path.mkdir()
        self.assertEqual(read_bench_log(self.path)["state"], "unreadable")
        self.path.rmdir()
        self.path.write_bytes(b"x" * (LOG_READ_LIMIT + 20) + b"\nEntrada final: \xff\n")
        report = read_bench_log(self.path)
        self.assertTrue(report["limited"])
        self.assertEqual(report["lines"][-1], "Entrada final: \ufffd")
