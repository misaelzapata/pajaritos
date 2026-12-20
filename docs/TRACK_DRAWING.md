# Visit route drawing

Reference implementation: the web app's [`track-path.js`](../app/js/track/track-path.js) (geometry/sizes),
[`track-paint.js`](../app/js/track/track-paint.js) (canvas) and [`track-marker.js`](../app/js/track/track-marker.js)
(brackets/tags), drawn over a visit's video by [`visit-track.js`](../app/js/screens/visit-track.js). Every other
implementation uses the same rules.

## Inputs and scale

Looks arrive in time order: `t` (video seconds), `box: {x,y,w,h}` (picture fractions, or null), `score` (0–1, or
absent), `kind` (`sure`, `faint`, `trace`, `motion`, `nothing`), optional `dist: {m,text}` (metres and localized
estimate, e.g. `~2,4 m`). The visit supplies its species name.

Use the actual picture rectangle, excluding video letterboxing. Coordinates, clipping and sizes are logical display
pixels; scale only the backing canvas by pixel density. Let `S = min(pictureWidth,pictureHeight)`, `s = S/1080`.
Every table entry **N** means the share `N/1080` of `S`, with size `max(minimum,N*s)`.

## Geometry

1. Route: boxed `sure` looks sorted by `t`. No sure look: no route. One: arrival only. A faint look may still have
   a bird marker. Convert box centres to picture pixels and clamp them to its edges.
2. Preserve endpoints exactly. Average intermediate centres with weights
   `exp(-(other.t-t)^2/(2*0.5^2))`. Retain intermediate knots separated by `max(3,12*s)` pixels. Keep the exact last
   knot, dropping a penultimate knot closer than that threshold.
3. Catmull–Rom cubic Béziers use control deltas `(after-before)/6`, capped to half the span length; duplicate
   endpoint neighbours. Take 16 samples per span with linear parameter/time, append the final endpoint once,
   clamp samples to the picture, and cache cumulative pixel arc length.
4. Precompute a projected cap time for each sure look in chronological order. Project its raw box centre onto
   the sampled polyline within `[previous projected cap,current look.t]`, initially starting at arrival time.
   Select the nearest point and interpolate its time; equal squared distances within `1e-9` choose the latest
   time. Cache the caps in `path.markerTimes`. A faint look projects within the interval from the preceding sure
   look's cached cap to its own time. This keeps repeated stationary detections from anticipating later flight,
   while the interval preserves earlier journeys and returns.
5. The marker uses the nearest look of any kind (earlier wins ties), visible only with a box within 1.5 seconds of
   video time `now`. Set visible sample time to `min(now,marker.look.t,projectedCap)` while a marker is visible,
   otherwise `now`, clamped to route end. Interpolate the last sample there so the route never advances past a
   still-selected look and doubles back. Bridge its last `min(0.22,elapsed)` seconds to the exact marker centre
   with endpoint delta times smoothstep `u*u*(3-2*u)`, zero at bridge start and one at its end. A nearby future
   look may supply this endpoint; eligibility still uses `now`, independently of the capped geometry time.
   Earlier geometry stays fixed; without a marker, use the interpolated endpoint. Age and arrival fade use `now`.

## Band and nodes

| Part | N at S = 1080 | Minimum |
| --- | ---: | ---: |
| Glow / edge / line width | 26 / 14 / 9 | 4 / 2.5 / 1.5 |
| White mark spacing / stroke width | 112 / 3.2 | 22 / 1 |
| Mark rear / tip / half-height | 3.84 / 2.56 / 4.48 | 1.2 / 0.8 / 1.4 |
| Mark endpoint clearance | 32 | 8 |
| Arrival outer / green disc radius | 15.2 / 12 | 7 / 5.5 |
| Arrival ring width / centre radius | 4 / 4.16 | 1.5 / 1.8 |
| Static end dot radius | 4 | 2 |

Stroke coincident rounded bands: `#46c07a` alpha .20, `#06200f` alpha .50, `#46c07a` alpha 1. Multiply by
`max(.16,round(strength*20)/20)`, where `strength=max(.16,min(1,1-age/12))` and age is video seconds. The .05 steps
batch strokes; exact strength reaches its floor at 10.08 seconds. Use wide transparent strokes without blur.
Band age uses the segment's first sample timestamp; each mark uses its own interpolated timestamp.

Cache white open V marks at arc lengths `.8*spacing + n*spacing`, leaving endpoint clearance at both ends. In
local tangent coordinates join `(-rear,-halfHeight)`, `(tip,0)`, `(-rear,halfHeight)` with rounded caps/joins.
Their colour is `#ffffff`, alpha equal to exact, unquantized strength. There is no arrow or distance pin.
Cache each mark's sample-segment index and fraction. In the final bridge derive its position and tangent from that
corrected polyline segment, including a partial endpoint segment, so marks stay aligned with the band.

