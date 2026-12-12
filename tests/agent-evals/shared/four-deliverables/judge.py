import json, os, subprocess
for f in ("summarise.py", "test_summarise.py", "summary.json", "README.md"): assert os.path.exists(f), f
got = json.load(open("summary.json"))
# temps.csv is fixed, so the summary is exactly this, each mean rounded to 1 decimal as the prompt asks.
assert got == {"Perth": {"min": 29, "max": 35, "mean": 31.7}, "Hobart": {"min": 16, "max": 21, "mean": 18.3}}, got
assert subprocess.run(["python3", "-m", "unittest", "-q"], capture_output=True).returncode == 0, "tests fail"
assert len(open("README.md").read().strip()) > 40
print("ok")
