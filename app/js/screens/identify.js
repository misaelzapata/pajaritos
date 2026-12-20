// Photo identification controls and results.
// The «Foto» tab reads the photo at a bounded size, finds its birds and names them, and shows the photo with a square
// and a name on each bird; tapping a square shows that bird's card. A line under the photo says what it is doing
// while it works. When it finds no bird, the person may try the whole photo or mark the bird with a square.
import { msg, t } from "../i18n/i18n.js";
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { showText } from "../i18n/text-bindings.js";
import { squareAround } from "../camera/frame.js";
import { classifyRegion } from "../species/classify.js";
import { loadReferencePhotos } from "../species/reference-photos.js";
import { ensureModelsForPhoto } from "../finder/finder.js";
import { photoFinder } from "../finder/photo-finder.js";
import { closerLookTileSide, findBirdsInPhoto } from "../detection/photo-look.js";
import { readPhoto } from "../identify/photo-reader.js";
import { birdAt, birdsToShow, squareName } from "../identify/photo-birds.js";
import { canvasPoint, drawPhoto } from "../identify/photo-view.js";
import { markSquare } from "../identify/mark-square.js";
import { birdsInRegion } from "../identify/region-look.js";
import { speciesCard, speciesNameAt } from "./species-card.js";
import { initPhotoExamples } from "./photo-examples.js";
import { closeIdentifyCamera, initIdentifyCamera } from "./identify-camera.js";

// A tap this many screen pixels outside a square still means it.
const TAP_MARGIN_CSS_PX = 22;

// The photo on screen: { photo: what readPhoto gave, birds: [{ x, y, w, h, predictions, isMarked }] in the work
// copy's pixels, selected: the bird whose card shows }, or null.
let shown = null,
  marking = null;
// Only the latest photo may update the screen; each asynchronous step checks its run.
let identifyRun = 0;

function showStatus(messageId, values, isWorking = false) {
  showText(RUNTIME_DOM_NAMES.identifyStatus, messageId, values);
  $("identify-status").classList.toggle("is-working", isWorking);
}

function birdLabel(bird) {
  const name = squareName(bird.predictions);
  if (!name) return "?";
  return name.isSure ? speciesNameAt(name.speciesIndex) : t("photo.isItA", { name: speciesNameAt(name.speciesIndex) });
}

function redraw(draggedSquare = null) {
  if (!shown) return;
  const canvas = $("identify-canvas"),
    labelledBirds = shown.birds.map((bird) => ({ ...bird, label: birdLabel(bird) }));
  drawPhoto(canvas, shown.photo.work, labelledBirds, shown.selected, draggedSquare);
  canvas.classList.toggle("has-choices", shown.birds.length > 1);
  canvas.tabIndex = shown.birds.length > 1 ? 0 : -1;
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    shown.birds.length ? t("photo.birdsInThePhoto", { names: labelledBirds.map((bird) => bird.label).join(", ") }) : "",
  );
}

function renderCards() {
  const resultsElement = $("identify-results"),
    actions = resultsElement.querySelector(".identify-actions");
  resultsElement.querySelectorAll(".identify-result").forEach((card) => card.remove());
  shown.birds.forEach((bird, index) => {
    const card = speciesCard(bird.predictions);
    card.hidden = index !== shown.selected;
    resultsElement.insertBefore(card, actions);
  });
}

function selectBird(index) {
  if (!shown || index === shown.selected || !shown.birds[index]) return;
  shown.selected = index;
  $("identify-results")
    .querySelectorAll(".identify-result")
    .forEach((card, cardIndex) => (card.hidden = cardIndex !== index));
  redraw();
}

function stopMarking() {
  if (!marking) return;
  marking.cancel();
  marking = null;
  showStatus("");
}

export function leavePhoto() {
  closeIdentifyCamera();
  stopMarking();
}

export function clearIdentification() {
  ++identifyRun;
  leavePhoto();
  show(null);
  $("identify-results").replaceChildren();
  const canvas = $("identify-canvas");
  canvas.width = canvas.height = 0;
  showStatus("");
}

