#!/usr/bin/env node
// Formats the app's JavaScript and HTML: Prettier owns the final layout, each module gets its subject header, and the
// offline hashes follow the final bytes (tools/bump_version.mjs, keeping the version).
//
//   node tools/format_app.mjs [app folder]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppFolder } from './check_app/app_folder.mjs';
import { startupModules } from './check_app/modules.mjs';
import { VERSION_NAME } from './version_name.mjs';
import * as prettier from 'prettier';

const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_APP_FOLDER = path.join(REPO_DIR, 'app');

const HEADERS = {
  'main.js': 'Module imports, Multivista test hooks and ordered startup calls.',
  'core/dom.js': 'Shared DOM lookups and element helpers.',
  'core/env.js': 'Browser capabilities, device environment and diagnostic mode.',
  'core/device.js': 'Device names and device identity settings.',
  'core/timing.js': 'Shared timing and scheduling helpers.',
  'core/version.js': 'The app version read from the page.',
  'core/geometry.js': 'Rectangle and frame geometry helpers.',
  'core/steps.js': 'Progress steps for long operations.',
  'core/log.js': 'Diagnostic logging and performance measurements.',
  'core/tf-backend.js': 'TensorFlow backend selection and initialization.',
  'core/fetch-progress.js': 'Model and finder downloads that count their bytes as they arrive.',
  'i18n/i18n.js': 'Language selection, translations and page text updates.',
  'i18n/page-metadata.js': 'Localized sharing metadata and installation manifest.',
  'i18n/text-bindings.js': 'Retained message bindings and identifier-based static page text.',
  'i18n/language-switch.js': 'Refreshes screen text after the selected language changes.',
  'i18n/finder-text.js': 'Display messages selected by stable finder catalog identifiers.',
  'i18n/format.js': 'Localized dates, durations, sizes and counts.',
  'i18n/locale.js': 'The first paint and the running app must agree, even before the message tables have loaded.',
  'i18n/japanese-names.js': 'Scientific names distinguish birds that share a common name, including visits saved in another country.',
  'i18n/species-names.js': 'Localized species names and search text.',
  'ui/migration-progress.js': 'Startup visit migration status, limited to four screen updates per second.',
  'ui/dialogs.js': 'Dialog focus, dismissal and background interaction.',
  'ui/tabs.js': 'Screen tabs and navigation.',
  'ui/status.js': 'Status messages, badges and announcements.',
  'ui/full-screen.js': 'Fullscreen controls and state.',
  'ui/name-line.js': 'A species name on one line where it fits: smaller for a long name, on two lines only when even that does not fit.',
  'storage/data-migration.js': 'Storage schema migration before application startup.',
  'storage/local-storage.js': 'Local settings storage and recovery.',
  'storage/database.js': 'IndexedDB connections and transactions.',
  'storage/visit-store.js': 'Visit persistence and stored visit access.',
  'storage/finder-cache.js': 'Downloaded finder cache access and cleanup.',
  'protocol/multivista.js': 'Multivista addresses and protocol helpers.',
  'state/activity.js': 'Shared activity state and owner operations.',
  'state/settings.js': 'Shared settings state and owner operations.',
  'state/tuning-numbers.js': 'The numbers a debug tuning may change, and the ranges that hold them.',
  'state/tuning.js': "The home computer's debug tuning of the watch's and the live picture's numbers, taken only by a linked debug build.",
  'camera/camera.js': 'Camera stream selection, setup and teardown.',
  'camera/frame.js': 'Camera frame capture and canvas access.',
  'camera/zone.js': 'The selected feeder zone and its geometry.',
  'camera/look-frames.js': 'Frames retained during a camera look.',
  'camera/arrival-frame.js': 'The arrival picture retained for a visit.',
  'motion/frame-reader.js': 'Small frame reads for motion analysis.',
  'motion/motion.js': 'Motion measurements and thresholds.',
  'species/species-model.js': 'Species model loading and inference setup.',
  'species/worker-retry.js': 'When the species worker is prepared again after it failed to start or stopped working.',
  'species/classify.js': 'Bird species classification and scores.',
  'species/distance.js': 'Visual distance checks for species results.',
  'species/naming-rule.js': "The rule that lets a visit's own looks name its species.",
  'species/visit-verdict.js': 'Species evidence and the final visit verdict.',
  'species/model-loader.js': 'Species model selection and coordination of in-flight loads.',
  'species/world-model.js': 'Preparation and inference for the optional world species model.',
  'watch/watch-species.js': 'Background species naming for a watch that has received its first finder result.',
  'ui/feature-loader.js': 'Load and initialize a screen at its first entry, sharing concurrent requests.',
  'screens/settings-panel.js': 'Deferred settings panel and updates from watch controls.',
  'screens/identify-panel.js': 'Deferred photo identification panel.',
  'screens/stats-panel.js': 'Settings and statistics navigation, including the on-demand species album.',
  'screens/tour-entry.js': 'Entry points for the on-demand guided tour.',
  'screens/theme.js': 'Theme selection and system appearance changes.',
  'privacy/mark-blocked-spot.js': 'Watch control for ignoring a spot that caused a false privacy alert.',
  'multivista/scan-entry.js': 'Open the pairing scanner only on request.',
  'species/checklist.js': "Argentina's birds for the species album: the national list, loaded when the album is shown, and the species seen.",
  'species/commonness.js': 'How common a species is in Argentina, from its research-grade iNaturalist observations there.',
  'species/reference-photos.js': "Reference photos of the very common species for the photo card, with their creators and licences (img/species/).",
  'species/preroll-looks.js': 'Species looks of the last few seconds, kept for the visit that starts where they were taken.',
  'finder/built-in-finder.js': 'Built-in bird finder loading and inference.',
  'finder/onnx-finder.js': 'ONNX bird finder loading and inference.',
  'finder/catalog.js': 'Finder catalog loading and available models.',
  'finder/chosen-finder.js': 'The chosen bird finder downloaded in the background and activated between visits.',
  'finder/finder.js': 'Finder selection, downloads and active inference.',
  'finder/photo-finder.js': 'The finder that looks at still photos in photo identification.',
  'privacy/marked-spots.js': 'Marked background spots and their masks.',
  'privacy/people-guard.js': 'People and pet checks that prevent recording.',
  'privacy/guarded-classes.js': 'Finder classes and score thresholds that guard recording privacy.',
  'privacy/guarded-sighting.js': 'Stateless people and pet sighting rules shared by camera and video scans.',
  'privacy/fixed-objects.js': 'Fixed background objects and exclusion checks.',
  'detection/look-lock.js': 'Look ownership and detection locking.',
  'detection/bird-track.js': 'Bird tracking across detection frames.',
  'detection/never-moved.js': 'Still things mistaken for birds.',
  'detection/photo-look.js': 'Birds in a still photo: one look at the whole photo, then closer looks when it finds none.',
  'detection/still-spots.js': 'Stationary detections and background checks.',
  'detection/detect.js': 'Frame detection and bird candidate selection.',
  'video/mp4.js': 'MP4 container parsing and rewriting.',
  'video/webm.js': 'WebM container parsing and rewriting.',
  'video/strip-metadata.js': 'Metadata removal for outgoing photos and videos.',
  'video-scan/appearance-species.js': 'Species evidence and the final verdict of one video appearance.',
  'video-scan/appearances.js': "Bird appearances grouped from a video's looks with recording privacy and length rules.",
  'video-scan/frame-sampler.js': 'Chosen video frame sampling on the device.',
  'video-scan/look-from-detections.js': 'Video look evidence from finder detections and shared privacy thresholds.',
  'video-scan/frame-look.js': 'Finder boxes and guarded sightings from one sampled video frame.',
  'video-scan/appearance-photo.js': 'A full-resolution cover photo from a kept video appearance.',
  'video-scan/scan-runs.js': 'Bounded species effort and closed-run progress during a video scan.',
  'video-scan/scan-step.js': 'Cancellation while waiting for video scan operations that have no signal API.',
  'video-scan/scan-video.js': 'On-device video scanning into private bird appearances and their cover photos.',
  'video-scan/stretch-clip.js': 'Silent canvas recording of one kept stretch of a chosen video.',
  'video-scan/filmed-at.js': 'Filming time from bounded MP4 metadata reads and file dates.',
  'video-scan/visit-from-appearance.js': 'Recorded-visit persistence for one private video appearance.',
  'video-scan/scan-to-visits.js': 'Scanning a chosen video and storing each kept appearance in order.',
  'visits/visit-info.js': 'Visit descriptions and display information.',
  'visits/stored-video.js': 'Stored video loading and readability checks.',
  'visits/rotation-repair.js': 'Stored video rotation checks and repair.',
  'visits/history.js': 'Visit history state and updates.',
  'visits/unreadable-videos.js': 'Unreadable video recovery and removal.',
  'visits/free-space.js': 'Storage usage and free-space recovery.',
  'export/saved-state.js': 'Saved visit state and export bookkeeping.',
  'export/share.js': 'Individual photo and video sharing.',
  'export/share-batch.js': 'Batch visit sharing and progress.',
  'export/save-folder.js': 'Folder selection and visit file output.',
  'export/reel-render.js': 'Summary video rendering and export.',
  'photos/visit-photos.js': 'Visit photo selection and image preparation.',
  'photos/photo-crop.js': 'The 4:3 crop of a visit photo around a bird: the bird always whole inside it, with room around it.',
  'photos/cover-choice.js': 'Visit cover ranking, shared by recorded photos and video frames.',
  'photos/sharpness.js': 'Tenengrad on the inside of a bird box at a fixed sampling scale.',
  'photos/video-cover.js': "The sharpest eligible bird among a visit's sampled video frames.",
  'photos/photo-recheck.js': 'Species rechecks of retained visit photos.',
  'recording/bitrate.js': "The video bitrate of a visit, from the camera picture's size and frame rate.",
  'recording/freeze-monitor.js': 'Camera freeze measurements and recovery state.',
  'recording/look-throttle.js': 'Detection pacing during recording.',
  'recording/light-recording.js': 'Lighter recording on iPhone and iPad.',
  'recording/frozen-visit.js': "When a visit's freeze measure (measureFreeze) counts as a frozen video.",
  'recording/sharp-photos-fallback.js': 'When sharper photos (the 4K picture) give way to Full HD by themselves.',
  'recording/standby-limit.js': 'How many standby recorders may run side by side while watching.',
  'recording/end-check.js': 'Checks that decide when a visit ends.',
  'recording/privacy-review.js': 'Pending privacy looks that must settle before a recording can be kept or sent.',
  'recording/finish-recording.js': 'Visit completion, final photos and persistence.',
  'recording/sound-mute.js': 'The sound privacy hold for a watching run.',
  'recording/sound-stream.js': 'Microphone ownership and the muted recording stream for one watching run.',
  'recording/sound-setting.js': 'Explicit sound consent and the microphone permission check.',
  'recording/recorder.js': 'Media recording setup, chunks and clip state.',
  'multivista/report.js': 'Device reports sent to the home Multivista server.',
  'multivista/page-life.js': "How the previous page ended, for the home computer's log (Multivista mode only).",
  'multivista/pictures.js': 'Picture preparation for Multivista.',
  'multivista/shot-marks.js': 'The marks on a picture sent to Multivista: the look region as a thin frame, and what the finder sees as the bird marker.',
  'multivista/uploads.js': 'Visit uploads to the home Multivista server.',
  'multivista/live-view.js': 'Live picture scheduling for Multivista.',
  'multivista/live-encoding.js': 'The size, frame rate and bit rate of the live picture sent to a viewer.',
  'multivista/debug-tuning.js': "The home computer's debug tuning, applied to the watch's numbers and to the live picture.",
  'multivista/instructions.js': 'Home-server instructions and remote commands.',
  'multivista/joining.js': 'Joining the home computer with its permission.',
  'multivista/transport/transport.js': 'The transport that carries the requests to the home computer.',
  'multivista/transport/same-origin.js':
    'The same-origin transport: the app was opened from the home computer itself, so its requests are window.fetch.',
  'multivista/direct-link.js': "The direct mode's join link, as the computer's QR gives it to the app on the public site.",
  'multivista/transport/frames.js':
    "The direct mode's frames: each message of the data channel is one, and they carry HTTP exchanges.",
  'multivista/transport/direct-session.js':
    "The direct mode's session: the phone writes the computer's part itself from the QR, and opens the data channel.",
  'multivista/transport/direct.js':
    "The direct transport: requests to the home computer over the direct mode's data channel, as frames.",
  'multivista/direct-home.js':
    'The home computer this phone joined in the direct mode, kept so that the app opened from the public site reaches it',
  'ui/qr-format.js':
    "The QR code's own structure (ISO/IEC 18004), which the app's writer and reader share: versions 1 to 25, the four",
  'ui/qr-grid.js':
    "Reading a QR code's square of modules back to its text: its format and version information, its data codewords,",
  'ui/qr-reader.js':
    "Reading a QR code in a camera's picture, for browsers without a barcode detector of their own: the picture made",
  'multivista/join-code.js':
    "What scanning a code does: the link of a home computer's QR opens as the phone's camera app would open it, but in",
  'multivista/join-code-scan.js':
    "Scanning the computer's QR with the camera the app watches with: the browser's own barcode detector where it has",
  'multivista/home-status.js':
    "The home computer's connection as the watch screen and the settings show it: the app's version, and whether the phone",
  'ui/qr-code.js': "QR codes for the computer's page: a text as a square of dark and light modules (ISO/IEC 18004).",
  'ui/qr-svg.js': 'A QR code as an SVG drawing: dark modules on white, with the light margin a reader needs around it.',
  'multivista/computer-page.js':
    "The computer's own page: Multivista on the public site (multivista/index.html) shows the phones' QR, keeps it fresh,",
  'multivista/connection-modes.js': 'The connection modes this build carries: the ways a phone reaches the home computer.',
  'screens/watch-eyes.js': 'Watch-screen eye indicators and animation.',
  'screens/watch-overlay.js': 'Watch-screen overlays and status display.',
  'screens/bird-marker.js': 'The bird marker: rounded corners with a soft glow and a name tag, coloured by what the finder sees.',
  'screens/zone-marking.js': 'Feeder-zone marking controls and interactions.',
  'screens/visits-list.js': 'Visit list rendering, selection and actions.',
  'screens/visit-dialog.js': 'The individual visit dialog and playback.',
  'screens/video-controls.js': "The visit video's own controls under the picture: play, time, timeline, speed, frame steps and full screen.",
  'track/track-path.js': "A visit's route as geometry: its looks, the smoothed path, sizes for a picture and where its tags go.",
  'track/track-paint.js': "A visit's route painted on a canvas: the green band with white marks, the arrival node and its tag.",
  'track/track-marker.js': "The bird on a visit's route: the app's corner brackets and a two-line tag, as Multivista draws them.",
  'track/visit-looks.js': "The looks a visit keeps for its route: the second of the video, the box, the score, sure or faint, the distance.",
  'screens/visit-track.js': "«Seguimiento» on a visit's video: its route and the bird drawn over the picture as it plays, as Multivista draws it.",
  'screens/photo-dialog.js': 'The photo dialog and its actions.',
  'screens/reel-dialog.js': 'Summary video choices and rendering controls.',
  'screens/save-button.js': 'Save controls and visit selection feedback.',
  'screens/delete-visits.js': 'Visit deletion controls and confirmation.',
  'screens/settings-screen.js': 'Settings controls and their event handlers.',
  'screens/identify.js': 'Photo identification controls and results.',
  'screens/identify-camera.js': 'Taking the photo to identify: the phone\'s own camera, or on a computer a preview of the webcam with a shutter.',
  'screens/species-card.js': 'The species card of an identified bird: its likeliest species, its photo, the other likely species and its facts.',
  'identify/photo-reader.js': 'A picked photo read at a bounded size, whatever its size: a work copy and a detail copy.',
  'identify/photo-birds.js': 'The birds found in a photo as they are shown: which ones, the name on each square, and which one a tap means.',
  'identify/photo-view.js': 'The identified photo on screen: drawn with a square on each bird, and screen points turned into its pixels.',
  'identify/mark-square.js': 'The square a person drags around a bird on the photo when the finder found none.',
  'identify/region-look.js': 'One finder look at a region of the photo\'s work copy, looked at again once when the finder changes under it.',
  'screens/joining-screen.js': 'The screen of a phone joining the home computer: the wait for approval and the answer.',
  'screens/stats.js': 'Visit statistics and their display.',
  'screens/species-album.js': "The species album in «Estadísticas»: how many of Argentina's species the visits have seen, and the ones still missing.",
  'screens/finder-list.js': 'Finder choices, downloads and model details.',
  'screens/language-switch.js': 'Language controls and screen text refresh.',
  'screens/whats-new.js': 'The release notes dialog and its state.',
  'screens/about.js': 'About, its details dialogs, and the example photo credits.',
  'screens/more.js': 'Public options, connection status and optional sign-up.',
  'screens/language-menu.js': "The header's flag: the current language, and a small menu holding the language and country choice.",
  'screens/multivista-ribbon.js': 'The Multivista ribbon in the page corner, which a person may close for good.',
  'screens/species-choice.js': "The species model's likeliest species for a visit it did not name for sure, for a person to choose from.",
  'screens/tour.js': 'The guided introduction and its steps.',
  'screens/welcome.js': 'The welcome: the one page a new person sees first, once.',
  'screens/brand-logo.js': 'Pole branding drawn by the pixel rule.',
  'screens/example-photos.js': 'The example photos the welcome shows, in their order, with the credit each one needs.',
  'screens/example-rotation.js': "The welcome's example card: real bird photos one at a time, each with its credit on the picture.",
  'screens/device-check.js': 'Device capability checks and their display.',
  'watch/look-region.js': 'The camera region used for each detection look.',
  'watch/camera-changes.js': 'Camera changes during a watch session.',
  'watch/recording-status.js': 'The status line while the app watches: recording a visit, or waiting for one.',
  'watch/sharp-photos-off.js': 'Sharper photos (the 4K picture) given up when they hurt the videos, and the person told so.',
  'watch/watch-loop.js': 'The recurring camera look and detection loop.',
  'watch/watch-numbers.js': 'The numbers the watch decides with, each tunable by the home computer (multivista/debug-tuning.js).',
  'watch/watch-session.js': 'Watch session startup, stopping and recovery.',
  'shell/install-hint.js': 'App installation prompts and help.',
  'shell/update.js': 'Version guards, waiting updates and safe reloads.',
};

