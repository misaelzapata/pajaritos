# Birds of Argentina

The [registry](../app/models/birds_ar.versions.json) identifies each release by its model version and SHA-256.
The current model is **v5**. The release date refers to the app model, independently of the web version.
The first two versions shared a filename. Each new version has its own filename.

| Version | Date | Replaces | File | Bytes | Input (px) | SHA-256 |
| --- | --- | --- | --- | ---: | ---: | --- |
| v1 | 2026-11-28 | — | `birds_ar.onnx` | 21,243,712 | 256 | `d7c3b2d65decba0ac4c9b57d4787d1285f9d2342befe9b25992bed1defb23d04` |
| v2 | 2026-12-02 | v1 | `birds_ar.onnx` | 21,531,603 | 256 | `babbc6bc8f6773b3a80e05eae887318c70f59a46cc9185cb8b1f76f13db8f1fe` |
| v3 | 2026-12-06 | v2 | `birds_ar_v3.onnx` | 21,779,988 | 256 | `0bc6d3e76bf6ebb0e7b9c506ed20c19a6632006c5c5fa3bf7da92890ad98b8b9` |
| v4 | 2026-12-13 | v3 | `birds_ar_v4.onnx` | 21,779,988 | 256 | `3180e0538044e790701b92ffbb86cf5ef6ab4d5a5c1f190fddde2348a6e58f90` |
| v5 | 2026-12-16 | v4 | `birds_ar_v5.onnx` | 21,273,886 | 256 | `7423beff54b9993d7bc7e85fad03272821dde36751ef4c57c0c9fed3b7e4ae12` |

## Test results

Top-1 is the fraction of images whose first suggestion was correct. Phone-like images simulate smaller,
less sharp views. Clear share is the fraction scoring at least the threshold shown. Precision is the
fraction of those clear suggestions that were right. These are single-image measures. Naming a visit
also requires agreement across looks.

| Version | Test set | Clean top-1 | Phone-like top-1 | Threshold | Clean share @ precision | Phone-like share @ precision |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| v1 | original | 0.8806 | 0.4620 | 0.75 | 0.8563 @ 0.9552 | 0.4082 @ 0.8424 |
| v2 | original | 0.8827 | 0.6215 | 0.75 | 0.8547 @ 0.9537 | 0.5629 @ 0.8825 |
| v3 | expanded | 0.8577 | 0.6098 | 0.90 | 0.7248 @ 0.9757 | 0.4218 @ 0.9421 |
| v4 | matched | 0.8773 | 0.6204 | 0.90 | 0.7620 @ 0.9749 | 0.4425 @ 0.9423 |
| v5 | matched | 0.8928 | 0.6372 | 0.90 | 0.7582 @ 0.9806 | 0.4275 @ 0.9589 |

Compare rows within the same test set. The matched test uses the same 48,111 images for v4 and v5,
with each model's observation prior. The original and expanded tests use unweighted predictions.
Real results vary with the camera, light and view of the bird.

## Files and recovery

`birds_ar.json` names the active file. Gate S checks its name, version, input size and file against the
registry and verifies the weights on disk. Starting with v5 the registry also pins the metadata.
Keep previous pairs in the immutable [model releases](RELEASES.md), outside the served app.
To restore earlier weights, take the verified pair from its release and issue a new model version under a
fresh filename. Update the registry, lock file and offline list together. See [Updates](UPDATES.md).
