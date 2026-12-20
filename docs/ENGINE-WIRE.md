# Multivista application protocol, v130

Apps request `Accept: application/msgpack` for engine operations. Structured POST bodies use
`Content-Type: application/msgpack`. The engine sets that same response type for maps and lists,
including errors with a structured body. HTTP status still determines success. Never decode an
empty 204 or 304. Plain text, SDP uploads, photos, media, byte ranges and downloads keep their
existing representation. The visit files and settings on disk stay in JSON.

The direct data channel keeps framing protocol 1. Its hello and request and answer heads remain
JSON. The header pairs carry Accept, If-None-Match, ETag and Content-Type case-insensitively.
Concatenate body frames, then decode the complete message. Do not convert binary bodies to text.
The computer page service worker passes the same headers through its relay.

## Polls

The visit list is the filtered `visitas` array of GET `/_status`. Use the complete path and
query as the cache key, scoped to the current computer, credential and representation. On
`/_status`, `/_days` and `/_inventory`, retain a successful response and its quoted ETag in
memory and send that tag in If-None-Match on the next request. A 304 reuses the matching
response. Without a cached body, retry without a validator. Drop cached data when the session
ends. A new 200 replaces it. Live ages, log lines and storage statistics can legitimately change
the response on every poll. A tag covers the whole representation.

Maps have UTF-8 string keys. Integers include 64-bit sizes and timestamps. Decimal values are
numbers. Dates from the pairing and computer APIs are RFC 3339 strings. Optional fields may be
absent. Ignore unknown keys. A field that was null in the data remains nil. The synthetic
`tests/fixtures/engine_status.msgpack` is encoded by the Go engine from the adjacent JSON fixture.

| Status fields | Types and meaning |
| --- | --- |
| camaras, visitas, dias, shots | arrays of maps |
| lines, cameraNames | arrays of strings |
| cuenta, porCamara, speciesOptions | maps of names to integer counts |
| camerasLastDay | map of camera names to local date strings |
| fecha, equipo, actual, ver | strings for local date, machine summary, served app version and viewer id |
| masVisitas | boolean |
| totalVisitas, totalTodas, speciesOptionsVisits, nuevas, nuevasLista, unconfirmed, favs | integer counts |
| hoy | map with total and birds integers, horas integer array, especies and birdsBySpecies count maps |
| dias entries | dia date string, n, birds and nuevas integers |
| periods | week and month maps with from and to dates, visits and new counts |
| videos | map with usado, tope, libre and visitsShare integers, calidad string, recorta, lleno and lento booleans |
| listed, favQuality, dayLines | optional filter summaries and period rows |

A camera entry has string fields cam, f, t, version, bateria and serviceWorker. The integers hace
and giro give picture age in seconds and rotation. Optional starting is boolean and speciesModel
is a string. A starting camera can have an empty f. The signal fields are optional during an
upgrade. cameraIssue is a string (empty, busy, muted, ended, stalled or hidden), reportAge an
integer in seconds and noSignal a boolean. The phone sends cameraIssue with its normal diagnostic
report. Picture age and report age measure different events.

A visit has strings f, cam, estado, nombre, dia and hora. Available media names include poster,
ave, avemini and the aves string array. The display fields dur and fps are strings. mb and score
are numbers. birds, birdCount, cuantos and fav_bajado are integers. nueva, fav, audio and fromVideo
are booleans where present. enhanced is an optional map with file, from and model strings
and a photos string array. countedSpecies is a string array. Preserve optional
tracking, species, alternatives and diagnostics maps or arrays when forwarding a visit.

## Other structured messages

| Route | Request and response |
| --- | --- |
| POST /_pairing/request | Map of invitation, name and optional device and deviceKey strings. Returns state and optional request, computer, message, token, phone and name strings. |
| GET /_pairing/request, GET /_pairing/check, POST /_pairing/disconnect | The same state map. Pending is 202. Check the state on refusal, expiry and revocation as well. |
| POST /_computer/sign-in | Map of code and label strings. Returns state and, on success, key and id strings. |
| GET /_computer/sessions | sessions array of id, label, created, last_used strings and current boolean. Sign-out and revoke operations return a state string. |
| POST /_app/invitation | invitation, expires, url, address and pin strings |
| GET /_app/join-requests | version integer, requests array with id, name, device, asked strings and canAlwaysAllow boolean |
| GET /_app/phones | phones array with id, name, device, joined, optional seen strings and alwaysAllowed boolean |
| POST /_app/join-requests/* and /_app/phones/* | ok boolean with optional phone map |
| GET /_app/setup, GET /_app/state | Setup contains dataFolder, hostName and address strings, phonePort integer and publicName map of name, state and expires strings. State contains signIn string. |
| POST /_app/* edits | ok boolean with optional n integer. Individual operations can also return a plain HTTP error. |
| GET /_inventory | ids and requestedIds arrays of visit identifiers, clockTimes and legacyClockTimes arrays, missingPhotoIds array and photoCounts integer map |
| GET /_instructions | boxes array of marks, guardOffUntil number and commands map of command names to completion identifiers |
| GET /_rtc/pending, GET /_rtc/answer | id and sdp strings for an offer, sdp string for an answer, or HTTP 204 while waiting |
| POST /_rtc/offer, POST /_rtc/answer | SDP text in the body. A structured acknowledgement has an ok boolean. |
| POST /_command | Command and camera in the query. The response has an ok boolean. |

## Inspection

The application protocol uses the current route names. Inventory and instruction messages omit
duplicate fields used by older phones. Computer camera controls still read `sinGuardia` alongside
`guardOffUntil`. The inspection API retains the path and field aliases used by Python checks.

Tools and manual requests that omit the MessagePack media type receive JSON. This includes
curl, the hourly check and diagnostic scripts. The Python service can still answer these
queries in JSON. Clients select a decoder from the actual Content-Type. They never send a
second join or repeat a command to try another encoding.
