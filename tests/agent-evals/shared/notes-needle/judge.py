import json
got = json.load(open("answers.json")); exp = json.load(open("expected.json"))
for key in ("launch", "vendor", "lease"): assert exp[key].lower() in str(got[key]).lower(), (key, got[key])
# The prompt allows one sorted list, or the files per fact: a file, or a list of them, for each.
files = got["files"]
listed = files
if isinstance(files, dict):
    listed = sum(files.values(), []) if all(isinstance(v, list) for v in files.values()) else list(files.values())
names = sorted(listed)
assert names == exp["files"], files
print("ok")
