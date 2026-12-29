// The release notes dialog and its state.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { IS_MULTIVISTA, IS_COMPUTER_PAGE, IS_JOINING_DIRECTLY, IS_JOINING_LOCALLY, isPublicSite } from "../core/env.js";
import {
  PAGE_VERSION,
  compareReleases,
  compareVersions,
  parseVersion,
  releaseBuild,
  releaseOf,
  releaseVersion,
  shownRelease,
} from "../core/version.js";
import { language, t, technicalDetail } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { closeDialog, dialogStack, openDialog } from "../ui/dialogs.js";
// Entries are keyed by release (core/version-name.js), newest first: "1.0" for the second numbering, whose
// candidates and patches add lines to it, "v150" for the first, whose revisions did the same.
const WHATS_NEW = [
  [
    "1.0",
    [
      "whatsNew.firstReleaseCandidate",
      "whatsNew.macMenuWindow",
      "whatsNew.brazil",
      "whatsNew.china",
      "whatsNew.southwestEurope",
      "whatsNew.oneBirdOneName",
      "whatsNew.recordsWithoutSound",
      "whatsNew.multivistaWithoutInternet",
      "whatsNew.quietEmptyFeeder",
      "whatsNew.safariUpdateNotice",
    ],
  ],
  [
    "v150",
    [
      "whatsNew.australiaAndNorthwestEurope",
      "whatsNew.androidRecordsWhileChecking",
      "whatsNew.iphoneStaysCool",
      "whatsNew.betterJapanAndUkRecognition",
      "whatsNew.betterUsRecognition",
      "whatsNew.portuguese",
    ],
  ],
  [
    "v149",
    [
      "whatsNew.appAtHome",
      "whatsNew.downloadsAndCountries",
      "whatsNew.noStuckScreens",
      "whatsNew.arrivalsFromStart",
      "whatsNew.opensAtOnce",
      "whatsNew.screenOffNoticeInStatus",
    ],
  ],
  ["v148", ["whatsNew.betterUsList", "whatsNew.japanese"]],
  ["v147", ["whatsNew.worldListAgain"]],
  ["v146", ["whatsNew.countries", "whatsNew.landscapeWatch"]],
  ["v145", ["whatsNew.cocoWorksAgain"]],
  ["v144", ["whatsNew.saferVisits", "whatsNew.cleanShares", "whatsNew.cameraOffWhenLeaving"]],
  ["v143", ["whatsNew.cameraHeader", "whatsNew.settingsOrder"]],
  ["v142", ["whatsNew.iphoneFinderFast"]],
  ["v141", ["whatsNew.alignedCamera"]],
  ["v140", ["whatsNew.fasterFinder"]],
  ["v139", ["whatsNew.posterFirst", "whatsNew.watchAllLive", "whatsNew.rightCounts"]],
  ["v138", ["whatsNew.quickArrivals", "whatsNew.steadyPages"]],
  ["v137", ["whatsNew.coolerPhone", "whatsNew.instantPages"]],
  ["v136", ["whatsNew.fasterStart", "whatsNew.lighterComputer"]],
  ["v135", ["whatsNew.simplerFilters", "whatsNew.liveKeepsGoing", "whatsNew.recordingRecovers"]],
  ["v134", ["whatsNew.photosAtOnce", "whatsNew.steadyScreens", "whatsNew.newerPhoneNote"]],
  ["v133", ["whatsNew.archiveFilters", "whatsNew.wholeYearVisits"]],
  ["v132", ["whatsNew.smallPhoneButtons", "whatsNew.homeComputerCounts"]],
  ["v131", ["whatsNew.newLook", "whatsNew.cameraHome", "whatsNew.visitCalendar", "whatsNew.settingsChoices", "whatsNew.activity"]],
  [
    "v130",
    [
      "whatsNew.multivistaStyles",
      "whatsNew.multivistaBackdrop",
      "whatsNew.multivistaEnglish",
      "whatsNew.multivistaSections",
      "whatsNew.multivistaTodaysBest",
      "whatsNew.multivistaVisitPage",
      "whatsNew.multivistaDates",
      "whatsNew.multivistaTidyLayout",
      "whatsNew.onlyTheName",
      "whatsNew.multivistaLooksAgain",
      "whatsNew.sharperPhotosGiveWay",
      "whatsNew.watchStartsBeforeSpeciesNaming",
      "whatsNew.worldSpeciesOnDemand",
      "whatsNew.speciesUpdates",
    ],
  ],
  [
    "v129",
    [
      "whatsNew.betterBirdRecognition",
      "whatsNew.publicMultivista",
      "whatsNew.directConnection",
      "whatsNew.watchSoundToggle",
      "whatsNew.photoShowsEveryBird",
      "whatsNew.sureInWords",
      "whatsNew.calmerRecheckOnSlowPhones",
      "whatsNew.publicMoreTab",
    ],
  ],
  ["v123", ["whatsNew.sharpestBirdPhoto"]],
  ["v122", ["whatsNew.aboutHasANewLook", "whatsNew.defaultBirdFinder"]],
  ["v121", ["whatsNew.soundIsOptional"]],
  ["v120", ["whatsNew.fasterFirstStartAndLessMemory"]],
  ["v119", ["whatsNew.gettingReadyToFindBirdsInVideos"]],
  ["v118", ["whatsNew.maintenanceUpdate"]],
  ["v117", ["whatsNew.moreVisitsGetNames"]],
  ["v116", ["whatsNew.fewerEmptyVisits"]],
  [
    "v115",
    [
      "whatsNew.originalLookIsBack",
      "whatsNew.poleIcon",
      "whatsNew.visitTrack",
      "whatsNew.speciesAlbumOfArgentina",
      "whatsNew.coversShowTheBird",
      "whatsNew.speciesCardInShortLines",
    ],
  ],
  ["v113", ["whatsNew.newWelcomeAndLook", "whatsNew.joinTheHomeComputerWithItsPermission", "whatsNew.codeIsFreeSoftware"]],
  ["v111", ["whatsNew.knowsTheYardBirdsBetter", "whatsNew.fastFinderFindsMoreBirds", "whatsNew.aboutAtTheEndOfSettings"]],
  [
    "v110",
    [
      "whatsNew.namesComeFromTheModelsOnly",
      "whatsNew.unsureVisitsOfferSpeciesSuggestions",
      "whatsNew.tunedChecksEveryVisit",
      "whatsNew.quietYardRecheckOnSlowPhones",
    ],
  ],
  ["v109", ["whatsNew.internalReorganisation"]],
  ["v108", ["visits.newVersionsInstallWholeAndWhenYouReNot"]],
  ["v107", ["whatsNew.inVisitsSelectLetsYouPickTheVisitsYou", "whatsNew.onAndroidWhileRecordingItLooksAtTheBird"]],
  ["v106", ["visits.visitsThatDonTLookLikeABirdAn", "visits.theFeedingSpotIsMarkedByDraggingFromAnywhere"]],
  ["v105", ["visits.fewerWrongNamesABirdThatDoesnTUsually"]],
  ["v104", ["visits.theBirdFinderThatComesWithTheAppIs"]],
  ["v103", ["visits.ifSavePhotoCanTSaveItSaysSo"]],
  ["v102", ["visits.onAndroidVideosAreSavedToTheGalleryAgain"]],
  ["v101", ["visits.saveSendsTheVideosAFewAtATime"]],
  ["v100", ["visits.ifTheShareMenuStaysBlankSaveWorksAgain"]],
  ["v99", ["visits.onIphoneSaveToPhotosNoLongerFreezesAnd"]],
  ["v98", ["visits.saveShareIsInstantAgain"]],
  ["v97", ["visits.onIphoneVisitVideosPlayAgainAndSaveProperly"]],
  ["v96", ["visits.itRecognizesSpeciesBetterInTheVideosEspeciallySmall"]],
  ["v95", ["visits.visitsWithoutASureSpeciesAreNowAllCalled"]],
  ["v94", ["visits.newTestBirdFinderInSettingsTunedTrainedBy"]],
  ["v93", ["visits.withoutAFeederAreaMarkedItNowLooksClosely"]],
  ["v92", ["visits.itNoLongerRecordsBreadCrumbsOrOtherStill"]],
  ["v91", ["visits.whenThereIsMoreThanOneItNowSays"]],
  ["v90", ["visits.multivistaCanNowChooseEachPhoneSBirdFinder"]],
  ["v89", ["whatsNew.onAndroidTheAppNamesTheSpeciesOfMany"]],
  ["v88", ["whatsNew.newInSettingsMoreSettingsATestFeatureOff"]],
  [
    "v87",
    [
      "whatsNew.onAndroidLookingForBirdsNoLongerHoldsUp",
      "whatsNew.inHighlightsYouCanChooseOneOrSeveralSpecies",
      "whatsNew.itNoLongerRecordsEmptyVideosWhenAtDusk",
    ],
  ],
  ["v86", ["visits.visitsWithoutASpeciesAlsoSayRoughlyHowFar"]],
  ["v85", ["whatsNew.onAndroidVideosNoLongerSkipWhileRecording"]],
  [
    "v84",
    [
      "whatsNew.onAndroidVideosNoLongerStutterOrFreezeWhen",
      "whatsNew.whenItDoesnTKnowWhichBirdItIs",
      "whatsNew.itNoLongerMistakesThingsInTheYardFor",
      "whatsNew.liveViewLoadsQuicklyInSafari",
    ],
  ],
  ["v83", ["whatsNew.onSomePhonesVisitsCameOutWithoutASpecies"]],
  ["v82", ["whatsNew.onIphoneSharperPhotosIsOffByDefaultAgain"]],
  [
    "v81",
    [
      "whatsNew.theAppNowSpeaksEnglishTooChooseTheLanguage",
      "whatsNew.videosCatchTheBirdSArrivalBetterAndUpdates",
      "whatsNew.visitPhotosCanComeOutSharperSettingsSharperPhotos",
    ],
  ],
  ["v80", ["whatsNew.newInSettingsDonTRecordPetsItStarts"]],
  [
    "v79",
    [
      "whatsNew.petsNoLongerStopRecordingOnlyPeopleDoAnd",
      "whatsNew.aDownloadedVideoNoLongerCountsAsSavedWithout",
      "whatsNew.aDeletedVisitCanTComeBackAnymore",
    ],
  ],
  ["v78", ["whatsNew.ifAVisitHasMoreThanOneSpeciesIt"]],
  ["v77", ["whatsNew.followsTheBirdBetterWhileRecordingIfItLoses"]],
  ["v76", ["whatsNew.videosStartAFewSecondsBeforeTheBirdArrives"]],
  ["v75", ["whatsNew.newInSettingsThemeToPickLightOrDark", "whatsNew.theStatisticsChartsShowHowManyVisitsEachBar"]],
  ["v74", ["whatsNew.multivistaGetsEveryPhotoOfEachVisitNotJust"]],
  ["v73", ["whatsNew.newInSettingsUpdateTheAppInCaseThe"]],
  ["v70", ["whatsNew.eachVisitKeepsSeveralPhotosAndPicksTheBest"]],
  ["v69", ["whatsNew.inPhotoEachBirdNowShowsHowBigIt"]],
  ["v67", ["whatsNew.aVideoYouSharedOnWhatsappForExampleNo"]],
  ["v64", ["whatsNew.sharperPhotosIfYourCameraCanTurnItOn"]],
  ["v63", ["whatsNew.ifTheIphoneTurnsThePictureByItselfIt"]],
  ["v61", ["whatsNew.newInSettingsBirdFinderYouCanDownloadA"]],
  [
    "v43",
    [
      "whatsNew.watchRenamed",
      "whatsNew.moreContrastAndBiggerButtonsEasierToTap",
      "whatsNew.newInSettingsCreditsAndLicensesWithEveryoneWho",
    ],
  ],
  ["v37", ["whatsNew.eachVisitSPhotoIsTheMomentWithThe"]],
  ["v31", ["whatsNew.actionPhotosAreBackIfTheBirdWasSeen"]],
  ["v30", ["whatsNew.fewerLostVisitsIfTheBirdFinderMistakesThe"]],
  ["v28", ["whatsNew.betterAtNamingTheMostCommonBirdsTheSparrow"]],
  ["v26", ["whatsNew.ifYouMarkedWhereTheyEatItNowOnly"]],
  ["v23", ["whatsNew.videosAreSavedAndSharedWithoutLocationOrAny"]],
  ["v21", ["whatsNew.newInSettingsSlowMotionIfYourCameraCan", "whatsNew.everyVideoHasPlaySlowToSeeThemTake"]],
  ["v20", ["whatsNew.newVideosTakeAbout4TimesLessSpaceOn"]],
  ["v19", ["whatsNew.iphonesNowAlsoRecognizeBirdsOfArgentina"]],
  ["v17", ["whatsNew.ifTheAppMistakesSomethingForAPersonA"]],
  ["v16", ["whatsNew.theAppUpdatesItselfWhenYouReNotUsing"]],
  ["v15", ["whatsNew.inSettingsWillThisDeviceWorkTestsWhetherYour"]],
  [
    "v14",
    ["whatsNew.onSmallScreensEverythingFitsWithoutScrolling", "whatsNew.fullScreenOnAndroidAndComputersTheButtonAt"],
  ],
  ["v13", ["whatsNew.statisticsInSettingsHowManyVisitsWhichSpeciesAnd", "whatsNew.eachVisitSaysRoughlyHowFarAwayTheBird"]],
  ["v12", ["whatsNew.newHowItWorksTourOnTheRealScreen", "whatsNew.newDrawings"]],
  ["v11", ["whatsNew.betterAtFindingSmallAndFarawayBirds", "whatsNew.ifYouTurnThePhoneItRemembersWhereThey"]],
  ["v10", ["whatsNew.ifTwoSpeciesComeInOneVisitTheVideo", "whatsNew.itLetsYouKnowIfThePhoneRunsOut"]],
];
// Lines that only the public site has.
const PUBLIC_NOTES = ["whatsNew.publicMoreTab", "whatsNew.publicMultivista"];
// Before v149, any open tab could write the version of a newly downloaded worker. Only this page knows which notes it
// can display. Keep a starting point (the build the person last ran) separate from the last notes actually shown; both
// markers hold a build name, so a newer build of the same release shows that release's entry once more.
// The second numbering keeps its markers under keys of its own: a page of the first numbering still open in another tab
// reads v1.0.0-rc.1 as v1, and would roll a shared marker back and list every entry since v1.
const SEEN_KEY = "pajaritos-seen-build",
  NOTES_KEY = "pajaritos-notes-build",
  FIRST_NUMBERING_SEEN_KEY = "pajaritos-seen-version",
  FIRST_NUMBERING_NOTES_KEY = "pajaritos-release-notes";
