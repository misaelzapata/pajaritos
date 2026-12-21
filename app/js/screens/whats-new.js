// The release notes dialog and its state.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { IS_MULTIVISTA, IS_COMPUTER_PAGE, IS_JOINING_DIRECTLY, IS_JOINING_LOCALLY, isPublicSite } from "../core/env.js";
import { PAGE_VERSION, compareVersions, releaseVersion, versionParts } from "../core/version.js";
import { language, t, technicalDetail } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { closeDialog, dialogStack, openDialog } from "../ui/dialogs.js";
const WHATS_NEW = [
  [
    150,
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
    149,
    [
      "whatsNew.appAtHome",
      "whatsNew.downloadsAndCountries",
      "whatsNew.noStuckScreens",
      "whatsNew.arrivalsFromStart",
      "whatsNew.opensAtOnce",
      "whatsNew.screenOffNoticeInStatus",
    ],
  ],
  [148, ["whatsNew.betterUsList", "whatsNew.japanese"]],
  [147, ["whatsNew.worldListAgain"]],
  [146, ["whatsNew.countries", "whatsNew.landscapeWatch"]],
  [145, ["whatsNew.cocoWorksAgain"]],
  [144, ["whatsNew.saferVisits", "whatsNew.cleanShares", "whatsNew.cameraOffWhenLeaving"]],
  [143, ["whatsNew.cameraHeader", "whatsNew.settingsOrder"]],
  [142, ["whatsNew.iphoneFinderFast"]],
  [141, ["whatsNew.alignedCamera"]],
  [140, ["whatsNew.fasterFinder"]],
  [139, ["whatsNew.posterFirst", "whatsNew.watchAllLive", "whatsNew.rightCounts"]],
  [138, ["whatsNew.quickArrivals", "whatsNew.steadyPages"]],
  [137, ["whatsNew.coolerPhone", "whatsNew.instantPages"]],
  [136, ["whatsNew.fasterStart", "whatsNew.lighterComputer"]],
  [135, ["whatsNew.simplerFilters", "whatsNew.liveKeepsGoing", "whatsNew.recordingRecovers"]],
  [134, ["whatsNew.photosAtOnce", "whatsNew.steadyScreens", "whatsNew.newerPhoneNote"]],
  [133, ["whatsNew.archiveFilters", "whatsNew.wholeYearVisits"]],
  [132, ["whatsNew.smallPhoneButtons", "whatsNew.homeComputerCounts"]],
  [131, ["whatsNew.newLook", "whatsNew.cameraHome", "whatsNew.visitCalendar", "whatsNew.settingsChoices", "whatsNew.activity"]],
  [
    130,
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
    129,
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
  [123, ["whatsNew.sharpestBirdPhoto"]],
  [122, ["whatsNew.aboutHasANewLook", "whatsNew.defaultBirdFinder"]],
  [121, ["whatsNew.soundIsOptional"]],
  [120, ["whatsNew.fasterFirstStartAndLessMemory"]],
  [119, ["whatsNew.gettingReadyToFindBirdsInVideos"]],
  [118, ["whatsNew.maintenanceUpdate"]],
  [117, ["whatsNew.moreVisitsGetNames"]],
  [116, ["whatsNew.fewerEmptyVisits"]],
  [
    115,
    [
      "whatsNew.originalLookIsBack",
      "whatsNew.poleIcon",
      "whatsNew.visitTrack",
      "whatsNew.speciesAlbumOfArgentina",
      "whatsNew.coversShowTheBird",
      "whatsNew.speciesCardInShortLines",
    ],
  ],
  [113, ["whatsNew.newWelcomeAndLook", "whatsNew.joinTheHomeComputerWithItsPermission", "whatsNew.codeIsFreeSoftware"]],
  [111, ["whatsNew.knowsTheYardBirdsBetter", "whatsNew.fastFinderFindsMoreBirds", "whatsNew.aboutAtTheEndOfSettings"]],
  [
    110,
    [
      "whatsNew.namesComeFromTheModelsOnly",
      "whatsNew.unsureVisitsOfferSpeciesSuggestions",
      "whatsNew.tunedChecksEveryVisit",
      "whatsNew.quietYardRecheckOnSlowPhones",
    ],
  ],
  [109, ["whatsNew.internalReorganisation"]],
  [108, ["visits.newVersionsInstallWholeAndWhenYouReNot"]],
  [107, ["whatsNew.inVisitsSelectLetsYouPickTheVisitsYou", "whatsNew.onAndroidWhileRecordingItLooksAtTheBird"]],
  [106, ["visits.visitsThatDonTLookLikeABirdAn", "visits.theFeedingSpotIsMarkedByDraggingFromAnywhere"]],
  [105, ["visits.fewerWrongNamesABirdThatDoesnTUsually"]],
  [104, ["visits.theBirdFinderThatComesWithTheAppIs"]],
  [103, ["visits.ifSavePhotoCanTSaveItSaysSo"]],
  [102, ["visits.onAndroidVideosAreSavedToTheGalleryAgain"]],
  [101, ["visits.saveSendsTheVideosAFewAtATime"]],
  [100, ["visits.ifTheShareMenuStaysBlankSaveWorksAgain"]],
  [99, ["visits.onIphoneSaveToPhotosNoLongerFreezesAnd"]],
  [98, ["visits.saveShareIsInstantAgain"]],
  [97, ["visits.onIphoneVisitVideosPlayAgainAndSaveProperly"]],
  [96, ["visits.itRecognizesSpeciesBetterInTheVideosEspeciallySmall"]],
  [95, ["visits.visitsWithoutASureSpeciesAreNowAllCalled"]],
  [94, ["visits.newTestBirdFinderInSettingsTunedTrainedBy"]],
  [93, ["visits.withoutAFeederAreaMarkedItNowLooksClosely"]],
  [92, ["visits.itNoLongerRecordsBreadCrumbsOrOtherStill"]],
  [91, ["visits.whenThereIsMoreThanOneItNowSays"]],
  [90, ["visits.multivistaCanNowChooseEachPhoneSBirdFinder"]],
  [89, ["whatsNew.onAndroidTheAppNamesTheSpeciesOfMany"]],
  [88, ["whatsNew.newInSettingsMoreSettingsATestFeatureOff"]],
  [
    87,
    [
      "whatsNew.onAndroidLookingForBirdsNoLongerHoldsUp",
      "whatsNew.inHighlightsYouCanChooseOneOrSeveralSpecies",
      "whatsNew.itNoLongerRecordsEmptyVideosWhenAtDusk",
    ],
  ],
  [86, ["visits.visitsWithoutASpeciesAlsoSayRoughlyHowFar"]],
  [85, ["whatsNew.onAndroidVideosNoLongerSkipWhileRecording"]],
  [
    84,
    [
      "whatsNew.onAndroidVideosNoLongerStutterOrFreezeWhen",
      "whatsNew.whenItDoesnTKnowWhichBirdItIs",
      "whatsNew.itNoLongerMistakesThingsInTheYardFor",
      "whatsNew.liveViewLoadsQuicklyInSafari",
    ],
  ],
  [83, ["whatsNew.onSomePhonesVisitsCameOutWithoutASpecies"]],
  [82, ["whatsNew.onIphoneSharperPhotosIsOffByDefaultAgain"]],
  [
    81,
    [
      "whatsNew.theAppNowSpeaksEnglishTooChooseTheLanguage",
      "whatsNew.videosCatchTheBirdSArrivalBetterAndUpdates",
      "whatsNew.visitPhotosCanComeOutSharperSettingsSharperPhotos",
    ],
  ],
  [80, ["whatsNew.newInSettingsDonTRecordPetsItStarts"]],
  [
    79,
    [
      "whatsNew.petsNoLongerStopRecordingOnlyPeopleDoAnd",
      "whatsNew.aDownloadedVideoNoLongerCountsAsSavedWithout",
      "whatsNew.aDeletedVisitCanTComeBackAnymore",
    ],
  ],
  [78, ["whatsNew.ifAVisitHasMoreThanOneSpeciesIt"]],
  [77, ["whatsNew.followsTheBirdBetterWhileRecordingIfItLoses"]],
  [76, ["whatsNew.videosStartAFewSecondsBeforeTheBirdArrives"]],
  [75, ["whatsNew.newInSettingsThemeToPickLightOrDark", "whatsNew.theStatisticsChartsShowHowManyVisitsEachBar"]],
  [74, ["whatsNew.multivistaGetsEveryPhotoOfEachVisitNotJust"]],
  [73, ["whatsNew.newInSettingsUpdateTheAppInCaseThe"]],
  [70, ["whatsNew.eachVisitKeepsSeveralPhotosAndPicksTheBest"]],
  [69, ["whatsNew.inPhotoEachBirdNowShowsHowBigIt"]],
  [67, ["whatsNew.aVideoYouSharedOnWhatsappForExampleNo"]],
  [64, ["whatsNew.sharperPhotosIfYourCameraCanTurnItOn"]],
  [63, ["whatsNew.ifTheIphoneTurnsThePictureByItselfIt"]],
  [61, ["whatsNew.newInSettingsBirdFinderYouCanDownloadA"]],
  [
    43,
    [
      "whatsNew.watchRenamed",
      "whatsNew.moreContrastAndBiggerButtonsEasierToTap",
      "whatsNew.newInSettingsCreditsAndLicensesWithEveryoneWho",
    ],
  ],
  [37, ["whatsNew.eachVisitSPhotoIsTheMomentWithThe"]],
  [31, ["whatsNew.actionPhotosAreBackIfTheBirdWasSeen"]],
  [30, ["whatsNew.fewerLostVisitsIfTheBirdFinderMistakesThe"]],
  [28, ["whatsNew.betterAtNamingTheMostCommonBirdsTheSparrow"]],
  [26, ["whatsNew.ifYouMarkedWhereTheyEatItNowOnly"]],
  [23, ["whatsNew.videosAreSavedAndSharedWithoutLocationOrAny"]],
  [21, ["whatsNew.newInSettingsSlowMotionIfYourCameraCan", "whatsNew.everyVideoHasPlaySlowToSeeThemTake"]],
  [20, ["whatsNew.newVideosTakeAbout4TimesLessSpaceOn"]],
  [19, ["whatsNew.iphonesNowAlsoRecognizeBirdsOfArgentina"]],
  [17, ["whatsNew.ifTheAppMistakesSomethingForAPersonA"]],
  [16, ["whatsNew.theAppUpdatesItselfWhenYouReNotUsing"]],
  [15, ["whatsNew.inSettingsWillThisDeviceWorkTestsWhetherYour"]],
  [
    14,
    ["whatsNew.onSmallScreensEverythingFitsWithoutScrolling", "whatsNew.fullScreenOnAndroidAndComputersTheButtonAt"],
  ],
  [13, ["whatsNew.statisticsInSettingsHowManyVisitsWhichSpeciesAnd", "whatsNew.eachVisitSaysRoughlyHowFarAwayTheBird"]],
  [12, ["whatsNew.newHowItWorksTourOnTheRealScreen", "whatsNew.newDrawings"]],
  [11, ["whatsNew.betterAtFindingSmallAndFarawayBirds", "whatsNew.ifYouTurnThePhoneItRemembersWhereThey"]],
  [10, ["whatsNew.ifTwoSpeciesComeInOneVisitTheVideo", "whatsNew.itLetsYouKnowIfThePhoneRunsOut"]],
];
// Before v149, any open tab could write the version of a newly downloaded worker. Only this page
// knows which notes it can display. Keep a starting point separate from the last dialog actually shown.
// Notes are keyed by release. A revision adds lines to its release's entry, so both markers hold a build name
// and a newer build of the same release shows that entry once more.
const NOTES_KEY = "pajaritos-release-notes";
function notesAfter(current) {
  try {
    const seen = localStorage.getItem("pajaritos-seen-version"),
      shown = localStorage.getItem(NOTES_KEY);
    if (compareVersions(seen, PAGE_VERSION) > 0 || compareVersions(shown, PAGE_VERSION) > 0) return 0;
    let [last] = versionParts(shown);
    if (!last) {
      // A fresh install starts here. A legacy tab that jumped ahead can only tell us about this release.
      const [seenRelease] = versionParts(seen);
      last = seenRelease ? Math.min(seenRelease, current - 1) : current;
      localStorage.setItem(NOTES_KEY, seenRelease ? "from:v" + last : "from:" + PAGE_VERSION);
    } else if (compareVersions(shown, PAGE_VERSION) < 0) last = Math.min(last, current - 1);
    if (compareVersions(seen, PAGE_VERSION) < 0) localStorage.setItem("pajaritos-seen-version", PAGE_VERSION);
    return last;
  } catch (error) {
    return 0;
  }
}
// The current release's entry was read on this build. An older entry names its release alone.
function rememberNotes(release) {
  try {
    const shown = localStorage.getItem(NOTES_KEY);
    const build = release === versionParts(PAGE_VERSION)[0] ? PAGE_VERSION : "v" + release;
    if (shown !== build && compareVersions(shown, build) <= 0) localStorage.setItem(NOTES_KEY, build);
  } catch (error) {}
}
// Selects versions in (fromVersion, throughVersion].
function showWhatsNew(fromVersion, throughVersion, limit = Infinity) {
  // Only Spanish readers saw the change to the watch label.
  const publicSite = isPublicSite();
  const releaseNotices = WHATS_NEW.filter(
    ([releaseVersion]) => releaseVersion > fromVersion && releaseVersion <= throughVersion,
  )
    .map(([releaseVersion, notices]) => [
      releaseVersion,
      notices.filter(
        (notice) =>
          (language === "es" || notice !== "whatsNew.watchRenamed") &&
          (publicSite || !["whatsNew.publicMoreTab", "whatsNew.publicMultivista"].includes(notice)),
      ),
    ])
    .filter(([, notices]) => notices.length)
    .slice(0, limit);
  if (!releaseNotices.length) return false;
  $("whats-new-list").innerHTML = releaseNotices
    .map(([releaseVersion, notices]) => {
      const items = notices.map((notice) => `<li>${t(notice)}</li>`).join("");
      if (language === "ja") return items;
      return `<li><b>${t("settings.version2", { n: releaseVersion })}</b><ul>${items}</ul></li>`;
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
  const [current] = versionParts(PAGE_VERSION);
  $("whats-new-open").onclick = () => showWhatsNew(0, current, 3);
  if (!current) return;
  showText(RUNTIME_DOM_NAMES.appVersion, "settings.version", { v: technicalDetail(releaseVersion()) });
  const last = notesAfter(current);
  // Never cover the camera, a connection, or another dialog. The next public visit can still show the notes.
  if (IS_MULTIVISTA || IS_COMPUTER_PAGE || IS_JOINING_DIRECTLY || IS_JOINING_LOCALLY) return;
  if (dialogStack.length || document.hidden || touchedDuringStartup) return;
  if (last && last < current) showWhatsNew(last, current);
}