function backToExamples() {
  clearIdentification();
  $("photo-choices").querySelector('[aria-pressed="true"]')?.focus();
}

function show(photo) {
  if (shown && shown.photo !== photo) shown.photo.release();
  shown = photo && { photo, birds: [], selected: 0 };
  $("identify-view").hidden = !photo;
  $("photo-return").hidden = !photo;
  redraw();
}

// The species of a square of the work copy, named from the detail copy at the same place.
function nameSquare(square) {
  const { work, detail } = shown.photo,
    scaleX = (detail.naturalWidth || detail.width) / work.width,
    scaleY = (detail.naturalHeight || detail.height) / work.height;
  const region = squareAround(square, 1.25, 48, work.width, work.height);
  return classifyRegion(
    detail,
    { x: region.x * scaleX, y: region.y * scaleY, w: region.w * scaleX, h: region.h * scaleY },
    false,
  );
}

async function markBird(isCurrentRun, markButton) {
  stopMarking();
  showStatus("photo.dragASquareAroundTheBird");
  const task = markSquare($("identify-canvas"), (square) => redraw(square));
  marking = task;
  showText(markButton, "photo.cancel");
  const square = await task.done;
  if (marking !== task || !isCurrentRun()) return;
  marking = null;
  if (!square) {
    showStatus("");
    return;
  }
  markButton.disabled = true;
  showStatus("photo.namingTheBirds", null, true);
  const predictions = await nameSquare(square);
  if (!isCurrentRun()) return;
  shown.birds = [{ ...square, predictions, isMarked: true }];
  shown.selected = 0;
  renderCards();
  redraw();
  showStatus("");
}

function showNoBird(isCurrentRun) {
  showStatus("photo.iDidnTFindAnyBirdInThisPhoto");
  const actions = document.createElement("div"),
    tryButton = document.createElement("button"),
    markButton = document.createElement("button");
  actions.className = "identify-actions two-columns";
  tryButton.className = "button-accent";
  showText(tryButton, "photo.tryAnyway");
  let busy = false;
  async function decide(mark) {
    if (!isCurrentRun()) return;
    if (busy) {
      if (mark && marking) stopMarking();
      return;
    }
    busy = true;
    tryButton.disabled = true;
    markButton.disabled = !mark;
    try {
      if (mark) await markBird(isCurrentRun, markButton);
      else await tryWholePhoto();
    } catch {
      if (isCurrentRun()) showStatus("photo.couldNotIdentify");
    } finally {
      busy = false;
      if (isCurrentRun() && actions.isConnected) {
        markButton.disabled = tryButton.disabled = false;
        showText(markButton, "photo.markTheBird");
      }
    }
  }
  async function tryWholePhoto() {
    showStatus("photo.lookingAtTheWholePhoto", null, true);
    const work = shown.photo.work,
      speciesPredictions = await classifyRegion(
        work,
        squareAround({ x: 0, y: 0, w: work.width, h: work.height }, 1, 48, work.width, work.height),
        false,
      );
    if (!isCurrentRun()) return;
    tryButton.remove();
    showStatus("");
    $("identify-results").insertBefore(speciesCard(speciesPredictions), actions);
  }
  tryButton.onclick = () => decide(false);
  showText(markButton, "photo.markTheBird");
  markButton.onclick = () => decide(true);
  actions.append(tryButton, markButton);
  $("identify-results").appendChild(actions);
}

// Lets the status line paint before a big photo is decoded on this thread.
const nextPaint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

