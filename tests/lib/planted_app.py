"""A copy of an app with a difference planted in its source: the proof that a check finds one.

Rules: a planted text must be in the app's source exactly once, whichever file holds it (app_source.py finds it
       and fails loudly otherwise): a difference that was not planted proves nothing. The copy shares the
       models and pictures with the original (hard links); every page, script and style sheet is a real copy,
       so writing one never reaches the original. A copy of the one-file app costs about 3 MB.
"""
import dataclasses
import os
import pathlib
import shutil

from app_source import AppSource

CODE_SUFFIXES = {".html", ".js", ".mjs", ".css"}


@dataclasses.dataclass(frozen=True)
class Plant:
    """One planted difference: what it is in a few words, and the texts it replaces as (old, new) pairs, in order."""

    name: str
    replacements: tuple


def _copy_code_and_link_the_rest(source, destination):
    if pathlib.Path(source).suffix in CODE_SUFFIXES:
        shutil.copy2(source, destination)
        return
    try:
        os.link(source, destination)
    except OSError:
        # another disk: a copy is the only way
        shutil.copy2(source, destination)


def planted_copy(app_dir, copy_dir, plant):
    """Writes `copy_dir`: `app_dir` with `plant` applied. Returns `copy_dir`."""
    copy_dir = pathlib.Path(copy_dir)
    shutil.rmtree(copy_dir, ignore_errors=True)
    shutil.copytree(app_dir, copy_dir, copy_function=_copy_code_and_link_the_rest)
    AppSource(copy_dir).rewrite(plant.replacements)
    return copy_dir
