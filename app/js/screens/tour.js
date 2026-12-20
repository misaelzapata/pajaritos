// The guided introduction and its steps.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { t } from "../i18n/i18n.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { showTab } from "../ui/tabs.js";
const TOUR_STEPS = [
  {
    element: RUNTIME_DOM_NAMES.tourCameraView,
    messageKey: "welcome.pointTheCameraWhereTheBirdsEatAFeeder",
  },
  {
    element: RUNTIME_DOM_NAMES.tourZoneToggle,
    messageKey: "welcome.optionalMarkWithYourFingerWhereTheyEatThat",
  },
  {
    element: RUNTIME_DOM_NAMES.tourWatchToggle,
    messageKey: "welcome.tapStartWatchingAndLeaveTheDeviceStillAnd",
  },
  {
    element: RUNTIME_DOM_NAMES.tourTabVisits,
    messageKey: "welcome.visitsKeepsTheVideosAndPhotosOfEachBird",
  },
  {
    element: RUNTIME_DOM_NAMES.tourTabIdentify,
    messageKey: "welcome.sawABirdSomewhereElseInPhotoYouTake",
  },
  {
    element: null,
    messageKey: "welcome.ifAPersonShowsUpItDoesnTRecord",
  },
];
let tourStep = 0;
let tourFrame;
export function renderTourStep() {
  const currentStep = TOUR_STEPS[tourStep],
    spotlight = $("tour-spotlight"),
    tourCard = $("tour-card");
  $("tour-step").textContent = t("welcome.stepOf", { n: tourStep + 1, total: TOUR_STEPS.length });
  $("tour-text").textContent = t(currentStep.messageKey);
  $("tour-languages").hidden = tourStep > 0;
  $("tour-art").hidden = !currentStep.art;
  $("tour-art").innerHTML = currentStep.art ? `<img src="img/${currentStep.art}.svg" alt="">` : "";
  $("tour-back").disabled = tourStep === 0;
  $("tour-next").textContent = t(tourStep < TOUR_STEPS.length - 1 ? "welcome.next" : "status.allSet");
  const targetElement = currentStep.element && document.querySelector(currentStep.element),
    marginPx = 12,
    paddingPx = 8;
  cancelAnimationFrame(tourFrame);
  if (targetElement)
    targetElement.scrollIntoView({
      block: tourStep === 0 && innerWidth < innerHeight ? "start" : "center",
      inline: "center",
      behavior: "instant",
    });
  tourFrame = requestAnimationFrame(() => {
    if ($("tour").hidden) return;
    tourCard.style.removeProperty("--tour-width");
    tourCard.style.removeProperty("--tour-height");
    $("tour-text").scrollTop = 0;
    const targetBounds = targetElement && targetElement.getBoundingClientRect();
    if (targetBounds?.width) {
      // Keep buttons visible even on a small phone, where a fixed-height card can hide the active control.
      const away = 2 * marginPx + paddingPx;
      const verticalRoom = Math.max(innerHeight - targetBounds.bottom, targetBounds.top) - away;
      const sideRoom = Math.max(innerWidth - targetBounds.right, targetBounds.left) - away;
      if (verticalRoom < tourCard.offsetHeight && sideRoom < tourCard.offsetWidth) {
        if (innerWidth > innerHeight && sideRoom >= 206)
          tourCard.style.setProperty("--tour-width", Math.floor(sideRoom) + "px");
        else if (verticalRoom >= 182) tourCard.style.setProperty("--tour-height", Math.floor(verticalRoom) + "px");
      }
    }
    const cardWidthPx = tourCard.offsetWidth,
      cardHeightPx = tourCard.offsetHeight,
      viewportWidthPx = innerWidth,
      viewportHeightPx = innerHeight;
    // Without a target, centers the card and leaves the page unhighlighted.
    if (!targetBounds || !targetBounds.width) {
      spotlight.classList.add("confidence-none");
      Object.assign(spotlight.style, {
        left: viewportWidthPx / 2 + "px",
        top: viewportHeightPx / 2 + "px",
        width: "0px",
        height: "0px",
      });
      Object.assign(tourCard.style, {
        left: (viewportWidthPx - cardWidthPx) / 2 + "px",
        top: (viewportHeightPx - cardHeightPx) / 2 + "px",
      });
      return;
    }
    spotlight.classList.remove("confidence-none");
    Object.assign(spotlight.style, {
      left: targetBounds.left - paddingPx + "px",
      top: targetBounds.top - paddingPx + "px",
      width: targetBounds.width + 2 * paddingPx + "px",
      height: targetBounds.height + 2 * paddingPx + "px",
    });
    // Places the card below, above or beside the target when space permits, otherwise at the bottom.
    const clampLeft = (candidateLeftPx) =>
        Math.min(Math.max(marginPx, candidateLeftPx), viewportWidthPx - cardWidthPx - marginPx),
      clampTop = (candidateTopPx) =>
        Math.min(Math.max(marginPx, candidateTopPx), viewportHeightPx - cardHeightPx - marginPx);
    let leftPx = clampLeft(targetBounds.left + targetBounds.width / 2 - cardWidthPx / 2),
      topPx;
    if (targetBounds.bottom + paddingPx + marginPx + cardHeightPx <= viewportHeightPx)
      topPx = targetBounds.bottom + paddingPx + marginPx;
    else if (targetBounds.top - paddingPx - marginPx - cardHeightPx >= 0)
      topPx = targetBounds.top - paddingPx - marginPx - cardHeightPx;
    else if (targetBounds.right + paddingPx + marginPx + cardWidthPx <= viewportWidthPx) {
      leftPx = targetBounds.right + paddingPx + marginPx;
      topPx = clampTop(targetBounds.top + targetBounds.height / 2 - cardHeightPx / 2);
    } else if (targetBounds.left - paddingPx - marginPx - cardWidthPx >= 0) {
      leftPx = targetBounds.left - paddingPx - marginPx - cardWidthPx;
      topPx = clampTop(targetBounds.top + targetBounds.height / 2 - cardHeightPx / 2);
    } else
      topPx =
        targetBounds.top > viewportHeightPx - targetBounds.bottom
          ? marginPx
          : viewportHeightPx - cardHeightPx - marginPx;
    topPx = clampTop(topPx);
    Object.assign(tourCard.style, { left: leftPx + "px", top: topPx + "px" });
  });
}
// «¿Cómo se usa?»: it runs only when asked for, from that button in the header or on the welcome.
export function openTour() {
  showTab("watch");
  tourStep = 0;
  openDialog("tour", "tour-next");
  renderTourStep();
}
export function closeTour() {
  cancelAnimationFrame(tourFrame);
  closeDialog("tour");
  try {
    localStorage.setItem("pajaritos-tour", "1");
  } catch (error) {}
}
export function initTourControls() {
  $("tour-next").onclick = () => {
    if (tourStep < TOUR_STEPS.length - 1) {
      tourStep++;
      renderTourStep();
    } else closeTour();
  };
  $("tour-back").onclick = () => {
    if (tourStep > 0) {
      tourStep--;
      renderTourStep();
    }
  };
  $("tour-skip").onclick = closeTour;
  addEventListener("resize", () => {
    if (!$("tour").hidden) renderTourStep();
  });
}
