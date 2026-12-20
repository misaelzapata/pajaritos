"""The phone journeys must use the same release as the rendered page."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "e2e"))
from phone_taps_check import load_release  # noqa: E402


class PhoneAppFiles(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for prefix in ("", "v8", "v9"):
            app = self.root / prefix
            (app / "js").mkdir(parents=True)
            (app / "js/main.js").write_text("")
            (app / "locales").mkdir()
            (app / "locales/es.js").write_text('export default {"release":"' + prefix + '"};')

    def page(self, entry):
        html = '<html data-version="v9"><script type="module" src="' + entry + '"></script></html>'
        (self.root / "index.html").write_text(html)
        return load_release(self.root)

    def test_direct_and_built_app(self):
        for prefix in ("", "v9/"):
            with self.subTest(prefix=prefix):
                release, messages = self.page(prefix + "js/main.js")
                self.assertEqual(release["entry"], prefix + "js/main.js")
                self.assertEqual(messages["release"], prefix.rstrip("/"))

    def test_wrong_or_missing_release_fails_before_launch(self):
        with self.assertRaises(ValueError):
            self.page("v8/js/main.js")
        (self.root / "v9/js/main.js").unlink()
        with self.assertRaises(FileNotFoundError):
            self.page("v9/js/main.js")


if __name__ == "__main__":
    unittest.main()