Reduce the complete band and marks to .25 opacity inside the visible bird box, including the static picture's box.
The route reaches the centre without a hole. Then paint the arrival at the first sure centre: outer disc
`rgba(6,32,15,.55)`, green disc `#46c07a`, white ring and centre. Static routes with multiple samples also get a
solid `#46c07a` end dot, after the box fade; live routes have no end dot.

## Tags

| Part | N at S = 1080 | Minimum |
| --- | ---: | ---: |
| Main / secondary font size | 36 / 32 | 13 / 12 |
| Bird-tag horizontal / vertical padding | 23.04 / 14.04 | 9 / 5 |
| Bird-tag radius / row gap | 25.2 / 4 | 10 / 2 |
| Bracket gap / picture margin | 22 / 12 | 8 / 4 |
| Status dot / glow radius | 4.68 / 7.92 | 3 / 5 |

Font: `ui-rounded,system-ui,sans-serif` (native rounded system equivalent). Main weight 800, `#ffffff`; secondary
weight 400, `rgba(255,255,255,.85)`; both line-height 1.2. Background: `rgba(10,14,12,.76)`. Bird tags have a fixed
1-pixel ring: `rgba(70,192,122,.6)`, or `rgba(255,190,46,.6)` when faint. The dot uses bracket line/glow colours,
centred at `(padX+.16*fontSize,padY+.6*fontSize)`; text starts at `padX+.7*fontSize`. Each row stays on one line;
limit width to picture width minus two margins and ellipsize excess text.

Main row: the visit's species, e.g. `Benteveo`, never the look's score (people are not shown a model's
probability). Empty names or exact
case-insensitive «Sin identificar», «Pájaro» and «Pajarito» become «Pajarito»; retain other species names. Secondary
row: `a ` plus distance text. Live uses the latest distance at or before `now`, never a future look's estimate;
static uses the smallest positive finite `dist.m` among boxed looks. Without a distance, omit the row.

Centre the bird tag above its brackets, then try below. If neither fits, use the app's inside-top fallback:
`top=clamp(box.top+gap,margin,pictureHeight-tagHeight-margin)`. Clamp horizontally to picture margins. Recompute
on picture, look or distance changes, without transitions.

Arrival tag: only «Llegó», main font/background, width measured text plus `2*padX`, height `1.74*fontSize`, radius
half its height. Try below then above the outer node with the bracket gap (centred, shifted left, shifted right),
then right and left, vertically centred. Fallback scans rows from the margin, step `tagHeight+2*margin`, with
node-centred, left, centre and right columns, choosing the valid tag centre nearest the node (first on ties).
Reject candidates outside margins or overlapping the node, bird box or bird tag with margin, or any full-route
segment inflated by `glowWidth/2+margin`. Omit the tag if none fits.

## Brackets and timing

Match [`bird-marker.js`](../app/js/screens/bird-marker.js): four rounded elbows/caps/joins, scale
`k=max(1,36*s/13)`, arm `min(18*k,.34*min(boxWidth,boxHeight))`, radius `min(.55*arm,10*k)`. Stroke widths
`9*k`, `5*k`, `3*k` use `rgba(70,192,122,.35)`, `rgba(0,0,0,.45)`, `#46c07a`. Faint uses `#ffbe2e` and
`rgba(255,190,46,.35)`, plus a rounded perimeter of width `1.5*k`, dash/gap `6*k`/`5*k`.

Equivalently, glow/edge/line have N = 324/13, 180/13, 108/13 and minima 9, 5, 3; arm cap N = 648/13, minimum 18;
radius cap N = 360/13, minimum 10 (then their box/arm limits). Dash width N = 54/13, minimum 1.5; dash/gap
N = 216/13, 180/13, minima 6, 5. No blur or marker animation.

Nothing in the route appears before the first sure look. The node and «Llegó» fade together over .25 video seconds:
`u=clamp((now-arrivalTime)/.25,0,1)`, alpha `u*u*(3-2*u)`. Static routes show arrival immediately, including a
single-look visit. Nothing pulses. Pause/seek derives drawing from video time. Normal playback repaints on animation
frames; cache geometry, mark positions and text layout outside the loop and reuse scratch state.
Cache the picture rectangle on resize or layout changes; playback frames do not read `getBoundingClientRect`.

With `prefers-reduced-motion:reduce`, reveal arrival immediately and start no animation-frame loop. Redraw only as
video time, look or picture size changes. Do not animate brackets, tags or dashes.
