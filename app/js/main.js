// Module imports, Multivista test hooks and ordered startup calls.
import { loadFlags } from "./core/flags.js";
import { migrateLocalStorage, migrateStorage } from "./storage/data-migration.js";
import { $ } from "./core/dom.js";
import {
  DIRECT_HOME,
  IS_COMPUTER_PAGE,
  IS_JOINING_DIRECTLY,
  IS_MULTIVISTA,
  initBuiltInFinderLocation,
  initDispatchDelay,
  initMotionReadDelay,
  initMotionReadLocation,
  initMultivistaMode,
  initPrivateHost,
  initStallDelay,
} from "./core/env.js";
import { initBattery, initDevicePlatform, initMobilePlatform } from "./core/device.js";
import { initPageYield } from "./core/timing.js";
import { PAGE_VERSION } from "./core/version.js";
import "./core/geometry.js";
import "./core/steps.js";
import { clockMs, log, startupTiming } from "./core/log.js";
import "./core/tf-backend.js";
import { textIdOf } from "./i18n/text-bindings.js";
import { initLanguage, language } from "./i18n/i18n.js";
import "./i18n/format.js";
import { loadSpeciesNames } from "./i18n/species-names.js";
import { initDialogs } from "./ui/dialogs.js";
import { initTabButtons } from "./ui/tabs.js";
import { showStatus } from "./ui/status.js";
import * as migrationUI from "./ui/migration-progress.js";
import { initFullScreenAvailability, initFullScreenControls } from "./ui/full-screen.js";
import "./storage/local-storage.js";
import { database, initStoragePersistence, kvGet, openDatabase } from "./storage/database.js";
import {
  mergeLoadedVisits,
  initVisitsLoadPromise,
  loadStoredVisits,
  resolveVisitsLoad,
  setStoredVisitsRead,
  storeVisit,
  visits,
} from "./storage/visit-store.js";
import "./storage/finder-cache.js";
import { deviceName, initDeviceName, pairingToken } from "./protocol/multivista.js";
import { recording, storingCount, watching } from "./state/activity.js";
import { initSoundSetting } from "./recording/sound-setting.js";
import { initStoredSettings, watchingFinderId } from "./state/settings.js";
import { initCameraEvents, renderCameraOptions } from "./camera/camera.js";
import "./camera/frame.js";
import "./camera/zone.js";
import "./camera/look-frames.js";
import "./camera/arrival-frame.js";
import { initMotionCanvas, initMotionFrameReaderState } from "./motion/frame-reader.js";
import { initMotionCellBuffers, initMotionChangeTimes } from "./motion/motion.js";
import { initBirdSizes } from "./species/distance.js";
import "./species/visit-verdict.js";
import { initBuiltInWorkerState } from "./finder/built-in-finder.js";
import "./finder/onnx-finder.js";
import { initFinderCatalog, initFinderSpeeds } from "./finder/catalog.js";
import { initChosenFinderDownload } from "./finder/chosen-finder.js";
import { initTwoStepEnabled, loadFinder } from "./finder/finder.js";
import "./privacy/marked-spots.js";
import "./privacy/people-guard.js";
import "./privacy/fixed-objects.js";
import "./detection/look-lock.js";
import "./detection/bird-track.js";
import "./detection/still-spots.js";
import "./detection/detect.js";
import { findDoubleHeader } from "./video/mp4.js";
import "./video/webm.js";
import { stripMetadata, videoForStorage } from "./video/strip-metadata.js";
import { visitPersonSpecies, visitScoreDetails } from "./visits/visit-info.js";
import { checkVideo, prepareVideo, readyVideo, videoStates } from "./visits/stored-video.js";
import { repairOldRotations } from "./visits/rotation-repair.js";
import "./visits/history.js";
import { initSaveMode } from "./export/saved-state.js";
import "./export/share.js";
import { initSharePreferences } from "./export/share-batch.js";
import { adoptSaveFolder, flushPendingIfAllowed, initSaveFolderButton } from "./export/save-folder.js";
import { checkStoredVideos } from "./visits/unreadable-videos.js";
import { initReelLogo, initReelLogoImage } from "./export/reel-render.js";
import "./photos/visit-photos.js";
import { initPhotoRecheck, initPhotoRecheckActivity } from "./photos/photo-recheck.js";
import { initFreezeMonitor } from "./recording/freeze-monitor.js";
import { initLookThrottle } from "./recording/look-throttle.js";
import "./recording/end-check.js";
import "./recording/finish-recording.js";
import "./recording/recorder.js";
import { initErrorLogging, initMultivistaNotice } from "./multivista/report.js";
import { initPageLifeReport } from "./multivista/page-life.js";
import "./multivista/pictures.js";
import { loadUploadedIds, uploadMissingVisits } from "./multivista/uploads.js";
import { initLiveViewPolling } from "./multivista/live-view.js";
import { initInstructionPolling } from "./multivista/instructions.js";
import { readDirectLink } from "./multivista/direct-link.js";
import { firstHomeRequestAt, initTransport } from "./multivista/transport/transport.js";
import { checkSpeciesUpdate, initSpeciesUpdates } from "./species/species-model.js";
import { initHomeConnection, showHomeConnection } from "./multivista/home-status.js";
import { initPoleIcons } from "./screens/brand-logo.js";
import { initWatchEyeElements, initWatchEyes } from "./screens/watch-eyes.js";
import "./visits/free-space.js";
import { initWatchOverlay } from "./screens/watch-overlay.js";
import { initZoneMarking, initZoneMarking2 } from "./screens/zone-marking.js";
import "./watch/look-region.js";
import { initCameraChoice, initCameraQualityControls, initCameraRotationListeners } from "./watch/camera-changes.js";
import "./watch/watch-loop.js";
import { initWatchButton, initWatchVisibility, watchStartRunning } from "./watch/watch-session.js";
import { initVisitClose, initVisitDownload, initVisitPlayerErrors } from "./screens/visit-dialog.js";
import { initVideoControls } from "./screens/video-controls.js";
import { initVisitTrack } from "./screens/visit-track.js";
import { initPhotoDialogActions, photoCopy } from "./screens/photo-dialog.js";
import { initVisitMode, renderVisits } from "./screens/visits-list.js";
import { readStoredVisits } from "./screens/visits-reading.js";
import {
  initAutoSaveSetting,
  initGalleryName,
  initSaveButton,
  initVisitSelectionButton,
  renderAutoSave,
} from "./screens/save-button.js";
import { initDeleteVisits } from "./screens/delete-visits.js";
import { initMarkedSpotControls } from "./privacy/mark-blocked-spot.js";
import { initTheme } from "./screens/theme.js";
import { initReelChoices, initReelClose, initReelCreation, initReelOpen, initReelSave } from "./screens/reel-dialog.js";
import { initTourEntry } from "./screens/tour-entry.js";
import { initWelcome } from "./screens/welcome.js";
import { initWhatsNewClose, initWhatsNewVersion } from "./screens/whats-new.js";
import { initAbout } from "./screens/about.js";
import { initMoreScreen } from "./screens/more.js";
import { initMultivistaRibbon } from "./screens/multivista-ribbon.js";
import { initInstallHint, initInstallPrompt, initMacSafariPlatform } from "./shell/install-hint.js";
import { initLanguageButtons } from "./screens/language-switch.js";
import { initLanguageMenu } from "./screens/language-menu.js";
import { initCountry } from "./country/selection.js";
import { initOfflineRegion } from "./species/offline-region.js";
import {
  automaticStartInterrupted,
  dropResumeFlag,
  guardAgreed,
  holdJoinedCamera,
  initCleanUpdate,
  initGuardAgreement,
  initUnloadGuard,
  initUpdateRule,
  initUpdateTouch,
  resumePending,
} from "./shell/update.js";

