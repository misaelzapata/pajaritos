// Reference photos of the very common species for the photo card, with their creators and licences (img/species/).
// The list is read once, when a photo is first identified; a species without a photo shows none.
const CREDITS_URL = "img/species/credits.json";
let photos = null,
  photosLoad = null;

export function loadReferencePhotos() {
  return (photosLoad ||= fetch(CREDITS_URL)
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => (photos = (data && data.photos) || {}))
    .catch(() => (photos = {}))
    .finally(() => {
      if (!Object.keys(photos).length) photosLoad = null;
    }));
}

// The photo of an iNaturalist taxon: {src, creator, licence, page}, or null when there is none (or not loaded yet).
export function referencePhoto(taxonId) {
  const credit = photos && taxonId != null && photos[String(taxonId)];
  return credit
    ? { src: `img/species/${taxonId}.webp`, creator: credit[0], licence: credit[1], page: credit[2] }
    : null;
}
