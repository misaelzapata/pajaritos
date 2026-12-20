# tools/vendor: code of other people that the tools run

The tools need nothing installed: Node and the files in this folder. Each file is an unchanged copy of a published
release, pinned by its SHA-256.

| Folder | Package | Version | File of the package | SHA-256 | Licence |
| --- | --- | --- | --- | --- | --- |
| `acorn/` | [acorn](https://github.com/acornjs/acorn), a JavaScript parser | 8.19.0 | `dist/acorn.mjs` | `76254fc76529713b4dfd2532972d17a991ffd9aafeebb1f977445b5506b9fb0b` | MIT, in `acorn/LICENSE` |

`tools/check_app.mjs` is the only reader of `acorn/`.

## Checking a copy

```sh
shasum -a 256 tools/vendor/acorn/acorn.mjs
```

The package itself is `https://registry.npmjs.org/acorn/-/acorn-8.19.0.tgz`, whose SHA-512 in base64 is
`oJlA3XiRm7Cyk6qFD2Jn8ak9B7jSy0qy00ADO3+8dpT0LSjFihQYv4C02LFCSYJV3Q37xYwwRy5m+IpIiUzqWw==`
(`openssl dgst -sha512 -binary acorn-8.19.0.tgz | base64`).

## Taking a newer release

Copy `dist/acorn.mjs` and `LICENSE` from the new package, change the row above, and run
`node --test tests/unit/*.test.mjs`. A file here is never edited by hand.
