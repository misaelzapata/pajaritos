"""A release of the app for the update checks: a copy in a folder of its own, with the version it names, the
date its files carry and the SHA-256 of every file.

Rules: a release folder is written once, as on the home server. Its files are real copies and carry the
       release's date, or a date of their own where the release is made with one: a host that answers by date
       reads it, and a hard link would share that date with the app the copy was made from. A copy that is given
       another version gets it in the two places that name one, the service worker and the page. A copy that is
       changed lists its own bytes in its service worker, as a release made with tools/bump_version.mjs does.
"""
import dataclasses
import hashlib
import os
import pathlib
import re
import shutil

from app_source import PAGE, SERVICE_WORKER, AppSource, SourceTextError
from offline_list import saved_paths, write_hashes

# A build's name (app/js/core/version-name.js): vN or vN.M (revision M of release N) in the first numbering,
# vMAJOR.MINOR.PATCH with an optional -rc.N in the second.
VERSION_NAME = r"v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?"
SERVICE_WORKER_VERSION = r"'pajaritos-(" + VERSION_NAME + r")'"
# Where a page names its version: <html data-version> since the update rule, a constant of its script before.
PAGE_VERSIONS = (r'<html\b[^>]*\sdata-version="(' + VERSION_NAME + r')"',
                 r"const (?:VERSION_PAGINA|PAGE_VERSION) = '(" + VERSION_NAME + r")'")
# What a stamped copy gets at the end of each file of its own code: a comment, so the code runs as it did.
STAMPS = {".js": "\n// release {name}\n", ".html": "\n<!-- release {name} -->\n"}


@dataclasses.dataclass(frozen=True)
class Release:
    """One copy of the app as a host is given it. `folder` is a whole path: a link to it is read from anywhere.
    `date` is the release's date; `dates` holds the files dated otherwise, by their path. `digests` is the SHA-256
    of every file, by its path."""

    name: str
    folder: pathlib.Path
    version: str
    date: int
    digests: dict
    dates: dict = dataclasses.field(default_factory=dict)

    def __str__(self):
        return self.name

    def date_of(self, path):
        """The date a file of this release carries."""
        return self.dates.get(path, self.date)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def make_release(name, app_dir, releases_dir, date, version=None, stamped=False, dated=None, missing=()):
    """Writes `releases_dir/name`, a copy of `app_dir` with every file dated `date`, and returns the Release.

    `version` gives the copy another version than the app's: the same code under a higher number is how a
    release is taken back. `stamped` ends each file of the app's own code with a comment that names the
    release, so that no two releases hold the same bytes in any of them: a mix of two stamped releases shows
    in every file of code, where two real releases often differ in the page alone. `dated` gives some files
    another date, by their path: a changed file that carries an older date than the copy a phone holds is what
    a host that answers by date calls unchanged. `missing` files are taken out after the service worker's list
    was written: a release that lacks a file it lists.
    """
    folder = pathlib.Path(releases_dir).resolve() / name.replace(" ", "-")
    shutil.rmtree(folder, ignore_errors=True)
    shutil.copytree(app_dir, folder, copy_function=shutil.copyfile)
    source = AppSource(folder)
    if version:
        source.rewrite(version_rewrites(source, version))
    if stamped:
        for path in source.files:
            stamp = STAMPS.get(pathlib.Path(path).suffix)
            if stamp:
                with open(folder / path, "a", encoding="utf-8") as file:
                    file.write(stamp.format(name=name))
        # a stamped copy is a release of its own: its service worker lists its bytes
        write_hashes(folder)
    for path in missing:
        (folder / path).unlink()
    dates = {path: int(when) for path, when in (dated or {}).items()}
    missing = [path for path in dates if not (folder / path).is_file()]
    if missing:
        raise FileNotFoundError(f"{name}: no such files to date: {', '.join(missing)}")
    digests = {}
    for file in sorted(folder.rglob("*")):
        path = file.relative_to(folder).as_posix()
        when = dates.get(path, date)
        os.utime(file, (when, when))
        if file.is_file():
            digests[path] = digest(file.read_bytes())
    return Release(name, folder, app_version(folder), int(date), digests, dates)


def app_version(app_dir):
    """The version an app's service worker names. Only the service worker is read: a release may lack a file it
    lists."""
    text = (pathlib.Path(app_dir) / SERVICE_WORKER).read_text(encoding="utf-8")
    found = re.findall(SERVICE_WORKER_VERSION, text)
    if len(found) != 1:
        raise SourceTextError(f"{app_dir}/{SERVICE_WORKER} names {len(found)} versions, not one")
    return found[0]


def page_version(source):
    """The match of the one place an app's page names its version, whichever shape the page has. Its group 1 is
    the version."""
    for pattern in PAGE_VERSIONS:
        try:
            return source.search(pattern)
        except SourceTextError:
            continue
    raise SourceTextError(f"the page of {source} names its version in none of the shapes {PAGE_VERSIONS}")


def raise_in_place(app_dir, version):
    """Makes an app folder name `version`, in its service worker and in its page, with its list of files written
    again: a release of that number, as tools/bump_version.mjs makes one. A check that publishes the next version
    over the copy it serves uses it; the check puts the folder back."""
    source = AppSource(app_dir)
    source.rewrite(version_rewrites(source, version))


def version_rewrites(source, version):
    """The (old, new) pairs that make a copy of an app name `version`: in its service worker and in its page."""
    pairs = []
    for match in (source.search(SERVICE_WORKER_VERSION), page_version(source)):
        start, end = match.start(1) - match.start(0), match.end(1) - match.start(0)
        pairs.append((match[0], match[0][:start] + version + match[0][end:]))
    return pairs


def app_paths(releases):
    """Every path a page can be given by one of the releases, sorted. The service worker's file is left out:
    a page asks for it to learn which version the host serves, and never runs it."""
    paths = set().union(*(release.digests for release in releases))
    return sorted(paths - {SERVICE_WORKER})


def page_paths(releases, page_digest):
    """The files the loaded page's release can use, excluding files introduced only by another release.

    A probe of the union would make an old one-file page download the new module graph. A worker from before
    the update rule caches those unsolicited files, creating a mix that the page itself never requested.
    Unknown page bytes retain the union so that an unrecognised page still fails the integrity assertion.
    """
    owners = [release for release in releases if release.digests.get(PAGE) == page_digest]
    owners = owners or releases
    paths = app_paths(owners)
    lists = [saved_paths(release.folder) for release in owners]
    if all(lists):
        saved = set().union(*(map(path_in_release, listed) for listed in lists))
        paths = [path for path in paths if path in saved]
    return paths


def path_in_release(path):
    """The path of a file as the releases list it, for a path as a browser or a host names it."""
    path = path.split("?")[0].lstrip("/")
    return PAGE if path in ("", "./") else path
