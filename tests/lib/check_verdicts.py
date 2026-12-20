"""The PASS and FAIL lines of a check and its closing RESULT line, in the shape tests/run_all.sh reads."""
_verdicts = []


def check(name, passed, evidence):
    """One verdict: PASS or FAIL, the check's name and what it saw."""
    _verdicts.append(bool(passed))
    print(f"{'PASS' if passed else 'FAIL'} {name}: {evidence}", flush=True)


def finish():
    """The RESULT line; the exit status: 0 when every verdict passed."""
    passed = sum(_verdicts)
    print(f"RESULT {passed}/{len(_verdicts)} PASS", flush=True)
    return 0 if passed == len(_verdicts) else 1
