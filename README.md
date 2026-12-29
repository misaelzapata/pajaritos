<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/logo-dark-theme.png">
    <img src="app/img/brand/wordmark-a-2x.webp" alt="Pajaritos" width="400">
  </picture>
</p>

<p align="center">
  <b>The camera for your bird feeder is already in your drawer.</b><br>
  Free · no hardware to buy · no subscription · everything stays at home
</p>

<p align="center">
  <a href="https://github.com/misaelzapata/pajaritos/releases/download/presentation/pajaritos-presentation-ar.mp4"><img src="docs/readme/presentation-poster.jpg" alt="Pajaritos in one minute: when a bird lands, the phone starts recording" width="720"></a><br>
  <a href="https://github.com/misaelzapata/pajaritos/releases/download/presentation/pajaritos-presentation-ar.mp4"><b>Watch the presentation (1 min, in Spanish)</b></a> ·
  <a href="https://github.com/misaelzapata/pajaritos/releases/download/presentation/pajaritos-presentation-ar.mp4"><b>Mira la presentación (1 min)</b></a><br>
  <sub>Música: "Carefree", Kevin MacLeod (incompetech.com), CC BY 4.0 · Fotos de aves de iNaturalist, CC BY 4.0 y CC0 1.0:
  <a href="https://github.com/misaelzapata/pajaritos/releases/tag/presentation">autores</a></sub>
</p>

<p align="center"><a href="#español">Leelo en español</a></p>

---

**Pajaritos turns a phone you already own into the camera of your bird feeder.** It watches the feeder, films every
visit from a moment before the bird lands and keeps the liveliest photo. It suggests names for birds in Argentina,
the United States, the United Kingdom, Ireland, Japan, Australia, Brazil, China, north-west Europe and south-west
Europe. It runs in the phone's browser, with no account, no cloud and no monthly bill, and the videos never leave
your house.

A smart bird feeder sells a camera, a box, a cloud service and a subscription. An old phone already has a camera, a
processor that can run the models, a battery and Wi-Fi; Pajaritos is the software that puts them to work.

## How it works

1. **Point a phone at the feeder.** Open the web app in the phone's browser, prop the phone against a flowerpot and
   tap «Empezar a observar» (Start watching). Any phone, tablet or computer with a camera will do.
2. **It waits for birds.** A small bird finder runs on the device itself, about twice a second. When it is sure
   there is a bird, it keeps the seconds it was already recording, films the visit, picks the best photo and names
   the species. If a person walks into the picture, the clip is thrown away.
3. **You look when you want.** Every visit stays on the device, offline, with an album of every species that came.

<p align="center">
  <img src="docs/screenshots/web-phone-watching.en.webp" alt="The web app watching a feeder: a house sparrow in a green box, recording" width="250">
  <img src="docs/screenshots/web-phone-visits.en.webp" alt="The day's visits, each with its photo and species" width="250">
  <img src="docs/screenshots/web-phone-photo.en.webp" alt="What bird is this: a photo named as a chalk-browed mockingbird" width="250">
</p>
<p align="center"><sub>The web app on a phone, with real photos from a feeder camera.</sub></p>

## How well it works

Measured on pictures no model learned from: frames and bird crops from phone cameras at feeders, and photos held out
from training. Each model's card on Hugging Face, listed in [`models/`](models), has the full tables.

| Model | What it does | How well |
| --- | --- | --- |
| Built-in bird finder: COCO-SSD with weights retrained for feeders | finds birds, people and pets; comes with the app and runs on any phone | finds 50 % of the birds of the feeder test, while 1 empty frame in 432 starts a recording |
| Downloadable bird finder: DEIM-N 480 ajustado (7.9 MB) | the same, with more of the small and still birds | finds 69 % of the birds of the same test, at the same rate of false starts |
| Species model: Birds of Argentina (21.3 MB) | names the bird in a square around it | right on 88 % of its test photos, and on 95 % of the bird crops from feeder cameras |
| People-and-pets guard | stops a recording when a person or a pet comes into view | sees a person in 73 % of the frames that hold one with the built-in finder, 88 % with DEIM-N 480 ajustado |

## Limits

- **Species names depend on your country.** The app uses your device's time zone and then your browser language's
  region. Use the flag next to the language to change your country. Argentina, the US, Japan, Australia, Brazil and
  China each have a local list. The UK and Ireland share one; Germany, the Netherlands, Belgium, Austria, Denmark and
  Sweden share another; and France, Spain, Portugal, Italy, Switzerland, Andorra, Monaco, San Marino and Vatican City
  share a third. Uruguay, Paraguay and Chile use Argentina's list. Canada uses the US list. Other countries use the
  world list. You can also choose it yourself. The species scores above are for Argentina.
