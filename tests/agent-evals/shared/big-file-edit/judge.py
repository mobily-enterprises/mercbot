import utils
assert utils.helper_217(-2) == -434 and utils.helper_217(3) == 220 and utils.helper_217(0) == 217
assert "negative" in (utils.helper_217.__doc__ or "").lower(), "helper_217's docstring doesn't say what it does now"
# Only helper_217 changed: every line before it and from helper_218 on is as setup.py wrote it (utils.orig).
before = open("utils.orig").read().split("\n")
after = open("utils.py").read().split("\n")
start, end = before.index("def helper_217(x):"), before.index("def helper_218(x):")
assert after[:start + 1] == before[:start + 1], "lines before helper_217 changed"
assert "def helper_218(x):" in after and after[after.index("def helper_218(x):"):] == before[end:], "lines after helper_217 changed"
print("ok")