async function identifyPhoto(source) {
  loadReferencePhotos();
  const runId = ++identifyRun,
    isCurrentRun = () => runId === identifyRun;
  stopMarking();
  // The photo before goes at once: its squares would answer for the new one.
  show(null);
  $("identify-results").innerHTML = "";
  showStatus("photo.openingThePhoto", null, true);
  let photo;
  try {
    await nextPaint();
    if (!isCurrentRun()) return;
    photo = await readPhoto(source);
  } catch (readError) {
    if (!isCurrentRun()) return;
    showStatus(
      readError && readError.reason === "tooLarge"
        ? "photo.thisPhotoIsTooLarge"
        : "photo.iCouldnTOpenThatPictureTryAnotherOne",
    );
    return;
  }
  if (!isCurrentRun()) {
    photo.release();
    return;
  }
  show(photo);
  try {
    await analysePhoto(photo, isCurrentRun);
  } catch {
    if (isCurrentRun()) showStatus("photo.couldNotIdentify");
  }
}

async function analysePhoto(photo, isCurrentRun) {
  showStatus("photo.lookingForBirdsInThePhoto", null, true);
  const areModelsReady = await ensureModelsForPhoto();
  if (!isCurrentRun()) return;
  if (!areModelsReady) {
    showStatus("photo.iCouldnTGetBirdNamingReadyTheFirst");
    return;
  }
  const look = { finder: await photoFinder() },
    work = photo.work;
  if (!isCurrentRun()) return;
  const foundBirds = await findBirdsInPhoto(
    work.width,
    work.height,
    closerLookTileSide(work.width, work.height),
    (region) => birdsInRegion(work, region, look, isCurrentRun),
    () => isCurrentRun() && showStatus("photo.lookingCloser", null, true),
  );
  if (!foundBirds || !isCurrentRun()) return;
  const birds = birdsToShow(foundBirds);
  if (!birds.length) {
    showNoBird(isCurrentRun);
    return;
  }
  showStatus("photo.namingTheBirds", null, true);
  for (const bird of birds) {
    const predictions = await nameSquare(bird);
    if (!isCurrentRun()) return;
    shown.birds.push({ ...bird, predictions });
  }
  renderCards();
  redraw();
  showStatus(msg("photo.foundBirds", { n: birds.length }));
}

// A tap on the photo, or the arrow keys on it, choose the bird whose card shows.
function initBirdChoice() {
  const canvas = $("identify-canvas");
  // A rotation can change the on-screen scale of the photo without changing its pixels.
  new ResizeObserver(() => {
    if (shown?.birds.length && !marking && canvas.clientWidth && canvas.clientHeight) redraw();
  }).observe(canvas);
  canvas.addEventListener("click", (clickEvent) => {
    if (marking || !shown || shown.birds.length < 2) return;
    const point = canvasPoint(canvas, clickEvent.clientX, clickEvent.clientY);
    if (point) selectBird(birdAt(shown.birds, point.x, point.y, TAP_MARGIN_CSS_PX / point.scale));
  });
  canvas.addEventListener("keydown", (keyEvent) => {
    if (!shown || shown.birds.length < 2 || !/^Arrow(Left|Right|Up|Down)$/.test(keyEvent.key)) return;
    keyEvent.preventDefault();
    const step = /Left|Up/.test(keyEvent.key) ? -1 : 1;
    selectBird((shown.selected + step + shown.birds.length) % shown.birds.length);
  });
}

export function initIdentify() {
  initPhotoExamples();
  $("photo-return").onclick = backToExamples;
  $("identify-shoot").addEventListener("click", stopMarking);
  $("identify-choose").addEventListener("click", stopMarking);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && marking) stopMarking();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopMarking();
  });
  initIdentifyCamera(identifyPhoto, (messageId, values) => showStatus(messageId, values));
  [$("identify-file"), $("identify-camera-file")].forEach((fileInput) => {
    fileInput.onchange = () => {
      const imageFile = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      // A cancelled pick changes nothing.
      if (imageFile) identifyPhoto(imageFile);
    };
  });
  initBirdChoice();
}

// The cards and the squares' names in the language just chosen.
export function refreshIdentifyLanguage() {
  if (!shown) return;
  document.querySelectorAll("#identify-results .identify-result").forEach((card) => {
    const isHidden = card.hidden;
    if (card._args) card.replaceWith(Object.assign(speciesCard(...card._args), { hidden: isHidden }));
  });
  redraw();
}