- **Small birds are hard.** No finder sees a bird under about 32 pixels in the picture it looks at; between 32 and
  64 pixels the built-in finder finds about 12 % of them and DEIM-N 480 ajustado about 46 %. Marking the feeder helps:
  the app then looks at that part of the picture more closely.
- **Phone pictures are harder than photos.** On small, blurred or backlit views the species model is right on about
  62 %. When it is not sure, the visit stays «Sin identificar» or offers the likeliest species to choose from.
- **The guard is not a guarantee.** A detector can miss a person; whatever it misses still stays on the device.
- **The app watches while it is open on the screen.** Leave the phone plugged in: a browser stops the camera when the
  page goes to the background.

## The repository

| Folder | What it is |
| --- | --- |
| [`app/`](app) | The web app (a PWA): plain HTML, CSS and JavaScript modules, no build step, works offline |
| [`landing/`](landing) | The landing page at `pajaritos.app` and its Worker |
| [`tools/`](tools) | Version bumps, gate S, the repository's checks and the model fetcher |
| [`tests/`](tests) | The checks: without a browser (`tests/run_checks.sh`) and in browsers (`tests/run_all.sh`) |
| [`docs/`](docs) | The web app's [architecture](docs/ARCHITECTURE.md) and [update rule](docs/UPDATES.md), [how releases are made](docs/RELEASES.md), the screenshots above (`docs/screenshots/`), and the film's poster and the logo for dark themes (`docs/readme/`) |
| [`models/`](models) | The models' public names and links to their cards on Hugging Face; the model files themselves are release assets |

## Quick start for developers

Every check that needs no browser, for every part, is one command. A part whose tools are not installed (the model
files) is skipped and says why:

```sh
tests/run_checks.sh                   # all of them
tests/run_checks.sh web gate          # some parts: private, web, gate, texts, names, landing
```

Run the web app. It has no build step: the folder is served as it is.

```sh
tools/fetch_models.sh                 # the model files, which come from this repository's releases, not from git
python3 -m http.server -d app 8765    # then open http://localhost:8765
```

A camera needs `localhost` or HTTPS: on a phone, serve the app over HTTPS. Before a change, read
[AGENTS.md](AGENTS.md), the promises every change keeps, and [CONTRIBUTING.md](CONTRIBUTING.md).

## Privacy, by design

- **Nothing leaves the house.** The app sends no picture, recording or setting to any server.
- **No accounts, ads, cookies, analytics or trackers** in the app, and no third-party scripts, fonts or CDNs.
- **People are never recorded.** A person in view stops the recording and throws the clip away; pets too, with the
  default setting. It is a guard, not a guarantee: a detector can miss someone, and the footage stays at home either
  way.
- **Files leave clean.** A saved or shared video or photo goes without its metadata unless you turn that off.
- **It works offline.** Once its files are saved, the web app runs without a network.

These promises are the app's. The landing page at `pajaritos.app` is a separate sign-up page, and it does use
Google Analytics; [landing/README.md](landing/README.md) says exactly what it loads. To report a security problem, see
[SECURITY.md](SECURITY.md).

## Licences

- **Code:** free software under the [GNU Affero General Public License, version 3](LICENSE).
- **Models:** Pajaritos’ species models and fine-tuned bird finders are licensed under [CC BY-NC 4.0](LICENSE-MODELS).
  The [model registry](tools/models.lock) lists the release files.
- **Name and logo:** the Pajaritos name and logo are not covered by the code licence.

## Credits

Pajaritos stands on other people's work: TensorFlow.js and COCO-SSD, ONNX Runtime, DEIM and D-FINE, timm's
EfficientNet-B0, BirdTrace FastViT-MA36 and BioCLIP 2 (used to train the species models, not shipped), Google's AIY
Birds model, the AVONET bird measurements, iNaturalist's names and observations, and Aves Argentinas' list of the birds
of Argentina.
The example and species photos are iNaturalist photos under CC0 or CC BY, each credited to its author where it is
shown. Every library, model, dataset and photo, with its author and licence, is in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); the app shows the same credits on a screen of its own.

---

## Español

**La cámara de tu comedero ya la tenés: está en el cajón.** Gratis, sin comprar nada, sin suscripción, y todo queda
en tu casa.

