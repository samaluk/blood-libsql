import copy
import unittest
from pathlib import Path

from blood_review import UPSTREAM, changes, pins, validate


class BloodReview(unittest.TestCase):
    def setUp(self):
        self.old = pins(lambda path: Path(path).read_text())
        self.old["compiler"] = "v0.0.26"
        new = copy.deepcopy(self.old)
        new["compiler"] = "v0.0.28"
        new["http"]["commit"] = "a" * 40
        self.diff = dict(changes(self.old, new))
        comparison = "...".join(self.diff["http"])
        self.review = {
            "sources": [f"{UPSTREAM}/releases/tag/v0.0.{n}" for n in (27, 28)]
                       + [f"{UPSTREAM}/compare/{comparison}"],
            "features": "HTTP now needs an explicit TLS service",
            "workarounds": "Remove the implicit filesystem grants",
            "proof": "Loopback passed without native archives",
            "pins": {
                name: {"range": pair, "decision": "adopt", "reason": "Expose TLS through the caller"}
                for name, pair in self.diff.items()
            },
        }

    def test_unrelated(self):
        self.assertEqual(dict(changes(self.old, self.old)), {})

    def test_complete(self):
        self.assertEqual(set(self.diff), {"compiler", "http"})
        validate(self.diff, self.review, {})

    def test_stale(self):
        with self.assertRaises(ValueError):
            validate(self.diff, self.review, self.review)

    def test_partial_or_wrong_range(self):
        for entry in ({}, {"http": {"range": ["wrong", "revision"]}}):
            self.review["pins"].pop("http", None)
            self.review["pins"].update(entry)
            with self.assertRaises(ValueError):
                validate(self.diff, self.review, {})

    def test_skipped_release(self):
        self.review["sources"].pop(0)
        with self.assertRaises(ValueError):
            validate(self.diff, self.review, {})

    def test_missing_commit_evidence(self):
        self.review["sources"].pop()
        with self.assertRaises(ValueError):
            validate(self.diff, self.review, {})

    def test_placeholder(self):
        self.review["proof"] = "TODO run the tests"
        with self.assertRaises(ValueError):
            validate(self.diff, self.review, {})

    def test_defer(self):
        row = self.review["pins"]["http"]
        row["decision"] = "defer"
        with self.assertRaises(ValueError):
            validate(self.diff, self.review, {})
        row["issue"] = "#5"
        validate(self.diff, self.review, {})


if __name__ == "__main__":
    unittest.main()