const pageRelease = () => releaseOf(PAGE_VERSION);
const storedBuild = (key, firstNumberingKey) => {
  const marker = localStorage.getItem(key) ?? localStorage.getItem(firstNumberingKey);
  return parseVersion(marker) ? marker : null;
};
// The marker of the last notes read, or null when this page shows none: a first installation starts at this build,
// and a marker of a newer build means an older tab.
function notesMarker() {
  try {
    const seen = storedBuild(SEEN_KEY, FIRST_NUMBERING_SEEN_KEY),
      shown = storedBuild(NOTES_KEY, FIRST_NUMBERING_NOTES_KEY);
    if (compareVersions(seen, PAGE_VERSION) > 0 || compareVersions(shown, PAGE_VERSION) > 0) return null;
    let marker = shown;
    if (!marker) {
      // A first installation starts at this build. A legacy tab that jumped ahead may have written this release
      // already, so it can only tell us about this release: the marker then names the release before it.
      const earlier = WHATS_NEW.find(([release]) => compareReleases(release, pageRelease()) < 0)?.[0];
      const start = !seen
        ? PAGE_VERSION
        : compareReleases(releaseOf(seen), pageRelease()) < 0 || !earlier
          ? seen
          : releaseBuild(earlier);
      marker = "from:" + start;
      localStorage.setItem(NOTES_KEY, marker);
    }
    if (compareVersions(seen, PAGE_VERSION) < 0) localStorage.setItem(SEEN_KEY, PAGE_VERSION);
    return marker;
  } catch (error) {
    return null;
  }
}
// The entries after `marker`: every release newer than the marker's, and this release's again when this build is newer
// than the marker. Releases newer than this page's never show.
function entriesAfter(marker) {
  const markerRelease = releaseOf(marker);
  return WHATS_NEW.filter(
    ([release]) =>
      compareReleases(release, pageRelease()) <= 0 &&
      (compareReleases(release, markerRelease) > 0 ||
        (release === pageRelease() && compareVersions(marker, PAGE_VERSION) < 0)),
  );
}
// The current release's entry was read on this build. An older entry is marked by a build of its release.
function rememberNotes(release) {
  try {
    const shown = localStorage.getItem(NOTES_KEY);
    const build = release === pageRelease() ? PAGE_VERSION : releaseBuild(release);
    if (shown !== build && compareVersions(shown, build) <= 0) localStorage.setItem(NOTES_KEY, build);
  } catch (error) {}
}
function showWhatsNew(entries, limit = Infinity) {
  // Only Spanish readers saw the change to the watch label.
  const publicSite = isPublicSite();
  const releaseNotices = entries
    .map(([release, notices]) => [
      release,
      notices.filter(
        (notice) =>
          (language === "es" || notice !== "whatsNew.watchRenamed") &&
          (publicSite || !PUBLIC_NOTES.includes(notice)),
      ),
    ])
    .filter(([, notices]) => notices.length)
    .slice(0, limit);
  if (!releaseNotices.length) return false;
  $("whats-new-list").innerHTML = releaseNotices
    .map(([release, notices]) => {
      const items = notices.map((notice) => `<li>${t(notice)}</li>`).join("");
      if (language === "ja") return items;
      return `<li><b>${t("settings.version2", { n: shownRelease(release) })}</b><ul>${items}</ul></li>`;
    })
    .join("");
  openDialog("whats-new-dialog", "whats-new-ok");
  rememberNotes(releaseNotices[0][0]);
  return true;
}
export function initWhatsNewClose() {
  $("whats-new-ok").onclick = () => closeDialog("whats-new-dialog");
}
// The page version is already known. A network check could finish after a touch or point at an uninstalled update.
export function initWhatsNewVersion(touchedDuringStartup = false) {
  $("whats-new-open").onclick = () =>
    showWhatsNew(
      WHATS_NEW.filter(([release]) => compareReleases(release, pageRelease()) <= 0),
      3,
    );
  if (!pageRelease()) return;
  showText(RUNTIME_DOM_NAMES.appVersion, "settings.version", { v: technicalDetail(releaseVersion()) });
  const marker = notesMarker();
  // Never cover the camera, a connection, or another dialog. The next public visit can still show the notes.
  if (IS_MULTIVISTA || IS_COMPUTER_PAGE || IS_JOINING_DIRECTLY || IS_JOINING_LOCALLY) return;
  if (dialogStack.length || document.hidden || touchedDuringStartup) return;
  if (marker) showWhatsNew(entriesAfter(marker));
}