**Pajaritos convierte un celular que ya tenés en la cámara de tu comedero.** Mira el comedero, filma cada visita
desde un momento antes de que llegue el pajarito y guarda la foto más linda. Sugiere nombres de aves en Argentina,
Estados Unidos, el Reino Unido, Irlanda, Japón, Australia, Brasil, China y el noroeste y el sudoeste de Europa.
Funciona en el navegador del celular, sin cuenta, sin nube y sin factura, y los videos nunca salen de tu casa.

Un comedero inteligente vende una cámara, una caja, un servicio en la nube y una suscripción. Un celular viejo ya
tiene cámara, un procesador que puede correr los modelos, batería y Wi-Fi; Pajaritos es el programa que los pone a
trabajar.

### Cómo funciona

1. **Apuntá un celular al comedero.** Abrí la app web en el navegador del celular, apoyá el celular en una maceta y
   tocá «Empezar a observar». Sirve cualquier celular, tableta o computadora con cámara.
2. **Espera a los pajaritos.** Un buscador de pajaritos chiquito corre en el mismo aparato, unas dos veces por
   segundo. Cuando está seguro de que hay uno, se queda con los segundos que ya venía grabando, filma la visita, elige
   la mejor foto y dice la especie. Si aparece una persona, descarta el video.
3. **Mirás cuando quieras.** Cada visita queda en el aparato, sin conexión, con un álbum de todas las especies que
   vinieron.

<p align="center">
  <img src="docs/screenshots/web-phone-watching.es.webp" alt="La app web observando un comedero: un gorrión en un recuadro verde, grabando" width="250">
  <img src="docs/screenshots/web-phone-visits.es.webp" alt="Las visitas del día, cada una con su foto y su especie" width="250">
  <img src="docs/screenshots/web-phone-photo.es.webp" alt="Qué pajarito es: una foto reconocida como calandria grande" width="250">
</p>
<p align="center"><sub>La app web en un celular, con fotos reales de una cámara de comedero.</sub></p>

### Qué tan bien anda

Medido con imágenes de las que ningún modelo aprendió: cuadros y recortes de pajaritos de cámaras de celular en
comederos, y fotos apartadas del entrenamiento. La ficha de cada modelo en Hugging Face, con su enlace en
[`models/`](models), tiene las tablas completas.

| Modelo | Qué hace | Qué tan bien |
| --- | --- | --- |
| Buscador que viene con la app: COCO-SSD con los pesos reentrenados para comederos | encuentra pajaritos, personas y mascotas; anda en cualquier celular | encuentra el 50 % de los pajaritos de la prueba de comedero, y 1 de cada 432 cuadros vacíos arranca una grabación |
| Buscador para bajar: DEIM-N 480 ajustado (7,9 MB) | lo mismo, con más pajaritos chiquitos y quietos | encuentra el 69 % de los pajaritos de la misma prueba, con la misma tasa de falsas alarmas |
| Modelo de especies: Aves de Argentina (21,3 MB) | dice qué pajarito hay en un recorte cuadrado | acierta en el 88 % de sus fotos de prueba y en el 95 % de los recortes de cámaras de comedero |
| Cuidado de personas y mascotas | corta la grabación cuando aparece una persona o una mascota | ve a la persona en el 73 % de los cuadros que tienen una con el buscador de la app, y en el 88 % con DEIM-N 480 ajustado |

### Límites

- **Los nombres de las aves dependen del país.** La app usa la zona horaria del equipo y, si hace falta, la región
  del idioma del navegador. Podés cambiar el país con la bandera junto al idioma. Argentina, Estados Unidos, Japón,
  Australia, Brasil y China tienen listas propias. El Reino Unido e Irlanda comparten una; Alemania, los Países Bajos,
  Bélgica, Austria, Dinamarca y Suecia comparten otra, y Francia, España, Portugal, Italia, Suiza, Andorra, Mónaco,
  San Marino y Ciudad del Vaticano, una tercera. Uruguay, Paraguay y Chile usan la de Argentina.
  Canadá usa la de Estados Unidos. Los demás países usan la lista mundial. También podés elegirla vos.
  Los aciertos de especies de la tabla son de Argentina.
- **Los pajaritos chiquitos cuestan.** Ningún buscador ve un pajarito de menos de unos 32 píxeles en la imagen que
  mira; entre 32 y 64 píxeles, el buscador de la app encuentra un 12 % y DEIM-N 480 ajustado un 46 %. Marcar el
  comedero ayuda: la app mira esa parte de la imagen más de cerca.