import { changeLanguage } from "./i18n/language-switch.js";

function initVideoTestHooks() {
  // Exposes diagnostic test hooks only in Multivista mode.
  if (IS_MULTIVISTA) window.__stripMetadata = stripMetadata;
  if (IS_MULTIVISTA)
    window.__videos = {
      visitPersonSpecies,
      visitScoreDetails,
      videoForStorage: videoForStorage,
      checkVideo: checkVideo,
      prepareVideo: prepareVideo,
      readyVideo: readyVideo,
      videoStates: videoStates,
      findDoubleHeader: findDoubleHeader,
      dbPut: (visit) => storeVisit(visit),
      clips: () => visits,
      deviceName: deviceName,
    };
}
function initPhotoTestHook() {
  if (IS_MULTIVISTA && window.__videos) window.__videos.photoCopy = () => photoCopy;
}
// The automatic start can wait on a hidden page or an unanswered permission prompt.
// Uploads and repairs of earlier visits go on after this long without it.
const AUTOMATIC_START_WAIT_MS = 30000;
function startOrDeadline(pendingStart) {
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, AUTOMATIC_START_WAIT_MS);
  });
  return Promise.race([pendingStart, deadline]).finally(() => clearTimeout(timer));
}
// A tab can be put to sleep or the phone disconnected while the update guard is deciding.
async function startAfterGuard(source, stillPaired, interrupted, start, report) {
  await guardAgreed;
  const allowedAt = report && clockMs();
  if (document.hidden && !interrupted?.())
    await new Promise((resolve) => {
      function visible() {
        if (document.hidden) return;
        document.removeEventListener("visibilitychange", visible);
        resolve();
      }
      document.addEventListener("visibilitychange", visible);
    });
  if (!IS_MULTIVISTA || watching || watchStartRunning) return;
  if (document.hidden || interrupted?.() || !stillPaired() || (source !== "join" && !resumePending())) {
    // An automatic start that does not happen must not look like a phone that is watching.
    showStatus("status.automaticStartDropped");
    return;
  }
  report?.(allowedAt, clockMs());
  return start(source);
}
async function startApplication() {
  const modulesAt = clockMs();
  const touchedDuringStartup = initUpdateTouch();
  const flagsReady = loadFlags();
  initPrivateHost();
  initMultivistaMode();
  initStallDelay();
  // Diagnostic readDelayMs adds a delay to motion readback. motionReader=page forces page reads instead of the worker.
  initMotionReadDelay();
  initMotionReadLocation();
  // Diagnostic dispatchDelayMs delays built-in finder dispatch. basicFinder=page forces page inference.
  initDispatchDelay();
  initBuiltInFinderLocation();
  initDevicePlatform();
  initMobilePlatform();
  initBuiltInWorkerState();
  initTwoStepEnabled(!IS_COMPUTER_PAGE && !IS_JOINING_DIRECTLY);
  initDeviceName();
  initHomeConnection();
  let catalogStarted = false;
  function startCatalog() {
    if (catalogStarted) return;
    catalogStarted = true;
    initFinderSpeeds();
    initFinderCatalog();
  }
  // The phone has its saved choice before the visit database is available. Never open
  // media, choose a different detector, or start a background download on this hint.
  function prepareStart(joining, transport) {
    if (touchedDuringStartup?.() || !joining.canPrepareCamera?.(resumePending())) return;
    transport?.prepare?.().catch(() => {});
    try {
      const saved = JSON.parse(localStorage.getItem("pajaritos-settings"));
      $("setting-finder-id").value = watchingFinderId(saved);
    } catch (error) {}
    startCatalog();
    loadFinder(() => false, { preparing: true }).catch(() => {});
  }
  // Resolve the direct channel in parallel with the storage lock. No transport is
  // imported by a standalone public visit. A failed hint cannot block the real check.
  const connection =
    IS_MULTIVISTA || IS_JOINING_DIRECTLY
      ? Promise.all([
          import("./multivista/joining.js"),
          IS_MULTIVISTA ? import("./multivista/disconnect.js") : null,
          initTransport(
            (state) => {
              showHomeConnection(state);
              if (state === "connected") checkSpeciesUpdate();
            },
            (sample) => {
              const token = pairingToken();
              if (!token) return;
              flagsReady.then((enabled) => {
                if (!enabled || token !== pairingToken()) return;
                const phases = ["offer", "ice", "data"].filter((part) => Number.isInteger(sample[part + "Ms"]));
                const detail = phases.map((part) => part + " " + sample[part + "Ms"]).join(", ");
                startupTiming(
                  `direct: channel open in ` +
                    sample.totalMs +
                    ` ms (setup ` +
                    sample.setupMs +
                    (detail ? ", " + detail : "") +
                    ", hello " +
                    sample.helloMs +
                    ")",
                );
              });
            },
          ),
        ])
      : Promise.resolve([]);
  connection
    .then(([joining, , transport]) => {
      if (IS_MULTIVISTA && joining) prepareStart(joining, transport);
    })
    .catch(() => {});
  const reportMigrationProgress = migrationUI.createMigrationProgress();
  // The preceding version may still supply the migration UI on the first reload.
  const finishStorageWait = migrationUI.startStorageWait?.();
  // Startup goes on whatever the migration leaves: the readers read it, and only a started app can repair it.
  const counts = IS_MULTIVISTA ? { reads: 0, visits: 0 } : undefined;
  const storageAt = clockMs();
  let storage;
  try {
    storage = localStorage;
  } catch (error) {}
  // The settings are read before the storage pass ends, so their renamed keys move now.
  migrateLocalStorage(storage);
  let passAt, storedAt;
  async function passStorage(readerChecksValues) {
    document.documentElement.dataset.migrating = "";
    let migration;
    try {
      const migrate = async () => {
        await openDatabase();
        if (finishStorageWait?.beginPass) finishStorageWait.beginPass();
        else finishStorageWait?.();
        passAt = clockMs();
        return migrateStorage(database, {
          storage,
          caches: globalThis.caches,
          onProgress: reportMigrationProgress,
          counts,
          readerChecksValues,
        });
      };
      migration = await (navigator.locks ? navigator.locks.request("pajaritos-storage-migration", migrate) : migrate());
    } catch (error) {
      migration = { left: 1, error: (error && error.name) || String(error) };
    } finally {
      finishStorageWait?.();
      reportMigrationProgress(null);
      delete document.documentElement.dataset.migrating;
    }
    storedAt = clockMs();
    return migration;
  }
  // The screen paints while the database opens and the pass runs. Only the stored visits, the save folder, the
  // finder caches and the automatic start wait for it, after the first paint. The visit reader checks the stored
  // values the pass would otherwise scan one by one.
  const storagePass = passStorage(true);
  initSpeciesUpdates();
  initVisitsLoadPromise();
  initMotionFrameReaderState();
  initMotionChangeTimes();
  // Initializes changed-cell buffers for the current and previous motion ticks.
  initMotionCellBuffers();

  initSaveMode();

  initReelLogoImage();
  initPhotoRecheckActivity();

  initWatchEyeElements();
  initGalleryName();
  initMacSafariPlatform();

  initGuardAgreement();
  initDialogs();
  initMotionCanvas();
  initBattery();
  initPageYield();
  initStoredSettings();
  initCountry($("setting-country").value);
  // Stored language choice is restored before selecting the display locale.
  initLanguage();
  initTheme();
  initPoleIcons();
  initSoundSetting();
  initAutoSaveSetting();
  // Initializes Multivista reporting and device identity before diagnostic hooks.
  initMultivistaNotice();
  initVideoTestHooks();
  // Opening another QR in this tab can change only the fragment, without starting a new document.
  addEventListener("hashchange", () => {
    if (IS_COMPUTER_PAGE || watching || watchStartRunning || recording || storingCount) return;
    if (readDirectLink(location.hash)?.kind === "direct") location.reload();
  });
  if (IS_COMPUTER_PAGE) {
    const { initComputerPage } = await import("./multivista/computer-page.js");
    initComputerPage();
  }

  flagsReady.then((enabled) => {
    if (!enabled || !IS_MULTIVISTA) return;
    initErrorLogging();
    initPageLifeReport();
  });
  // Bird distance estimates use AVONET body lengths from species/distance.js, box pixels and a typical 65-degree lens.
  // Lens variation and pose limit accuracy to roughly 30%.
  initBirdSizes();
  initWatchEyes();
  initTabButtons();
  // A tap on Observar right after the paint needs the catalog, so it starts before the chosen finder's check below.
  startCatalog();
  initMarkedSpotControls();
  // Camera quality and slow-motion changes reopen the camera immediately or after the active visit.
  // cameraReopenPending defers reopening until tick or watch startup permits it.
  initCameraQualityControls();
  initCameraEvents();
  initCameraChoice();
  initWatchOverlay();
  initZoneMarking();
  // Ignores repeated zone-marking taps while the camera opens so a second toggle cannot cancel marking.
  initZoneMarking2();

  initPhotoRecheck();

  initFreezeMonitor();

  initLookThrottle();

  initWatchVisibility();
  initUnloadGuard();
  const startWatch = initWatchButton();
  const resumeWatch = IS_MULTIVISTA && resumePending();
  let automaticStart;
  let inventoryTimer;
  function scheduleInventory() {
    clearTimeout(inventoryTimer);
    inventoryTimer = setTimeout(async () => {
      await startOrDeadline(automaticStart);
      if (IS_MULTIVISTA) uploadMissingVisits();
    }, 5000);
  }
  initVisitSelectionButton();

  initVisitMode();
  initVisitPlayerErrors();
  // Slow playback uses quarter speed at 60 fps and half speed otherwise.
  initVideoControls();
  initVisitTrack();
  initPhotoTestHook();
  // The photo dialog receives an entry from visitPhotos(visit).
  initPhotoDialogActions();
  initVisitDownload();

  initVisitClose();
  // Two-tap confirmations reset if the second tap does not arrive.
  initDeleteVisits();
  initSharePreferences();
  initSaveButton();
  initSaveFolderButton();
  // The summary reel records chosen visits onto a canvas with species and time overlays.
  // Rendering takes the duration of the resulting sped-up video.
  initReelChoices();
  initReelOpen();
  initReelClose();
  // The reel retains the species and day used for its filename when created.
  initReelSave();
  initReelLogo();
  initReelCreation();
  initCameraRotationListeners();
  // «Acerca de» holds the version and the links to the release notes and the credits.
  initAbout();
  initMoreScreen();
  initMultivistaRibbon();
  // Fullscreen availability depends on platform support; iOS permits video fullscreen only.
  initFullScreenAvailability();
  initFullScreenControls();
  // The tour highlights real screen controls and explains each in a fixed-size card.
  initTourEntry();
  // The guided tour starts only on request.
  initWelcome();
  // Decide whether to show release notes before the first interaction and after the welcome has taken its place.
  initWhatsNewClose();
  // The prior update module has no touch reader on a mixed-version reload.
  initWhatsNewVersion(touchedDuringStartup?.());
  // Initializes installation hints and update handling.
  initInstallHint();
  // Uses the browser install prompt where supported.
  initInstallPrompt();
  initCleanUpdate();
  initUpdateRule();
  initStoragePersistence();
  function initApplicationData() {
    Promise.all([kvGet("save-folder"), readStoredVisits(loadStoredVisits)]).then(async ([folder, read]) => {
      if (read.needsMigration) {
        // A tab of an earlier version wrote old values after the marker. Convert them before the list holds any of
        // their Blobs, which WebKit invalidates when a record is written again, then read the converted values.
        await passStorage(false);
        [folder, read] = await Promise.all([kvGet("save-folder"), readStoredVisits(loadStoredVisits)]);
      }
      adoptSaveFolder(folder || null);
      mergeLoadedVisits(read.visits);
      setStoredVisitsRead("read");
      renderAutoSave();
      renderVisits();
      resolveVisitsLoad();
      // User controls and history do not wait for the detector. Only maintenance does.
      await startOrDeadline(automaticStart);
      if (IS_MULTIVISTA) loadUploadedIds();
      flushPendingIfAllowed();
      const rotations = repairOldRotations();
      setTimeout(() => rotations.then(checkStoredVideos, checkStoredVideos), 2000);
      if (IS_MULTIVISTA) scheduleInventory();
    });
  }
  if (!navigator.mediaDevices) showStatus("status.openTheAppFromHttpsToUseTheCamera");
  else renderCameraOptions();
  initLanguageButtons();
  initLanguageMenu();
  // Apply message identifiers before revealing the page to either language.
  function initLanguageStartup() {
    // Renders the page messages before revealing the app.
    changeLanguage(language, false);
    document.documentElement.classList.remove("is-untranslated");
    if (language !== "es") loadSpeciesNames();
    document.documentElement.dataset.started = "";
  }
  // Marks startup complete for the independent startup-watchdog script in index.html.
  initLanguageStartup();
  const startedAt = clockMs();
  // The first screen is drawn. What follows serves other screens or waits for storage and the home connection.
  initInstructionPolling();
  initLiveViewPolling();
  const migration = await storagePass;
  if (migration.left) log(`storage migration: ${migration.left} left for a later start (first: ${migration.error})`);
  const [joining, tools] = await connection;
  if (joining) {
    joining.initJoining(
      (stillPaired = () => true, source = "join", report) =>
        startAfterGuard(source, stillPaired, automaticStartInterrupted, startWatch, report),
      PAGE_VERSION,
      tools?.initPhoneTools(),
      (verification) => {
        holdJoinedCamera(verification);
        // A failed or superseded start also releases the pending work.
        const settled = () => {
          if (resumeWatch && !watching) dropResumeFlag();
          if (!DIRECT_HOME && IS_MULTIVISTA) scheduleInventory();
        };
        automaticStart = verification.then(settled, settled);
      },
      (state) => {
        if (watching || watchStartRunning) return;
        if (state === "finished") {
          if (["status.retryingComputer", "status.openingCamera"].includes(textIdOf($("status")))) showStatus("");
          return;
        }
        if (!IS_MULTIVISTA || automaticStartInterrupted()) return;
        if (state === "retrying") showStatus("status.retryingComputer");
        if (state === "checking") showStatus("status.openingCamera");
        if (state === "unreachable") showStatus("status.computerNotAnswering");
      },
      resumeWatch,
    );
  }
  // A finder cache of an earlier version moves during the storage pass, so the check for a chosen finder missing from
  // this device comes after it.
  initChosenFinderDownload();
  initApplicationData();
  if (counts) {
    const token = pairingToken();
    flagsReady.then((enabled) => {
      if (!enabled || !token || token !== pairingToken()) return;
      const first = firstHomeRequestAt === null ? "pending" : firstHomeRequestAt + " ms";
      const pass = passAt === undefined ? "unavailable" : storedAt - passAt + " ms";
      startupTiming(
        "start: started in " +
          startedAt +
          " ms · storage pass " +
          pass +
          " (" +
          counts.visits +
          " visits, " +
          counts.reads +
          " reads) · storage wait " +
          ((passAt ?? storedAt) - storageAt) +
          " ms · modules " +
          modulesAt +
          " ms · first request at " +
          first +
          " · mode multivista",
      );
    });
  }
  initOfflineRegion();
}
startApplication();
