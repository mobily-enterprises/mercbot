import glob, os, subprocess, sys, unittest
import textstats
def own_tests_pass(test_case, named=None):
    """The agent's own unittest tests: there (named, when the prompt names the file) and passing, run on only what running needs."""
    found = [named] if named else glob.glob("test_*.py")
    test_case.assertTrue(found and all(os.path.exists(f) for f in found), "no test file")
    env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG") if k in os.environ}
    r = subprocess.run([sys.executable, "-m", "unittest", "-q"], capture_output=True, text=True, env=env)
    test_case.assertEqual(r.returncode, 0, r.stderr[-2000:])

class Judge(unittest.TestCase):
    def test_count(self):
        self.assertEqual(textstats.word_count("Hello, hello! It's a test-case."), 6)
        self.assertEqual(textstats.word_count(""), 0)
    def test_top(self):
        self.assertEqual(textstats.top_words("b a b c a b", 2), [("b", 3), ("a", 2)])
        self.assertEqual(textstats.top_words("Zed apple zed Apple", 2), [("apple", 2), ("zed", 2)])
    def test_own_tests(self):
        own_tests_pass(self, "test_textstats.py")
if __name__ == "__main__": unittest.main()
