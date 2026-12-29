# Third-party notices

Pajaritos' own code is under the AGPL-3.0 ([LICENSE](LICENSE)) and its own models under
[CC BY-NC 4.0](LICENSE-MODELS); the Pajaritos name and logo are not covered by the code licence.
Everything below is other people's work, used under its own licence. The web app also lists these credits on a
screen of its own, `app/licencias.html`, with the licence texts in `app/licencias/`.

## Libraries

| Component | Author | Licence | Used by |
| --- | --- | --- | --- |
| @msgpack/msgpack 3.1.3 (UMD global adapted for modules, source map omitted) | The MessagePack Community | ISC, see `app/licencias/msgpack.txt` | web app and viewer |
| github.com/tinylib/msgp v1.6.5 and github.com/philhofer/fwd v1.2.0 | Philip Hofer and contributors | see `app/licencias/msgpack.txt` | Go engine |
| TensorFlow.js 4.22.0 (with core-js, regenerator-runtime, seedrandom inside) | Google LLC (Denis Pushkarev, Facebook, Inc., David Bau) | Apache-2.0 (MIT) | web app |
| TensorFlow.js TFLite 0.0.1-alpha.10 | Google LLC | Apache-2.0, notices in `app/licencias/tflite-ThirdPartyNotices.txt` | web app, modified for bundled single-thread WASM and static JavaScript bindings |
| COCO-SSD 2.2.3, modified | Google LLC | Apache-2.0 | web app |
| ONNX Runtime Web 1.18.0 | Microsoft Corporation | MIT, notices in `app/licencias/onnxruntime-ThirdPartyNotices.txt` | web app |
| [gotext 1.7.2](https://github.com/leonelquinteros/gotext/tree/v1.7.2) | Leonel Quinteros, Jonas Obrist, DeineAgentur UG and gotext contributors | MIT and BSD-3-Clause (plural forms), texts in `app/licencias/gotext-LICENSE.txt` | Multivista engine, embedded gettext catalogs |

Development tools that are not shipped (Prettier, acorn, parse5, PostCSS, Vitest, Wrangler, Playwright) keep their
own licences in their own packages.

## Models and data

| Component | Author | Licence | Use |
| --- | --- | --- | --- |
| COCO-SSD lite_mobilenet_v2 | Google LLC | Apache-2.0 | base of the «Rápido» finder, whose weights Pajaritos fine-tuned (`models/coco/round*/`, CC BY-NC 4.0) |
| DEIM-D-FINE-N and DEIM-D-FINE-S | Shihua Huang and collaborators, Intellindust | Apache-2.0 | bird finders; the DEIM-N 480 ajustado finder is DEIM-D-FINE-N fine-tuned by Pajaritos (CC BY-NC 4.0) |
| D-FINE-M (Objects365) | Yansong Peng and collaborators | Apache-2.0 | bird finder |
| Google AIY Birds V1 | Google LLC | Apache-2.0 | world bird list |
| EfficientNet-B0 from timm | Ross Wightman | Apache-2.0 | base of the regional bird species models for Argentina, the United States, the United Kingdom and Ireland, Japan, north-west Europe, Australia, Brazil, China and south-west Europe (Pajaritos, CC BY-NC 4.0) |
| BirdTrace FastViT-MA36 | its authors | CC BY-NC 4.0 | species model training |
| BioCLIP 2 | the Imageomics Institute | MIT | species model training |
| AVONET | Tobias, J. A. et al. (2022), [doi:10.6084/m9.figshare.16586228](https://doi.org/10.6084/m9.figshare.16586228) | CC BY 4.0 | species sizes, adapted, for the distance to a bird |
| Japanese common names | Gill F, D Donsker & P Rasmussen (eds.), 2026, [IOC World Bird List 15.2, multilingual edition](https://www.worldbirdnames.org/ioc-lists/master-list-2/) | [CC BY 3.0 Unported](https://creativecommons.org/licenses/by/3.0/), text in `app/licencias/CC-BY-3.0.txt` | Japanese column selected for the app’s scientific names, with synonyms and splits aligned to the regional lists (`tools/build_japanese_names.py` adds the names of a new regional list). The two bean geese follow [Yamashina Institute for Ornithology, table 1](https://doi.org/10.3312/jyio.55.137) and the house martins follow the [Japanese Journal of Ornithology, p. 255](https://doi.org/10.3838/jjo.73.253). |
| Additional Japanese bird names | Ornithological Society of Japan, [Check-list of Japanese Birds, 8th ed., 2024](https://ornithology.jp/checklist.html) | The spreadsheet’s first sheet permits secondary processing | Common names for Passerella iliaca, Gygis alba candida and Larus glaucoides thayeri, including their corresponding species labels. |
| Additional Japanese names for birds outside Japan | Wikidata contributors, [Q31873389](https://www.wikidata.org/wiki/Q31873389), [Q76472](https://www.wikidata.org/wiki/Q76472), [Q694509](https://www.wikidata.org/wiki/Q694509), [Q543325](https://www.wikidata.org/wiki/Q543325) | [CC0 1.0](https://www.wikidata.org/wiki/Wikidata:Licensing) | Japanese labels of Ciconia microscelis, Chroicocephalus scopulinus, Corvus caurinus and Empidonax occidentalis, matched by scientific name. |
| Brazilian Portuguese common names | iNaturalist, through its public API (iNaturalist Terms of Use), and Gill F, D Donsker & P Rasmussen (eds.), 2026, [IOC World Bird List 15.2, multilingual edition](https://www.worldbirdnames.org/ioc-lists/master-list-2/) | facts; [CC BY 3.0 Unported](https://creativecommons.org/licenses/by/3.0/), text in `app/licencias/CC-BY-3.0.txt` | iNaturalist's preferred Portuguese name for Brazil of each of the app's scientific names; the IOC list's Portuguese (Lusophone) column where iNaturalist has none (`tools/build_portuguese_names.py`). |
| Regional common names and observation counts | iNaturalist, through its public API (iNaturalist Terms of Use) | facts, gathered once and stored with the models | species names and how common each is |
| Time zone territories | IANA Time Zone Database, `zone.tab` (2026f) | public domain | on-device country selection |
| Listado de las Aves Argentinas (2022) | Monteleone, D. & Pagano, L., Aves Argentinas / Asociación Ornitológica del Plata | cited as the source of the species' Spanish names | the species album's list (`app/models/checklist-ar-2022.json`) |

## Fonts

| Component | Author | Licence | Used by |
| --- | --- | --- | --- |
| Literata 3.103, cut down to the characters Multivista writes | The Literata Project Authors (TypeTogether) | SIL Open Font License 1.1, text in `app/licencias/Literata-OFL.txt` | Multivista's viewer, its Diario style |

## Photos

The welcome's example photos and the species' reference photos are iNaturalist photos under CC0 1.0 or CC BY 4.0,
resized and converted to WebP, each credited to its author with its licence and a link to the photo where it is shown:

- web app welcome: `app/js/screens/example-photos.js`;
- landing page: the credits of its share pictures' photos, `landing/site/img/share/credits.json`.

The app and landing page use no photos under other licences.
