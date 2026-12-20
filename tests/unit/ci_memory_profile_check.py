"""The isolated hosted-runner profile is explicit; ordinary runs retain the home PC's memory limits."""
import json
import os
from pathlib import Path
import subprocess
import sys

GUARD = Path(__file__).resolve().parents[1] / "lib" / "memory_guard.py"
CODE = ("import json, runpy; scope = runpy.run_path(" + repr(str(GUARD)) + "); "
        "print(json.dumps([scope['START_AVAILABLE_BYTES'], scope['STOP_AVAILABLE_BYTES']]))")


def checked(values):
    environment = {key: value for key, value in os.environ.items()
                   if key not in ("PAJARITOS_CI_MEMORY_PROFILE", "CI", "GITHUB_ACTIONS")}
    return subprocess.run([sys.executable, "-I", "-c", CODE], env=environment | values,
                          capture_output=True, text=True, timeout=5)


for environment in ({}, {"CI": "true", "GITHUB_ACTIONS": "true"}):
    result = checked(environment)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout) == [8 * 2 ** 30, 4 * 2 ** 30]
result = checked({"CI": "true", "GITHUB_ACTIONS": "true", "PAJARITOS_CI_MEMORY_PROFILE": "isolated"})
assert result.returncode == 0, result.stderr
assert json.loads(result.stdout) == [2 * 2 ** 30, 1 * 2 ** 30]
for environment in ({}, {"CI": "true"}, {"GITHUB_ACTIONS": "true"},
                    {"CI": "true", "GITHUB_ACTIONS": "true", "PAJARITOS_CI_MEMORY_PROFILE": "unknown"}):
    result = checked({"PAJARITOS_CI_MEMORY_PROFILE": "isolated"} | environment)
    assert result.returncode != 0 and "requires CI=true" in result.stderr, result.stdout
print("PASS isolated memory profile is explicit; PC defaults remain 8/4 GiB")
