# Carried profiles

A carried profile is a browser profile that old versions of the app wrote: the stored visits, the changes made to
them later, the settings, the flags and the marks, each written by the page of the version that was current at the
time. `tests/checks/same/carried_profile_check.py` (equivalence check D7) opens copies of it with the base app and
with a candidate and compares what each shows, plays, sends and deletes.

The profiles are not in the repository: a profile is tens of megabytes of browser files and recorded video. They are
built on the test computer and kept there.

## Building

```sh
# where the repository is: take the old versions out of git, into a folder outside the tree
python3 tests/fixtures/profiles/build_carried_profiles.py export --repo . --to <scratch>/versions
# copy <scratch>/versions and tests/ to the test computer, then there (about seven minutes, one browser at a time):
python tests/fixtures/profiles/build_carried_profiles.py build --versions <versions> --out <profiles> \
    --clip <yard_clip.y4m> --overlay <models>
```

`--clip` is the bird clip of the camera checks: some seconds of empty yard, then a sparrow at the feeder. `--overlay`
is a folder with the models that are not in git (`models/birds_ar.onnx` names the species of the visits; v106's
second finder is the file `models/buscador/buscadores.json` names for `afinado`, and `liviano` is the finder the
last sitting downloads); the check is given the same folder. A build takes the port 8650 on 127.0.0.1, and so does every check that opens the
profiles: a profile belongs to the address it was written at. A build needs `ffmpeg` on the path.

`carried_profile_faults.json` holds the faults that `tests/checks/same/carried_profile_planted_check.py` plants in
copies of the base app to prove that the check finds them. They are texts of the app's own code, so they are kept
here and not in the check.

## What a build leaves

```
<profiles>/camera/empty_yard.mjpeg     what the camera shows when a check opens a profile: no bird
<profiles>/after-v92/                  the profile as a phone that stopped at v92 holds it
<profiles>/after-v97/                  ... that went from v92 to v97
<profiles>/after-v103/                 ... and on to v103
<profiles>/after-v104/                 ... and on to v104
<profiles>/after-v105/                 ... and on to v105
<profiles>/after-v106/                 ... and on to v106
    profile/                           the browser's folder
    manifest.json                      the visits and their save states, the clock time a check opens the copy at,
                                       the home server's answers for that moment, and everything the profile
                                       holds, read from a blank page
```

## The session that writes it

One profile, eight sittings. The clock of each sitting runs in the past, so that the visits have the ages the app's
rules look at. A sitting's page is the old version's own; the script taps and drags, and the stand-in home server
answers.

| Version | Clock | What the person and the home server do | What it leaves |
|---|---|---|---|
| v92 | 12 days before | closes the welcome; no wait before watching; picks a folder; marks the zone; visits are saved to the folder by themselves; the server orders the marks forgotten | visits saved to a folder; the folder; the zone; a command done |
| v92 | 3 hours later | no folder picker, a share sheet; the logo switch off; one visit saved to the gallery, one shared, one left | every save state v92 writes, each written into the visit's own record |
| v97 | 8 days before | the visits waiting are saved to the gallery; one visit shared, one left; the server marks a place with nobody in it, and orders the built-in finder | changes over v92's records and over v97's; a mark; a second command done |
| v103 | 4 days before | no share sheet: one visit downloaded; one recorded while the server refuses uploads; one the server marks as not a bird | a download; a visit the server never had; the list of visits the server had; a deleted visit and its mark |
| v104 | 3 days before | one visit shared, one left; the server marks one more place | one more mark |
| v105 | 6 hours before | one visit shared, one left | visits under two days old |
| v106 | the day of the build | visits confirmed by the second finder or a usual visitor's name; the server marks one of them as not a bird; then every setting is chosen away from its default: the controls, a downloaded finder, English | the two-step fields of v106 (`unconfirmed`, `confirmation`); a visit kept and folded as unconfirmed; settings none of which is at its default |
| v106 | 1 hour later | an empty yard; the server orders an update while the page watches, and the reload never ends | a third command done; a resume that is pending |

How a video leaves the app is decided by what the browser offers, and the sittings offer different things: a folder
picker (v92 and v97 preferred it on a phone too), a share sheet, or neither (the app downloads). So one profile
holds every save state. A real phone holds some of them.
