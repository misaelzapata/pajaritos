// Video tracks are confirmed birds. Phone logs can also contain motion
// and unconfirmed looks, so they keep their original playback rules.
const videoBirds = new WeakMap();
const maxTrackGap = 1.5;
const maxTrackHold = 0.5;
let selectedBird = null;

function isVideoTrack(track) {
  return track?.source === "video" || track?.birds?.length > 1;
}

function prepareVideoBirds(track) {
  if (videoBirds.has(track)) return videoBirds.get(track);
  const birds = (track.birds?.length ? track.birds : [track]).map((bird) => {
    const looks = (bird?.looks || []).filter((look) => look.box).sort((a, b) => a.t - b.t);
    const segments = [];
    for (const look of looks) {
      if (!segments.length || look.t - segments.at(-1).at(-1).t > maxTrackGap) segments.push([]);
      segments.at(-1).push(look);
    }
    return { name: bird?.name || "", looks, segments };
  });
  videoBirds.set(track, birds);
  return birds;
}

function visibleBird(index) {
  return selectedBird === null || index === selectedBird;
}

// A single tick can stand for several simultaneous detections.
function visitLane(track) {
  if (!isVideoTrack(track)) return { ticks: track?.looks || [], count: track?.looks?.length || 0 };
  const boxes = prepareVideoBirds(track)
    .filter((_, index) => visibleBird(index))
    .flatMap((bird) => bird.looks);
  const ticks = Array.from(new Map(boxes.map((look) => [look.t, look])).values()).sort((a, b) => a.t - b.t);
  return { ticks, count: boxes.length };
}

function selectBird(index) {
  if (!openedVisit || whereOf?.f !== openedVisit.f || !trackOn || visitMedia !== "video") return;
  selectedBird = index;
  renderVisitTicks(openedVisit, whereOf.w);
  showVisitTrack();
  document.getElementById(index === null ? "vTrackBtn" : "visitAllBirds").focus({ preventScroll: true });
}

// Preserve the original marker and colour index across picks and seeks.
function birdTag(label, index, name, selectable) {
  label.tabIndex = selectable ? 0 : -1;
  label.setAttribute("role", selectable ? "button" : "presentation");
  if (!selectable) {
    label.onclick = label.onkeydown = null;
    label.removeAttribute("aria-label");
    return;
  }
  label.dataset.number = index + 1;
  label.setAttribute("aria-label", text("visit.followBird", { name: trackBirdName(name), number: index + 1 }));
  label.onclick = (event) => {
    event.stopPropagation();
    selectBird(index);
  };
  label.onkeydown = (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      label.onclick(event);
    }
  };
}

// In a flock the names can cover each other, including their tap targets.
// Choose the nearest free spot for each numbered tag. The full name stays
// available to screen readers and returns on screen when the bird is picked.
function separateBirdTags(states) {
  const visible = states.filter((state) => state.box);
  const compact = visible.some((a, i) => visible.slice(i + 1).some((b) => trackBoxesOverlap(a.place, b.place, 12)));
  const placed = [];
  for (const state of visible) {
    const label = state.parts.label;
    state.compact = compact;
    if (!compact && state.label === state.place) continue;
    label.classList.toggle("is-pin", compact);
    state.label = compact ? birdPin(state, placed, visible) : state.place;
    if (compact) {
      const offsetX = state.box.left + state.box.width / 2 - state.label.left - state.label.width / 2;
      const offsetY = state.box.top + state.box.height / 2 - state.label.top - state.label.height / 2;
      label.parentElement.style.setProperty("--pin-angle", Math.atan2(-offsetY, -offsetX) + "rad");
      label.parentElement.style.setProperty(
        "--pin-line",
        Math.max(0, Math.hypot(offsetX, offsetY) - state.label.width / 2) + "px",
      );
    }
    placed.push(state.label);
    label.style.left = state.label.left - state.box.left + "px";
    label.style.top = state.label.top - state.box.top + "px";
  }
}

function birdPin({ box, picture }, placed, visible) {
  const size = 32,
    step = size + 3,
    radius = Math.min(4, placed.length + 1);
  const x = box.left + (box.width - size) / 2;
  const y = box.top - size - 5;
  const pin = { width: size, height: size };
  let best,
    cost = Infinity;
  for (let row = -radius; row <= radius; row++) {
    pin.top = trackClamp(y + row * step, 2, picture.height - size - 2);
    for (let col = -radius; col <= radius; col++) {
      pin.left = trackClamp(x + col * step, 2, picture.width - size - 2);
      const distance = Math.hypot(pin.left - x, pin.top - y);
      if (distance >= cost || placed.some((other) => trackBoxesOverlap(pin, other, 2))) continue;
      const penalty = visible.some((bird) => trackBoxesOverlap(pin, bird.box, 1)) ? size * 2 : 0;
      if (distance + penalty < cost) {
        best = { ...pin };
        cost = distance + penalty;
      }
    }
  }
  return best || pin;
}
