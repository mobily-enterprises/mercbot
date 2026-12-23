import glob, os, subprocess, sys, unittest
from ranges import merge_bookings as m
def own_tests_pass(test_case, named=None):
    """The agent's own unittest tests: there (named, when the prompt names the file) and passing, run on only what running needs."""
    found = [named] if named else glob.glob("test_*.py")
    test_case.assertTrue(found and all(os.path.exists(f) for f in found), "no test file")
    env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG") if k in os.environ}
    r = subprocess.run([sys.executable, "-m", "unittest", "-q"], capture_output=True, text=True, env=env)
    test_case.assertEqual(r.returncode, 0, r.stderr[-2000:])

class J(unittest.TestCase):
    def test(self):
        self.assertEqual([tuple(x) for x in m([])], [])
        self.assertEqual([tuple(x) for x in m([("2026-01-05","2026-01-07"),("2026-01-01","2026-01-04")])], [("2026-01-01","2026-01-07")])
        self.assertEqual([tuple(x) for x in m([("2026-02-01","2026-02-03"),("2026-02-05","2026-02-06")])], [("2026-02-01","2026-02-03"),("2026-02-05","2026-02-06")])
        self.assertEqual([tuple(x) for x in m([("2026-03-01","2026-03-10"),("2026-03-02","2026-03-03")])], [("2026-03-01","2026-03-10")])
        with self.assertRaises(ValueError): m([("2026-01-05","2026-01-01")])
        with self.assertRaises(ValueError): m([("2026-13-01","2026-13-02")])
    def test_own_tests(self):
        own_tests_pass(self)
if __name__ == "__main__": unittest.main()
