"""The optional Python viewer reports an ephemeral countdown even before the first safe image."""
from contextlib import ExitStack
import pathlib
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "tools"))
from multivista import phones  # noqa: E402


class PhoneCountdown(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        for name in ("CAMARAS", "start_deadlines", "VERSION_CAM"):
            stack.enter_context(patch.object(phones, name, {}))
        self.clock = stack.enter_context(patch.object(phones.time, "monotonic", return_value=500))
        stack.enter_context(patch.object(phones, "guardar_camaras"))

    def note(self, ms):
        phones.anotar_camara("test", {"v": ["v150"], "startingInMs": [str(ms)]})

    def rows(self, hidden=()):
        result = {name: row.copy() for name, row in phones.CAMARAS.items() if name not in hidden}
        with phones.CAMARAS_LOCK:
            phones.add_countdowns(result, set(hidden))
        return result

    def test_countdown(self):
        self.note(10000)
        self.assertEqual(self.rows()["test"]["startingInMs"], 10000)
        self.assertEqual(self.rows(["test"]), {})
        self.assertEqual(phones.CAMARAS, {})
        for value in ("", "-1", "00", "01", "1.1", "NaN", "+4", 60001):
            self.note(value)
        self.clock.return_value = 502.456
        self.assertEqual(self.rows()["test"]["startingInMs"], 7544)
        self.clock.return_value = 510
        self.assertEqual(self.rows(), {})
        self.assertEqual(phones.start_deadlines, {})

    def test_existing_picture(self):
        phones.anotar_camara("test", {}, {"m": 111, "t": "old", "f": "example.jpg"})
        self.note(60000)
        self.assertEqual(self.rows()["test"]["startingInMs"], 60000)
        self.assertEqual(self.rows()["test"]["m"], 111)
        self.assertNotIn("startingInMs", phones.CAMARAS["test"])
        self.note(0)
        self.assertNotIn("startingInMs", self.rows()["test"])


if __name__ == "__main__":
    unittest.main()
