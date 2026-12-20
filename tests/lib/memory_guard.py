"""The test computer's memory rule: a browser starts only when enough memory is available, and a run stops
itself when memory runs low.

Rules: the test computer also runs the home server, and its own guard stops that server when memory runs out.
       A check calls `wait_for_memory()` before every browser it starts and `stop_if_memory_is_low()` inside
       every loop that waits for a page. tests/run_all.sh applies the same rule to every row through the command
       line below, so a run needs no guard of its own around it.

usage: memory_guard.py wait [SECONDS]   status 0 once enough memory is available to start, 1 after SECONDS (1800)
       memory_guard.py low              status 0 when a run must stop now, 1 when it may go on
       memory_guard.py available        the memory available, in MB
"""
import os
import sys
import time

START_AVAILABLE_BYTES = 8 * 2 ** 30
STOP_AVAILABLE_BYTES = 4 * 2 ** 30
POLL_SECONDS = 10

# Hosted CI has one browser per isolated runner and no home server to protect. The PC's limits stay the default.
profile = os.environ.get("PAJARITOS_CI_MEMORY_PROFILE", "")
if profile:
    if profile != "isolated" or os.environ.get("CI") != "true" or os.environ.get("GITHUB_ACTIONS") != "true":
        raise ValueError("PAJARITOS_CI_MEMORY_PROFILE=isolated requires CI=true and GITHUB_ACTIONS=true")
    START_AVAILABLE_BYTES = 2 * 2 ** 30
    STOP_AVAILABLE_BYTES = 1 * 2 ** 30


class LowMemory(RuntimeError):
    """The computer has too little memory left for this run to go on."""


def available_bytes():
    """What `free` calls "available". Unknown (not Linux) counts as plenty."""
    try:
        with open("/proc/meminfo", encoding="ascii") as meminfo:
            for line in meminfo:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) * 1024
    except OSError:
        pass
    return float("inf")


def wait_for_memory(timeout_seconds=1800):
    deadline = time.monotonic() + timeout_seconds
    while available_bytes() < START_AVAILABLE_BYTES:
        if time.monotonic() > deadline:
            raise LowMemory(f"under {START_AVAILABLE_BYTES // 2 ** 30} GB available for {timeout_seconds} s")
        time.sleep(POLL_SECONDS)


def stop_if_memory_is_low():
    available = available_bytes()
    if available < STOP_AVAILABLE_BYTES:
        raise LowMemory(f"{available / 2 ** 30:.1f} GB available, under {STOP_AVAILABLE_BYTES // 2 ** 30} GB")


def main(arguments):
    command = arguments[0] if arguments else ""
    if command == "wait":
        try:
            wait_for_memory(int(arguments[1]) if len(arguments) > 1 else 1800)
        except LowMemory as low:
            print(low)
            return 1
        return 0
    if command == "low":
        try:
            stop_if_memory_is_low()
        except LowMemory as low:
            print(low)
            return 0
        return 1
    if command == "available":
        available = available_bytes()
        print("unknown" if available == float("inf") else available // 2 ** 20)
        return 0
    print(__doc__.split("\n\n")[-1], file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
