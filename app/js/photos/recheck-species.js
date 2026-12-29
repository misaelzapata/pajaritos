// Which species the idle re-check may give a visit. The re-check sees the visit's bird again in a few photos and video
// frames, far fewer looks than the watch took while it recorded, so a bird it reads surely as a new species is most
// often the visit's own bird read another way. One bird gets one name. A new species joins the visit's names only with
// evidence of a second bird (it was seen beside another bird in one photo, or beside another species in one video
// frame), or when it and the visit's sure species are each sure on their own, in stays the video shows apart (a frame
// with no bird between them). Without that, it can only name a visit the watch left unnamed, and only when the
// watch's looks had no likeliest species of their own: a likeliest one stays the visit's guess for a person to choose.

// pictures: what the re-check saw surely in each picture, { isPhoto, seconds (frames), birds, sure: [scientific names] }.
// visitSpecies: the watch's verdict (visit.species: { sci, sure, none }), or null. hasName: the visit already shows a
// species (a sure one, or another species added before this one).
// Returns { action: "promote" } (the watch's unsure guess, now sure), { action: "add" }, or { action: null, reason }
// with reason "named" (the visit has its name) or "likeliest" (the watch's looks said another species).
export function recheckSpeciesChoice(sci, pictures, visitSpecies, hasName) {
  const likeliest = visitSpecies && !visitSpecies.none ? visitSpecies.sci : null;
  if (likeliest === sci && !visitSpecies.sure) return { action: "promote" };
  if (seenWithAnotherBird(sci, pictures)) return { action: "add" };
  if (visitSpecies?.sure && staysApart(sci, visitSpecies.sci, pictures)) return { action: "add" };
  if (!hasName && !likeliest) return { action: "add" };
  return { action: null, reason: hasName ? "named" : "likeliest" };
}

// A photo of it with another bird in it, or a video frame with another species seen surely beside it. Frames are cut
// in tiles, where one bird can show twice, so only two species at once count there.
function seenWithAnotherBird(sci, pictures) {
  return pictures.some(
    (picture) =>
      picture.sure.includes(sci) &&
      (picture.isPhoto ? picture.birds >= 2 : picture.sure.some((otherSci) => otherSci !== sci)),
  );
}

// Every frame of the new species and every frame of the visit's own lie on either side of a frame with no bird: one
// bird left before the other came.
function staysApart(sci, ownSci, pictures) {
  const frames = pictures.filter((picture) => !picture.isPhoto).sort((first, second) => first.seconds - second.seconds);
  const newAt = frames.flatMap((frame, index) => (frame.sure.includes(sci) ? [index] : [])),
    ownAt = frames.flatMap((frame, index) => (frame.sure.includes(ownSci) ? [index] : []));
  if (!newAt.length || !ownAt.length) return false;
  return newAt.every((newIndex) =>
    ownAt.every((ownIndex) =>
      frames
        .slice(Math.min(newIndex, ownIndex) + 1, Math.max(newIndex, ownIndex))
        .some((frame) => frame.birds === 0),
    ),
  );
}
