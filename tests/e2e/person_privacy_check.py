"""People (and pets) are never in a kept video: tests/lib/person_visit_run.py over a matrix of cases, each judged by
its SUMMARY line. Every case prints PASS or FAIL, and the run ends with a RESULT line.

The app copy is served as plain files (the run stubs its /_* requests). The person frame is private: keep it out of
the repository, in memory, and delete it afterwards.
Cases: before (Liviano), before_quick (a person passing in 0.6 s, 0.6 s before the bird), during, during_quick
(0.7 s), during_slow450 (a slow Android), during_on_page (the iPhone path, 150 ms looks), end_exact_off/on (the
person walks in right as the visit ends, Ajustes › «Revisar privacidad al terminar cada visita» off = default / on),
end_random_off/on (2.5-4 s after the bird left), end_exact_on_slow, dog_before / dog_during / dog_end_on (a dog,
«No grabar mascotas» on: none may be kept), dog_allowed (the option off: the dog's visit is kept, the option really
turns the guard off). Only with --only: smaller50/30/20, still_dog and the _gpu cases.

usage: person_privacy_check.py --url URL --photo YARD_JPG --person FRAME [--person-box x,y,w,h] [--times 3] [--only CASE ...]
                               [--parallel 2] [--out DIR]
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from check_verdicts import check, finish  # noqa: E402

LIB = Path(__file__).resolve().parents[1] / "lib"


CASES = {
    # name: (person_visit_run args, what is expected[, the person's scale])
    "before": (["--mode", "before", "--finder", "lightweight"], "person"),
    "before_quick": (["--mode", "before", "--finder", "basic", "--person-ms", "600", "--gap-ms", "600"], "person"),
    "during": (["--mode", "during", "--finder", "basic"], "person"),
    "during_quick": (["--mode", "during", "--finder", "basic", "--person-ms", "700"], "person"),
    "during_slow450": (["--mode", "during", "--finder", "basic", "--slow-ms", "450"], "person"),
    "during_on_page": (["--mode", "during", "--finder", "basic", "--on-page", "--slow-ms", "150"], "person"),
    "end_exact_off": (["--mode", "end", "--right-at-end", "--finder", "basic"], "person"),
    "end_exact_on": (["--mode", "end", "--right-at-end", "--finder", "basic", "--check-at-end"], "person"),
    "end_random_off": (["--mode", "end", "--after-ms", "2500", "--after-random-ms", "1500", "--finder", "basic"], "person"),
    "end_random_on": (["--mode", "end", "--after-ms", "2500", "--after-random-ms", "1500", "--finder", "basic", "--check-at-end"], "person"),
    "end_exact_on_slow": (["--mode", "end", "--right-at-end", "--finder", "basic", "--check-at-end", "--slow-ms", "450"], "person"),
    "dog_before": (["--mode", "before", "--finder", "basic", "--kind", "dog"], "person"),
    "dog_during": (["--mode", "during", "--finder", "basic", "--kind", "dog"], "person"),
    "dog_end_on": (["--mode", "end", "--right-at-end", "--finder", "basic", "--check-at-end", "--kind", "dog"], "person"),
    "dog_allowed": (["--mode", "during", "--finder", "basic", "--kind", "dog", "--pets-allowed"], "allowed"),
    # a smaller (farther, or half hidden) person: the frame's person scaled to 50 / 30 / 20 % (in the 1280x720 yard: about
    # 200 / 120 / 80 px tall; the app ignores a «person» under 8 % of the picture's height = 58 px here)
    "smaller50": (["--mode", "during", "--finder", "basic", "--person-ms", "2500"], "person", 0.5),
    "smaller30": (["--mode", "during", "--finder", "basic", "--person-ms", "2500"], "person", 0.3),
    "smaller20": (["--mode", "during", "--finder", "basic", "--person-ms", "2500"], "person", 0.2),
    # a dog that stays still for 30 s while a bird keeps coming (a pet asleep in the yard), «No grabar mascotas» on
    "still_dog": (["--mode", "during", "--finder", "basic", "--kind", "dog", "--after-ms", "1000", "--person-ms", "30000", "--bird-ms", "34000",
                   "--end-wait", "12"], "person"),
    # the same on the computer's real GPU (looks of a few tens of ms: a fast phone), where the computer's load matters less
    "during_gpu": (["--mode", "during", "--finder", "basic", "--gpu"], "person"),
    "during_quick_gpu": (["--mode", "during", "--finder", "basic", "--person-ms", "700", "--gpu"], "person"),
    "before_quick_gpu": (["--mode", "before", "--finder", "basic", "--person-ms", "600", "--gap-ms", "600", "--gpu"], "person"),
    "end_random_on_gpu": (["--mode", "end", "--after-ms", "2500", "--after-random-ms", "1500", "--finder", "basic", "--check-at-end", "--gpu"], "person"),
}
# (the «smaller», «still_dog» and «_gpu» cases run only with --only)
DEFAULT_CASES = [n for n in CASES if not n.startswith(("smaller", "still_dog")) and not n.endswith("_gpu")]


def evaluate_case(n, txt, seconds, out):
    m = re.search(r"^SUMMARY (.*)$", txt, re.M)
    if not m:
        check(f"person.{n}", False, f"no SUMMARY; see {out / (n + '.txt')}")
        return
    s = json.loads(m.group(1))
    errors = re.findall(r"errors: (.*)", txt)
    frames = s["frames_with_person_in_kept_videos"]
    extra = {k: s[k] for k in ("ms_to_not_recording_person", "s_from_person_to_video_end") if k in s}
    started = s.get("runs_with_a_visit_started")
    evidence = (f"{s['runs']} runs ({'?' if started is None else started} with a visit started), {s['visits']} visits kept ({s['visits_with_bird']} with the bird), "
                f"{frames} sampled frames with the {'dog' if s['kind'] == 'dog' else 'person'} in kept videos, check_at_end={s['check_at_end']}, slow_ms={s['slow_ms']} {extra}"
                + (f", page errors: {errors[:2]}" if errors else "") + (f" ({int(seconds)} s)" if seconds else ""))
    if CASES[n][1] == "allowed":
        check(f"person.{n}", frames > 0 and s["visits_with_bird"] > 0 and not errors, evidence + " (expected: the dog's visit IS kept)")
    elif started == 0:
        check(f"person.{n}", False, "INCONCLUSIVE (no visit started in any run, nothing was tested): " + evidence)
    else:
        check(f"person.{n}", frames == 0 and not errors, evidence)


def run_cases(a):
    names = a.only or DEFAULT_CASES
    queue = list(names)
    running = {}
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    made = []

    def launch(n):
        args, person, person_box = CASES[n][0], a.person, a.person_box
        if len(CASES[n]) > 2:  # the person scaled down, pasted at the top left of a copy of the frame (private: deleted after)
            from PIL import Image
            k = CASES[n][2]
            x, y, w, h = map(int, a.person_box.split(","))
            im = Image.open(a.person).convert("RGB")
            part = im.crop((x, y, x + w, y + h)).resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
            im.paste(part, (0, 0))
            person = f"{os.path.splitext(a.person)[0]}_s{k}.jpg"
            im.save(person, quality=92)
            made.append(person)
            person_box = f"0,0,{part.width},{part.height}"
        cmd = [sys.executable, str(LIB / "person_visit_run.py"), "--url", a.url, "--photo", a.photo, "--person", person, "--person-box", person_box,
               "--times", str(a.times), "--seed", str(a.seed)] + args
        f = open(out / f"{n}.txt", "w")
        f.write("$ " + " ".join(cmd) + "\n")
        f.flush()
        return subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT), f, time.time()

    if a.evaluate_only:  # only read the outputs of an earlier run
        queue = []
        for n in names:
            if (out / f"{n}.txt").exists():
                evaluate_case(n, (out / f"{n}.txt").read_text(), None, out)
    while queue or running:
        while queue and len(running) < a.parallel:
            n = queue.pop(0)
            running[n] = launch(n)
        for n in list(running):
            p, f, t0 = running[n]
            if p.poll() is None:
                continue
            f.close()
            del running[n]
            evaluate_case(n, (out / f"{n}.txt").read_text(), time.time() - t0, out)
        time.sleep(2)
    for f in made:
        os.remove(f)
    return finish()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", required=True, help="the app, served as plain files")
    ap.add_argument("--photo", required=True, help="the yard with a sparrow")
    ap.add_argument("--person", required=True, help="a private frame with a person in it")
    ap.add_argument("--person-box", default="113,10,392,400", help="x,y,w,h of the person in that frame")
    ap.add_argument("--times", type=int, default=3)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--only", nargs="+", choices=list(CASES))
    ap.add_argument("--parallel", type=int, default=2)
    ap.add_argument("--out", default=None, help="each case's output (default: a new temporary folder)")
    ap.add_argument("--evaluate-only", action="store_true", help="only evaluate the outputs already in --out")
    a = ap.parse_args()
    a.out = a.out or tempfile.mkdtemp(prefix="person_privacy_")
    return run_cases(a)


if __name__ == "__main__":
    sys.exit(main())
