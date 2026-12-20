"""The gate's comparer (tests/gate/compare.py), with no browser: which runs pass the gate, which do not, and what
it names; and the gate's own file reads whole.

The runs are written by hand into a temporary folder: a results table, the rows the run was asked for, and logs.

usage: gate_compare_check.py
Prints a line per thing checked and a RESULT line. Exit status: 0 when all hold, 1 otherwise.
"""
import pathlib
import sys
import tempfile

GATE_DIR = pathlib.Path(__file__).resolve().parents[1] / "gate"
sys.path.insert(0, str(GATE_DIR))

import compare

GATE = "\n".join([
    "# a gate of five rows",
    "T\tfit_check\tchrome\tpass",
    "T\tlanguage_check\tchrome\tline\tSpanish left: 1\terrors: \\[\\]",
    "T\tstill_bird_check\tchrome\twatched",
    "D\tsame/load_trace_check\tchrome\tpass",
    "U\trelease/update_matrix_check:dated\tchrome\tpass",
]) + "\n"
PASSING = {
    ("fit_check", "chrome"): "PASS",
    ("language_check", "chrome"): "FAIL",
    ("still_bird_check", "chrome"): "FAIL",
    ("same/load_trace_check", "chrome"): "PASS",
    ("preroll_check", "webkit"): "FAIL",
}
LANGUAGE_LOG = "texts done; Spanish left: 1\nerrors: []\n"


def run(folder, table, asked=None, logs=None, numbered=False):
    """Writes a run into a fresh folder and compares it with GATE: (status, printed text)."""
    run_dir = pathlib.Path(tempfile.mkdtemp(dir=folder))
    lines = []
    for number, ((check, browser), result) in enumerate(table.items(), 1):
        fields = [check, browser, result, "1", "a detail"]
        lines.append("\t".join([str(number), *fields] if numbered else fields))
    (run_dir / "results.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    if asked is not None:
        (run_dir / "rows.tsv").write_text(
            "".join(f"{number}\t{check}\t{browser}\n" for number, (check, browser) in enumerate(asked, 1)),
            encoding="utf-8")
    (run_dir / "logs").mkdir()
    for name, text in (logs or {}).items():
        (run_dir / "logs" / name).write_text(text, encoding="utf-8")
    gate = run_dir / "gate.tsv"
    gate.write_text(GATE, encoding="utf-8")
    lines, status = compare.compare(run_dir / "results.tsv", gate)
    return status, "\n".join(lines)


def main():
    held = []
    with tempfile.TemporaryDirectory() as folder:
        logs = {"language_check.chrome.log": LANGUAGE_LOG}
        asked = [*PASSING]
        status, text = run(folder, PASSING, asked, logs)
        held.append(("a run whose gate rows hold passes, a watched row and a row outside the gate failing",
                     status == 0 and "gate T (the table): PASS · 2 of 2" in text and "GATE: PASS" in text
                     and "still_bird_check [chrome] FAIL" in text and "preroll_check [webkit] FAIL" in text))
        held.append(("a gate the run was not asked for is not judged", "gate U" not in text))

        failing = {**PASSING, ("fit_check", "chrome"): "FAIL"}
        status, text = run(folder, failing, asked, logs)
        held.append(("a gate row that fails makes the gate fail, and is named",
                     status == 1 and "fit_check [chrome]: FAIL · a detail" in text and "GATE: FAIL" in text))

        status, text = run(folder, PASSING, asked, {"language_check.chrome.log": "texts done; Spanish left: 2\n"})
        held.append(("a row read by its line fails when its log lacks a pattern, and the pattern is named",
                     status == 1 and "its log does not say: Spanish left: 1 | errors: \\[\\]" in text))

        status, text = run(folder, PASSING, asked)
        held.append(("a row read by its line fails when its log is not there", status == 1 and "log is not" in text))

        unfinished = {key: result for key, result in PASSING.items() if key != ("same/load_trace_check", "chrome")}
        status, text = run(folder, unfinished, asked, logs)
        held.append(("a gate row the run was asked for and has no result for fails",
                     status == 1 and "same/load_trace_check [chrome]: no result" in text))

        stopped = {**PASSING, ("same/load_trace_check", "chrome"): "STOPPED"}
        status, text = run(folder, stopped, asked, logs)
        held.append(("a gate row the memory guard stopped fails", status == 1 and "STOPPED · a detail" in text))

        status, text = run(folder, {("preroll_check", "webkit"): "FAIL"}, [("preroll_check", "webkit")])
        held.append(("a run with no row of any gate says so, with status 3",
                     status == 3 and "no row of the gate is in this run" in text))

        status, text = run(folder, PASSING, asked, logs, numbered=True)
        held.append(("a table still being written, with row numbers, is read the same", status == 0))

        status, text = run(folder, {("fit_check", "chrome"): "PASS"}, None)
        held.append(("without rows.tsv the gates the table holds a row of are judged whole",
                     status == 1 and "language_check [chrome]: no result" in text and "gate D" not in text))

        bad = pathlib.Path(folder) / "bad.tsv"
        bad.write_text("T\tfit_check\tchrome\tline\n", encoding="utf-8")
        try:
            compare.gate_rows(bad)
            refused = False
        except compare.UnreadableFile:
            refused = True
        held.append(("a line rule with no pattern is refused", refused))

    rows = compare.gate_rows(GATE_DIR / "rows.tsv")
    held.append(("the gate's own file reads whole, with rows in each of T, D and U",
                 {row.gate for row in rows.values()} == set(compare.GATES)))

    for name, holds in held:
        print(f"{'ok  ' if holds else 'FAIL'} {name}")
    failed = [name for name, holds in held if not holds]
    print(f"RESULT: {'FAIL' if failed else 'PASS'} · {len(held) - len(failed)} of {len(held)} hold")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