const OPTIONS = JSON.parse(fs.readFileSync(path.join(REPO_DIR, '.prettierrc'), 'utf8'));

function sourceFiles(folder, relative = '') {
  return fs.readdirSync(path.join(folder, relative), { withFileTypes: true }).flatMap(entry => {
    const file = path.posix.join(relative, entry.name);
    // multivista/index.html is generated from the viewer's sources by tools/build_multivista_page.mjs
    if (['lib', 'models', 'css', 'multivista/index.html'].includes(file)) return [];
    if (entry.isDirectory()) return sourceFiles(folder, file);
    return entry.isFile() && /\.(?:js|html)$/.test(file) ? [file] : [];
  }).sort();
}

async function writeFormatted(folder, file, source) {
  // Removing redundant parentheses can change chain wrapping on the next pass; hashes need stable output.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const formatted = await prettier.format(source, { ...OPTIONS, filepath: file });
    if (formatted === source) {
      fs.writeFileSync(path.join(folder, file), formatted);
      return;
    }
    source = formatted;
  }
  throw new Error(`Prettier output did not stabilize: ${file}`);
}

export async function formatApp(folder) {
  const files = sourceFiles(folder);
  for (const file of files) {
    let source = fs.readFileSync(path.join(folder, file), 'utf8');
    if (file.startsWith('js/')) {
      const description = HEADERS[file.slice(3)];
      if (!description) throw new Error(`module needs a subject header: ${file}`);
      const header = `// ${description}\n`;
      if (!source.startsWith(header)) source = header + source;
    }
    if (file === 'index.html' && source.includes('rel="modulepreload"')) {
      const paths = startupModules(new AppFolder(folder));
      const links = [...paths].sort().map(path => `    <link rel="modulepreload" href="${path}" />\n`).join('');
      source = source.replace(/(?:^ *<link rel="modulepreload"[^>]*>\n)+/m, links);
    }
    if (file === 'sw.js' && !source.includes('// prettier-ignore\nconst VERSION =')) {
      // Existing phones and Multivista read the version through a single-quoted text pattern.
      source = source.replace(new RegExp(`const VERSION = 'pajaritos-${VERSION_NAME}';`),
        '// Existing pages and Multivista read this exact single-quoted version declaration.\n'
        + '// prettier-ignore\n$&');
    }
    await writeFormatted(folder, file, source);
  }
  return files.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length > 3) throw new Error('usage: node tools/format_app.mjs [app folder]');
    const folder = path.resolve(process.argv[2] ?? DEFAULT_APP_FOLDER);
    const count = await formatApp(folder);
    execFileSync(process.execPath, [path.join(REPO_DIR, 'tools/bump_version.mjs'), folder], { stdio: 'inherit' });
    await writeFormatted(folder, 'sw.js', fs.readFileSync(path.join(folder, 'sw.js'), 'utf8'));
    console.log(`format ${count} JavaScript/HTML files; module headers and offline hashes refreshed`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
