# Contributing

Thank you for helping. Pajaritos is a small project for families; changes that keep it simple, private and fast on
an old phone are the most welcome.

## Before you start

- Read [AGENTS.md](AGENTS.md): the promises every change keeps (nothing leaves the device, no trackers, no metadata,
  no people recorded, offline) and the code rules (English names, one subject per file, comments that say why).
- For anything larger than a fix, open an issue first and say what you want to change and why.
- Report security problems privately: [SECURITY.md](SECURITY.md).

## Making a change

1. Fork the repository and make a branch from `main`.
2. Turn on the private-material guard once: `git config core.hooksPath .githooks`.
3. Put the model files in place if you touch the web app: `tools/fetch_models.sh`.
4. Make the change, with tests for what it adds. A change to `app/` ends with `node tools/bump_version.mjs` and
   `node tools/check_app.mjs`.
5. Run `tests/run_checks.sh` (or the parts you touched, e.g. `tests/run_checks.sh web gate texts names`).
6. Open a pull request that says what changed and why, with a screenshot for anything on screen in both languages
   and both themes. Commit messages are in English and say what the change does.

## Licence of contributions

The code is under the [AGPL-3.0](LICENSE). By sending a pull request you agree that your contribution is licensed
under the AGPL-3.0, and that you have the right to license it so. Do not send model weights, training data, or
drawings and photos without a licence that allows their use ([AGENTS.md](AGENTS.md) lists the accepted ones).
