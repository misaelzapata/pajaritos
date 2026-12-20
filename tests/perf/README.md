# Watch startup

The benchmark opens the standalone app in Playwright with Chrome and the CPU-backed SwiftShader renderer. The
phone profile uses a 390 × 844 mobile viewport, 4× CPU slowdown and Fast 3G (150 ms latency, 1.6 Mbit/s down,
0.75 Mbit/s up). A bundled bird photo supplies the camera frames. The profile has already dismissed the welcome
and uses COCO-SSD and automatic species naming limited to Argentina. The watch countdown is set to zero.

A sample starts on navigation and taps the watch button as soon as startup completes. The first frame is the
visible camera video’s first frame callback. The first detection is the first live finder result containing a
bird. A cold sample uses a fresh context. Its paired warm sample opens a new page in that context after the
service worker has installed and taken control.

The page byte count covers completed navigation and resource transfers reported by Resource Timing by the first
detection. The server byte count includes response bodies sent before that point, including service-worker
installation requests and transfers the browser may still be receiving. Long tasks are main-thread tasks of at
least 50 ms completed by the first detection. These are desktop emulation measurements.

Run with Playwright’s Python, Chrome, the app’s model files and a bundled reference photo.

```sh
CUDA_VISIBLE_DEVICES="" flock /tmp/pajaritos-e2e.lock nice python3 tests/perf/watch_boot.py \
  --app app --photo app/img/examples/rufous-hornero-573966082.webp
```

The regression check holds the species model response open, requires a live bird detection, and confirms the
species loader starts after a finder result.

```sh
CUDA_VISIBLE_DEVICES="" flock /tmp/pajaritos-e2e.lock nice tests/run_all.sh app boot --jobs 1 \
  --only 'watch_boot_check|world_species_offline_check'
```

## Measurements

Medians of three cold and three warm samples per version in Chrome 158.0.8127.107.

| Profile | Version | First frame | First detection | Page transfer bytes | Server body bytes | Long tasks | Long task total | Longest task |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold | v130 | 9.276 s | 25.946 s | 2,090,481 | 70,833,218 | 1 | 74 ms | 74 ms |
| Warm | v130 | 0.581 s | 13.651 s | 51,837 | 108,360 | 1 | 68 ms | 68 ms |
| Cold | v131 | 7.752 s | 21.266 s | 1,262,141 | 58,263,602 | 1 | 91 ms | 91 ms |
| Warm | v131 | 0.554 s | 12.530 s | 54,303 | 108,446 | 1 | 70 ms | 70 ms |

The first detection arrived 4.680 s sooner cold and 1.121 s sooner warm. The median long-task count stayed
at one in both profiles. Total long-task time rose from 74 to 91 ms on cold startup and from 68 to 70 ms on warm
startup. Warm page transfers grew by 2,466 bytes.
