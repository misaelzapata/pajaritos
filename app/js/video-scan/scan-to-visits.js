// Scanning a chosen video and storing each kept appearance in order.
import { filmedAt } from "./filmed-at.js";
import { scanVideo } from "./scan-video.js";
import { storeAppearanceVisit } from "./visit-from-appearance.js";

export async function scanVideoToVisits(file, { signal, onProgress } = {}) {
  signal?.throwIfAborted();
  const filmedAtMs = await filmedAt(file, { signal });
  const { durationSeconds, appearances } = await scanVideo(file, {
    signal,
    onProgress: (progress) => onProgress?.({ ...progress, phase: "scan" }),
  });
  const visits = [],
    total = appearances.length;
  signal?.throwIfAborted();
  onProgress?.({ phase: "clips", done: 0, total });
  for (const appearance of appearances) {
    signal?.throwIfAborted();
    visits.push(await storeAppearanceVisit(file, appearance, filmedAtMs, { signal }));
    onProgress?.({ phase: "clips", done: visits.length, total });
  }
  signal?.throwIfAborted();
  return { visits, durationSeconds };
}
