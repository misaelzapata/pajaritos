# models: the models' public names and their cards

[`names.json`](names.json) holds the public names. Each family of models (the species models, the bird finders, the
people-and-pets guard) has a display name and a slug; a Hugging Face repository is `<namespace>/<slug>-<variant>`.

The model files are assets of the `models-N` release that [`tools/models.lock`](../tools/models.lock) names, and
`tools/fetch_models.sh` puts them in `app/models/`. Each model's card, with its measured results, inputs and outputs,
licence and credits, is published with the model on Hugging Face:

| Model | Card |
| --- | --- |
| Birds of Argentina | [pajaritos/bird-species-ar](https://huggingface.co/pajaritos/bird-species-ar) |
| Birds of the United States | [pajaritos/bird-species-us](https://huggingface.co/pajaritos/bird-species-us) |
| Birds of the United Kingdom and Ireland | [pajaritos/bird-species-uk](https://huggingface.co/pajaritos/bird-species-uk) |
| Birds of Japan | [pajaritos/bird-species-jp](https://huggingface.co/pajaritos/bird-species-jp) |
| Birds of north-west Europe | [pajaritos/bird-species-eu-nw](https://huggingface.co/pajaritos/bird-species-eu-nw) |
| Birds of Australia | [pajaritos/bird-species-au](https://huggingface.co/pajaritos/bird-species-au) |
| Birds of Brazil | [pajaritos/bird-species-br](https://huggingface.co/pajaritos/bird-species-br) |
| Birds of China | [pajaritos/bird-species-cn](https://huggingface.co/pajaritos/bird-species-cn) |
| Birds of south-west Europe | [pajaritos/bird-species-eu-sw](https://huggingface.co/pajaritos/bird-species-eu-sw) |
| Bird finder DEIM-N 480 | [pajaritos/bird-finder-deim-n-480](https://huggingface.co/pajaritos/bird-finder-deim-n-480) |
| Bird finder SSDLite, the built-in finder | [pajaritos/bird-finder-ssdlite](https://huggingface.co/pajaritos/bird-finder-ssdlite) |