- **Las imágenes de celular son más difíciles que las fotos.** Con imágenes chicas, movidas o a contraluz, el modelo
  de especies acierta en un 62 %. Cuando no está seguro, la visita queda «Sin identificar» o sugiere las especies
  más probables para elegir.
- **El cuidado no es una garantía.** Un detector puede no ver a una persona; lo que no vea igual queda en el aparato.
- **La app observa mientras está abierta en la pantalla.** Dejá el celular enchufado: el navegador apaga la cámara
  cuando la página queda de fondo.

### El repositorio

| Carpeta | Qué es |
| --- | --- |
| [`app/`](app) | La app web (una PWA): HTML, CSS y módulos de JavaScript, sin compilación, anda sin conexión |
| [`landing/`](landing) | La página de presentación en `pajaritos.app` y su Worker |
| [`tools/`](tools) | Cambio de versión, la compuerta S, las comprobaciones del repositorio y la descarga de modelos |
| [`tests/`](tests) | Las pruebas: sin navegador (`tests/run_checks.sh`) y en navegadores (`tests/run_all.sh`) |
| [`docs/`](docs) | La [arquitectura](docs/ARCHITECTURE.md) y la [regla de actualización](docs/UPDATES.md) de la app web, [cómo se publican las versiones](docs/RELEASES.md), las capturas de arriba (`docs/screenshots/`), y el póster de la película y el logo para el tema oscuro (`docs/readme/`) |
| [`models/`](models) | Los nombres públicos de los modelos y los enlaces a sus fichas en Hugging Face; los archivos de los modelos van en las versiones publicadas |

### Para empezar a programar

Todas las comprobaciones que no necesitan navegador son un solo comando; una parte cuyas herramientas no están
instaladas se saltea y dice por qué:

```sh
tests/run_checks.sh                   # todas
tests/run_checks.sh web gate          # algunas partes
```

La app web no se compila: se sirve la carpeta tal como está.

```sh
tools/fetch_models.sh                 # los modelos, que vienen de las versiones publicadas, no de git
python3 -m http.server -d app 8765    # y abrí http://localhost:8765
```

La cámara necesita `localhost` o HTTPS: en un celular, serví la app por HTTPS. Antes de un cambio, leé
[AGENTS.md](AGENTS.md) y [CONTRIBUTING.md](CONTRIBUTING.md).

### Privacidad desde el diseño

- **Nada sale de tu casa.** La app no manda ninguna imagen, grabación ni ajuste a ningún servidor.
- **Sin cuentas, anuncios, cookies, estadísticas ni rastreadores** en la app, ni scripts, fuentes o CDN de terceros.
- **Las personas nunca se graban.** Si aparece una persona, deja de grabar y descarta el video; con el ajuste
  predeterminado, lo mismo con las mascotas. Es un cuidado, no una garantía: un detector puede no ver a alguien, y
  aun así lo filmado queda en tu casa.
- **Los archivos salen limpios.** Lo que guardás o compartís sale sin metadatos, salvo que lo cambies.
- **Anda sin conexión.** Una vez guardados sus archivos, la app web funciona sin red.

Estas promesas son de la app. La página `pajaritos.app` es una página aparte para anotarse, y esa sí usa Google
Analytics; [landing/README.md](landing/README.md) dice exactamente qué carga. Problemas de seguridad:
[SECURITY.md](SECURITY.md).

### Licencias

- **Código:** software libre bajo la [GNU Affero General Public License, versión 3](LICENSE).
- **Modelos:** los modelos de especies y los buscadores que entrena Pajaritos usan la licencia
  [CC BY-NC 4.0](LICENSE-MODELS).
- **Nombre y logo:** el nombre Pajaritos y su logo no están incluidos en la licencia del código.

### Créditos

Pajaritos se apoya en el trabajo de otros: TensorFlow.js y COCO-SSD, ONNX Runtime, DEIM y D-FINE, EfficientNet-B0 de
timm, BirdTrace FastViT-MA36 y BioCLIP 2 (con los que se entrenaron los modelos de especies; no vienen con la app), el
modelo AIY Birds de Google, las medidas de aves de AVONET, los nombres y observaciones de iNaturalist y el listado de
las aves argentinas de Aves Argentinas. Las fotos de ejemplo y de especies son de iNaturalist, con licencia CC0 o CC
BY, cada una con el crédito de su autor donde se muestra. Todo, con autor y licencia, está en
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); la app muestra los mismos créditos en una pantalla propia.
