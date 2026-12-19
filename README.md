# Hilal

When can you first see the new crescent moon? Pick a Hijri month and a place, and this page works out the evening. It calculates everything in your browser from the orbits of the Sun and Moon, with no stored dates and no API.

![The Hilal dial: Ramadan 1448 begins on Tuesday 9 February 2027 in Abu Dhabi](docs/screenshot.jpg)

**Reading the dial**

- **Outer ring:** the Hijri months. Turn it, or tap a month.
- **Moon ring:** every evening from one new moon to the next, as the real Moon in its real phase. Move the hand round it. The gold marks show how easy the first five crescents are to see.
- **Hour ring:** noon at the top, midnight at the bottom. The colours are the sky at that hour, and the bright line shows when the Moon is up.
- **Centre:** that night's Moon, tilted the way it hangs over the place you chose.

The Moon is drawn from NASA's map of its colour and height. Each pixel is lit from the Sun's true direction, so craters throw shadows along the edge of night.

Both rings also work with Tab and the arrow keys.

![A world map of where the crescent can be seen](docs/second.jpg)

Open `index.html` through any static server:

```sh
python3 -m http.server 8000
```

## What it computes

For a chosen Hijri month the page finds the conjunction, then for each evening
and each place:

1. **Conjunction.** The Moon's and Sun's apparent ecliptic longitudes are
   differenced and the crossing found by Newton iteration, seeded from Meeus'
   mean-phase formula. Accurate to about a minute against published new-moon
   times.
2. **Sunset, then moonset.** Sunset is where the Sun's centre reaches −0.833°
   (refraction plus solar semi-diameter). Moonset uses `0.7275·π − 0.566°`, so
   it tracks the Moon's own horizontal parallax, and is compared with the
   Moon's geocentric altitude. Both are bracketed on a
   coarse scan and then bisected. The gap between them is the **lag**.
3. **Geometry at best time.** Positions are re-evaluated at
   `sunset + 4⁄9 · lag` (Yallop's best time) and reduced to the observer by
   subtracting their position vector on the IAU 1976 ellipsoid — exact
   parallax, no small-angle approximation and no polar singularity. That gives
   ARCV, DAZ, ARCL and the crescent width W.
4. **The criterion**, either of:
   - **Odeh (2004)**, as used by ICOP:
     `V = ARCV − (7.1651 − 6.3226 W + 0.7319 W² − 0.1018 W³)`,
     with zones at V ≥ 5.65 / 2 / −0.96.
   - **Yallop (1997)** q-test:
     `q = [ARCV − (11.8371 − 6.3226 W′ + 0.7319 W′² − 0.1018 W′³)] / 10`,
     with classes A–F.

The world map solves the criterion independently at 15 300 grid points
(2° × 2°, latitudes ±84°) per evening, classifies at raster resolution from the
interpolated field, and draws zone boundaries with marching squares. The work
is time-sliced across animation frames so the page stays responsive.

## Accuracy

The ephemeris is a truncated series: orbital elements plus the twelve largest
perturbations in lunar longitude, five in latitude and two in distance.

| Quantity | Checked against | Error |
|---|---|---|
| Moon longitude | Meeus ex. 47.a (1992-04-12) | 1.2′ |
| Moon latitude | Meeus ex. 47.a | 0.6′ |
| Moon distance | Meeus ex. 47.a | 330 km (0.09%) |
| Sun longitude | Meeus ex. 25.b (1992-10-13) | 4″ |
| New moon | 2000-01-06, 2025-03-29, 2026-02-17 | ≤ 1 min |

That moves sunset and moonset by a second or two and the criterion value by a
few hundredths — far below the real uncertainty, which is atmospheric.

A criterion predicts *visibility*, not a ruling. Authorities variously begin the
month on sighting, on calculated visibility, or on a fixed calendar such as
Umm al-Qura, and those can disagree by a day.

## Layout

```
index.html          markup
styles.css          design tokens and layout
src/astro.js        the ephemeris and both criteria — no DOM, no dependencies
src/dial.js         the dial: month ring, moon ring, hour ring, lit Moon
src/moon.js         the near side of the Moon; generated, do not edit
src/app.js          UI, map raster, contours, sky diagram, charts
src/cities.js       observing sites with IANA time zones
src/basemap.js      generated; do not edit
tools/build-basemap.py
tools/build-moon.py
fonts/              Uncut Sans (SIL OFL) and The Year of Handicrafts (free for personal & commercial use)
```

`src/astro.js` is standalone and runs under Node:

```js
require("./src/astro.js");
Astro.evaluate(Astro.julianDay(2026, 2, 18, 0), 24.4539, 54.3773, 0);
```

### Regenerating the basemap

`src/basemap.js` holds Natural Earth 110 m coastlines and borders (public
domain), reprojected to plate carrée on a 2000 × 1000 canvas and simplified
with Douglas–Peucker. To rebuild:

```sh
curl -sLO https://raw.githubusercontent.com/martynafford/natural-earth-geojson/master/110m/physical/ne_110m_land.json
curl -sLO https://raw.githubusercontent.com/martynafford/natural-earth-geojson/master/110m/cultural/ne_110m_admin_0_countries.json
python3 tools/build-basemap.py ne_110m_land.json ne_110m_admin_0_countries.json src/basemap.js
```

### Regenerating the Moon

`src/moon.js` is cut from NASA's [CGI Moon Kit](https://svs.gsfc.nasa.gov/4720) (public domain). To rebuild it with numpy and pillow installed:

```sh
B=https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720
curl -sLO $B/lroc_color_16bit_srgb_4k.tif
curl -sLO $B/ldem_4_uint.tif
python3 tools/build-moon.py lroc_color_16bit_srgb_4k.tif ldem_4_uint.tif src/moon.js
```

## Map colours

The default **Moonlight** ramp is a single-hue ordinal scale validated for this
dark surface: monotone lightness, step gaps ≥ 0.06 L, and the step nearest the
surface clearing 2:1 contrast.

**ICOP convention** (green / magenta / blue / red) is offered as an opt-in
because it is what the published ICOP maps use. Green against red is not
separable under deuteranopia, so the map always carries zone boundary contours,
a hover readout naming the zone, and a table view — identity never rests on
colour alone.

## Sources

- M. Odeh, *New criterion for lunar crescent visibility*, Experimental
  Astronomy **18** (2004) 39–64.
- B. D. Yallop, *A method for predicting the first sighting of the new crescent
  Moon*, NAO Technical Note No. 69, HM Nautical Almanac Office (1997).
- J. Meeus, *Astronomical Algorithms*, 2nd ed.
- Natural Earth, 110 m physical and cultural vectors (public domain).
- NASA Scientific Visualization Studio, CGI Moon Kit (public domain).
