"""The gate: compares a run's table of tests/run_all.sh with the rows the gate names, and says pass or fail.

usage: compare.py RESULTS [--gate FILE]
  RESULTS  a run's results.tsv: check, browser, result, seconds, detail (a leading row number is allowed). The
           run's rows.tsv beside it says which rows the run was asked for; without one, every row of each gate
           the table holds a row of. A row's log is read from logs/ beside it.
  --gate   the gate's rows (default: rows.tsv beside this file). The development repository adds its own rows
           from private_apps_rows.tsv when it holds that file.

The gate's file holds one row per line: gate, check, browser, rule and the rule's patterns, separated by tabs; a
line that starts with # is a comment. The gates are T (the table), D (base and candidate side by side) and U (the
update matrix). The rules:
  pass       the row passed
  line P...  the row's log holds a line that each pattern P finds (a regular expression), whatever the result: a row
             that gates through its line
  watched    the row flips on the base: it is shown, not judged

Prints a verdict for each gate the run holds a row of, the rows that differ from what their gate asks, the watched
rows as they came, and the rows outside the gate that did not pass. Exit status: 0 when every gate in the run
passes, 1 when one does not, 3 when the run holds no row of any gate, 2 for a file it cannot read.
"""
import argparse
import dataclasses
import pathlib
import re
import sys

GATES = {"T": "the table", "D": "base and candidate side by side", "U": "the update matrix"}
DEFAULT_GATE = pathlib.Path(__file__).with_name("rows.tsv")
PRIVATE_APPS_GATE = pathlib.Path(__file__).with_name("private_apps_rows.tsv")
RULES = ("pass", "line", "watched")
SHOWN = 30


@dataclasses.dataclass(frozen=True)
class GateRow:
    gate: str
    check: str
    browser: str
    rule: str
    patterns: tuple

    @property
    def name(self):
        return f"{self.check} [{self.browser}]"


@dataclasses.dataclass(frozen=True)
class Result:
    result: str
    detail: str


class UnreadableFile(Exception):
    """A file the comparison needs is not in the shape it reads."""


def gate_rows(path):
    rows = {}
    for number, line in enumerate(pathlib.Path(path).read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        fields = line.split("\t")
        if len(fields) < 4 or fields[0] not in GATES or fields[3] not in RULES or (fields[3] == "line") != (
                len(fields) > 4):
            raise UnreadableFile(f"{path}:{number}: not 'gate, check, browser, rule[, patterns]': {line!r}")
        row = GateRow(fields[0], fields[1], fields[2], fields[3], tuple(fields[4:]))
        if (row.check, row.browser) in rows:
            raise UnreadableFile(f"{path}:{number}: {row.name} is named twice")
        rows[(row.check, row.browser)] = row
    return rows


def results(path):
    """The run's rows by (check, browser). A table still being written starts each line with the row's number."""
    table = {}
    for line in pathlib.Path(path).read_text(encoding="utf-8").splitlines():
        fields = line.split("\t")
        if len(fields) == 6 and fields[0].isdigit():
            fields = fields[1:]
        if len(fields) != 5:
            raise UnreadableFile(f"{path}: not a row of a results table: {line!r}")
        check, browser, result, _seconds, detail = fields
        table[(check, browser)] = Result(result, detail)
    return table


def asked_rows(results_path):
    """The rows the run was asked for, or None when the run did not write them down."""
    path = pathlib.Path(results_path).with_name("rows.tsv")
    if not path.exists():
        return None
    return {tuple(line.split("\t")[1:3]) for line in path.read_text(encoding="utf-8").splitlines() if line}


def log_of(results_path, row):
    name = re.sub(r"[:/]", "_", row.check)
    return pathlib.Path(results_path).with_name("logs") / f"{name}.{row.browser}.log"


def difference(row, result, results_path):
    """What the row shows against what its rule asks; None when it holds."""
    if result is None:
        return "no result: the run was asked for it and did not finish it"
    if row.rule == "pass":
        return None if result.result == "PASS" else f"{result.result} · {result.detail}"
    if row.rule == "line":
        log = log_of(results_path, row)
        if not log.exists():
            return f"{result.result} · its log is not there to read ({log.name})"
        lines = log.read_text(encoding="utf-8", errors="replace").splitlines()
        missing = [pattern for pattern in row.patterns if not any(re.search(pattern, line) for line in lines)]
        return f"{result.result} · its log does not say: {' | '.join(missing)}" if missing else None
    return None


def compare(results_path, gate_path, *more_gate_paths):
    """The lines to print and the exit status, against the rows of every gate file given."""
    gate = gate_rows(gate_path)
    for path in more_gate_paths:
        more = gate_rows(path)
        named_twice = sorted(row.name for key, row in more.items() if key in gate)
        if named_twice:
            raise UnreadableFile(f"{path}: {', '.join(named_twice)} named in an earlier gate file too")
        gate.update(more)
    table = results(results_path)
    asked = asked_rows(results_path)
    if asked is None:
        # A table without its rows.tsv: a gate counts as asked for when the table holds one of its rows.
        present = {row.gate for key, row in gate.items() if key in table}
        asked = {key for key, row in gate.items() if row.gate in present}
    in_run = [row for key, row in gate.items() if key in asked]
    lines, verdicts = [], []
    for name, words in GATES.items():
        judged = [row for row in in_run if row.gate == name and row.rule != "watched"]
        if not judged:
            continue
        differing = [(row, difference(row, table.get((row.check, row.browser)), results_path)) for row in judged]
        differing = [(row, why) for row, why in differing if why is not None]
        total = sum(row.gate == name and row.rule != "watched" for row in gate.values())
        verdicts.append(not differing)
        left_out = f", {total - len(judged)} not in this run" if total > len(judged) else ""
        lines.append(f"gate {name} ({words}): {'PASS' if not differing else 'FAIL'} · "
                     f"{len(judged) - len(differing)} of {len(judged)} rows as the gate asks{left_out}")
        lines += [f"    {row.name}: {why}"[:200] for row, why in differing[:SHOWN]]
        if len(differing) > SHOWN:
            lines.append(f"    and {len(differing) - SHOWN} more")
    watched = [row for row in in_run if row.rule == "watched"]
    if watched:
        lines.append("watched, not judged: " + ", ".join(
            f"{row.name} {table[(row.check, row.browser)].result if (row.check, row.browser) in table else 'no result'}"
            for row in watched))
    outside = [f"{check} [{browser}] {result.result}" for (check, browser), result in table.items()
               if (check, browser) not in gate and result.result not in ("PASS", "SKIP")]
    if outside:
        lines.append(f"outside the gate and not passed ({len(outside)}): " + ", ".join(outside))
    if not verdicts:
        lines.append("GATE: no row of the gate is in this run")
        return lines, 3
    lines.append(f"GATE: {'PASS' if all(verdicts) else 'FAIL'}")
    return lines, 0 if all(verdicts) else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("results")
    parser.add_argument("--gate", default=str(DEFAULT_GATE))
    options = parser.parse_args()
    # The development repository adds its own rows to the default gate when the file is present.
    more = [PRIVATE_APPS_GATE] if options.gate == str(DEFAULT_GATE) and PRIVATE_APPS_GATE.exists() else []
    try:
        lines, status = compare(options.results, options.gate, *more)
    except (OSError, UnreadableFile) as error:
        print(f"GATE: cannot compare: {error}")
        return 2
    print("\n".join(lines))
    return status


if __name__ == "__main__":
    sys.exit(main())
