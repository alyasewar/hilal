/* app.js — UI, map rendering and figures for the crescent visibility atlas. */
(function () {
  "use strict";

  var A = window.Astro;
  var CITIES = window.CITIES;
  var BASEMAP = window.BASEMAP;

  var MONTHS = [
    "Muharram",
    "Safar",
    "Rabi‘ al-Awwal",
    "Rabi‘ al-Thani",
    "Jumada al-Ula",
    "Jumada al-Akhira",
    "Rajab",
    "Sha‘ban",
    "Ramadan",
    "Shawwal",
    "Dhu al-Qa‘da",
    "Dhu al-Hijja",
  ];

  var MONTHS_AR = ["محرم", "صفر", "ربيع الأول", "ربيع الآخر", "جمادى الأولى", "جمادى الآخرة",
    "رجب", "شعبان", "رمضان", "شوال", "ذو القعدة", "ذو الحجة"];

  // Map grid resolution. 2 degrees keeps a full solve under ~1 s while still
  // resolving the visibility bands, which are hundreds of kilometres wide.
  var STEP = 2;
  var LAT_MAX = 84;
  var GRID_NX = Math.round(360 / STEP);
  var GRID_NY = Math.round((2 * LAT_MAX) / STEP) + 1;
  var RASTER_W = 760;
  var RASTER_H = 380;

  var $ = function (id) { return document.getElementById(id); };

  var state = {
    month: 9,
    year: 1448,
    cityIndex: 0,
    lat: 0,
    lon: 0,
    elev: 0,
    criterion: "odeh",
    evening: 0,
    eveningAuto: true,
    grid: null,
    evenings: [],
    conjunction: 0,
    runToken: 0,
  };

  /* ------------------------------------------------------------- utilities */

  function zonesFor(criterion) {
    return criterion === "yallop" ? A.YALLOP_ZONES : A.ODEH_ZONES;
  }

  // Visibility zones, coarsest-first, as the four ordinal buckets the map
  // paints. Yallop's six classes collapse onto the same four outcomes.
  function buckets(criterion) {
    if (criterion === "yallop") {
      return [
        { min: -Infinity, varName: "--z0", label: "Not visible", detail: "q ≤ −0.232" },
        { min: -0.232, varName: "--z1", label: "Telescope only", detail: "−0.232 < q ≤ −0.160" },
        { min: -0.16, varName: "--z2", label: "Optics to find it", detail: "−0.160 < q ≤ −0.014" },
        { min: -0.014, varName: "--z3", label: "Naked eye", detail: "q > −0.014" },
      ];
    }
    return [
      { min: -Infinity, varName: "--z0", label: "Not visible", detail: "V < −0.96" },
      { min: -0.96, varName: "--z1", label: "Optical aid only", detail: "−0.96 ≤ V < 2" },
      { min: 2, varName: "--z2", label: "Optics, eye may follow", detail: "2 ≤ V < 5.65" },
      { min: 5.65, varName: "--z3", label: "Naked eye", detail: "V ≥ 5.65" },
    ];
  }

  function bucketIndex(criterion, value) {
    var b = buckets(criterion);
    for (var i = b.length - 1; i >= 0; i--) {
      if (value >= b[i].min) return i;
    }
    return 0;
  }

  var cssCache = {};
  function cssVar(name) {
    if (!(name in cssCache)) {
      cssCache[name] = getComputedStyle(document.body)
        .getPropertyValue(name)
        .trim();
    }
    return cssCache[name];
  }

  function bucketColor(i) {
    return cssVar(buckets(state.criterion)[i].varName);
  }

  function hexToRgb(hex) {
    var h = hex.replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function site() {
    return { lat: state.lat, lon: state.lon, elev: state.elev };
  }

  function siteName() {
    var c = CITIES[state.cityIndex];
    if (c && Math.abs(c.lat - state.lat) < 1e-6 && Math.abs(c.lon - state.lon) < 1e-6) {
      return c.name;
    }
    return (
      Math.abs(state.lat).toFixed(2) + "°" + (state.lat >= 0 ? "N" : "S") + " " +
      Math.abs(state.lon).toFixed(2) + "°" + (state.lon >= 0 ? "E" : "W")
    );
  }

  function siteTz() {
    var c = CITIES[state.cityIndex];
    if (c && Math.abs(c.lat - state.lat) < 1e-6 && Math.abs(c.lon - state.lon) < 1e-6) {
      return c.tz;
    }
    return null; // fall back to a longitude-derived offset
  }

  function jdToDate(jd) {
    // Julian Day (UT) -> JS Date. 2440587.5 is the Unix epoch.
    return new Date((jd - 2440587.5) * 86400000);
  }

  function fmtTime(jd) {
    if (jd == null || !isFinite(jd)) return "—";
    var tz = siteTz();
    if (tz) {
      try {
        return new Intl.DateTimeFormat("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: tz,
        }).format(jdToDate(jd));
      } catch (e) {
        /* fall through to the offset form */
      }
    }
    var offset = Math.round(state.lon / 15);
    var c = A.calendarDate(jd + offset / 24);
    var h = Math.floor(c.hours);
    var m = Math.round((c.hours - h) * 60);
    if (m === 60) { m = 0; h = (h + 1) % 24; }
    return pad(h) + ":" + pad(m);
  }

  function fmtDate(jd, opts) {
    if (jd == null || !isFinite(jd)) return "—";
    var tz = siteTz();
    var o = Object.assign(
      { weekday: "long", day: "numeric", month: "long", year: "numeric" },
      opts || {}
    );
    if (tz) o.timeZone = tz;
    try {
      return new Intl.DateTimeFormat("en-GB", o).format(jdToDate(jd));
    } catch (e) {
      var c = A.calendarDate(jd);
      return c.day + "/" + c.month + "/" + c.year;
    }
  }

  function fmtUtc(jd) {
    var c = A.calendarDate(jd);
    var h = Math.floor(c.hours);
    var m = Math.round((c.hours - h) * 60);
    if (m === 60) { m = 0; h += 1; }
    return (
      c.year + "-" + pad(c.month) + "-" + pad(c.day) + " " +
      pad(h) + ":" + pad(m) + " UT"
    );
  }

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function num(v, digits, unit) {
    if (v == null || !isFinite(v)) return "—";
    return v.toFixed(digits == null ? 2 : digits) + (unit || "");
  }

  function signed(v, digits) {
    if (v == null || !isFinite(v)) return "—";
    return (v >= 0 ? "+" : "") + v.toFixed(digits == null ? 2 : digits);
  }

  function compass(az) {
    if (!isFinite(az)) return "";
    var names = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW",
      "SW", "WSW", "W", "WNW", "NW", "NNW"];
    return names[Math.round(A.rev(az) / 22.5) % 16];
  }

  /* ------------------------------------------------------------- starfield */

  function drawStars() {
    var canvas = $("stars");
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = window.innerWidth;
    var h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    var ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    var count = Math.round((w * h) / 7000);
    // Deterministic placement so the field does not reshuffle on resize.
    var seed = 20260218;
    function rnd() {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    }
    for (var i = 0; i < count; i++) {
      var x = rnd() * w;
      var y = rnd() * h;
      var r = 0.3 + rnd() * rnd() * 1.5;
      var a = 0.2 + rnd() * 0.6;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(226, 232, 255," + a.toFixed(2) + ")";
      ctx.fill();
    }
  }

  /* --------------------------------------------------------- map base layer */

  function buildBasemap() {
    var land = $("landLayer");
    var landCase = $("landCase");
    var borders = $("borderLayer");
    var grat = $("graticule");
    var svgNs = "http://www.w3.org/2000/svg";

    // Coastlines are cased — a dark halo under a bright hairline — so they
    // stay legible over both the brightest and the darkest visibility bands.
    BASEMAP.land.forEach(function (d) {
      var c = document.createElementNS(svgNs, "path");
      c.setAttribute("d", d);
      landCase.appendChild(c);
      var p = document.createElementNS(svgNs, "path");
      p.setAttribute("d", d);
      land.appendChild(p);
    });
    BASEMAP.borders.forEach(function (d) {
      var p = document.createElementNS(svgNs, "path");
      p.setAttribute("d", d);
      borders.appendChild(p);
    });

    for (var lat = -60; lat <= 60; lat += 30) {
      var y = ((90 - lat) / 180) * 1000;
      var l = document.createElementNS(svgNs, "line");
      l.setAttribute("x1", 0);
      l.setAttribute("x2", 2000);
      l.setAttribute("y1", y);
      l.setAttribute("y2", y);
      if (lat === 0) l.setAttribute("class", "equator");
      grat.appendChild(l);
    }
    for (var lon = -150; lon <= 150; lon += 30) {
      var x = ((lon + 180) / 360) * 2000;
      var v = document.createElementNS(svgNs, "line");
      v.setAttribute("x1", x);
      v.setAttribute("x2", x);
      v.setAttribute("y1", 0);
      v.setAttribute("y2", 1000);
      grat.appendChild(v);
    }
  }

  /* -------------------------------------------------------- grid + raster */

  function eveningJd(offset) {
    var start = Math.floor(state.conjunction - 0.5) + 0.5;
    return start + offset;
  }

  // Solves the grid in time-sliced chunks so the page stays responsive, then
  // paints. `token` lets a newer request cancel this one.
  function computeGrid(token, done) {
    var jd = eveningJd(state.evening);
    var values = new Float32Array(GRID_NX * GRID_NY);
    var criterion = state.criterion;
    var iy = 0;
    $("mapBusy").classList.add("on");

    function chunk() {
      if (token !== state.runToken) return;
      var deadline = performance.now() + 26;
      while (iy < GRID_NY) {
        var lat = LAT_MAX - iy * STEP;
        for (var ix = 0; ix < GRID_NX; ix++) {
          var lon = -180 + ix * STEP;
          values[iy * GRID_NX + ix] = A.gridValue(jd, lat, lon, criterion);
        }
        iy++;
        if (performance.now() > deadline) break;
      }
      if (iy < GRID_NY) {
        requestAnimationFrame(chunk);
        return;
      }
      $("mapBusy").classList.remove("on");
      state.grid = {
        values: values,
        nx: GRID_NX,
        ny: GRID_NY,
        step: STEP,
        latMax: LAT_MAX,
        criterion: criterion,
        jd: jd,
      };
      paintGrid();
      if (done) done();
    }
    requestAnimationFrame(chunk);
  }

  // Bilinear sample of the value field. There is a genuine discontinuity at
  // the date line (the "evening of" a civil date differs by a day across it),
  // so samples are clamped rather than wrapped.
  function sampleGrid(lat, lon) {
    var g = state.grid;
    if (!g) return NaN;
    var fy = (g.latMax - lat) / g.step;
    var fx = (lon + 180) / g.step;
    if (fy < 0 || fy > g.ny - 1) return NaN;
    var x0 = Math.floor(fx);
    var y0 = Math.floor(fy);
    var x1 = Math.min(x0 + 1, g.nx - 1);
    var y1 = Math.min(y0 + 1, g.ny - 1);
    x0 = Math.max(0, Math.min(x0, g.nx - 1));
    y0 = Math.max(0, Math.min(y0, g.ny - 1));
    var tx = fx - x0;
    var ty = fy - y0;
    var v00 = g.values[y0 * g.nx + x0];
    var v10 = g.values[y0 * g.nx + x1];
    var v01 = g.values[y1 * g.nx + x0];
    var v11 = g.values[y1 * g.nx + x1];
    if (isNaN(v00) || isNaN(v10) || isNaN(v01) || isNaN(v11)) {
      // Near a polar edge, fall back to the nearest valid corner.
      var near = ty < 0.5 ? (tx < 0.5 ? v00 : v10) : (tx < 0.5 ? v01 : v11);
      return near;
    }
    return (
      v00 * (1 - tx) * (1 - ty) +
      v10 * tx * (1 - ty) +
      v01 * (1 - tx) * ty +
      v11 * tx * ty
    );
  }

  function paintGrid() {
    var g = state.grid;
    if (!g) return;
    var canvas = $("zoneCanvas");
    canvas.width = RASTER_W;
    canvas.height = RASTER_H;
    var ctx = canvas.getContext("2d");
    var img = ctx.createImageData(RASTER_W, RASTER_H);
    var data = img.data;

    var b = buckets(g.criterion);
    var colors = b.map(function (x) { return hexToRgb(cssVar(x.varName)); });
    var nullColor = hexToRgb(cssVar("--z-null"));

    // Classify at raster resolution from the interpolated field: zone edges
    // stay crisp instead of being blurred by colour interpolation.
    for (var py = 0; py < RASTER_H; py++) {
      var lat = 90 - ((py + 0.5) / RASTER_H) * 180;
      for (var px = 0; px < RASTER_W; px++) {
        var lon = -180 + ((px + 0.5) / RASTER_W) * 360;
        var o = (py * RASTER_W + px) * 4;
        var v = sampleGrid(lat, lon);
        if (isNaN(v)) {
          if (Math.abs(lat) > LAT_MAX) continue; // outside the solved band
          data[o] = nullColor[0];
          data[o + 1] = nullColor[1];
          data[o + 2] = nullColor[2];
          data[o + 3] = 150;
          continue;
        }
        var bi = bucketIndex(g.criterion, v);
        var c = colors[bi];
        data[o] = c[0];
        data[o + 1] = c[1];
        data[o + 2] = c[2];
        data[o + 3] = 214;
      }
    }
    ctx.putImageData(img, 0, 0);
    drawContours();
    renderGridTable();
  }

  /* ----------------------------------------------------- contour extraction */

  function marchingSquares(g, threshold) {
    var segs = [];
    function interp(a, b, va, vb) {
      var t = (threshold - va) / (vb - va);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    for (var iy = 0; iy < g.ny - 1; iy++) {
      for (var ix = 0; ix < g.nx - 1; ix++) {
        var v = [
          g.values[iy * g.nx + ix],
          g.values[iy * g.nx + ix + 1],
          g.values[(iy + 1) * g.nx + ix + 1],
          g.values[(iy + 1) * g.nx + ix],
        ];
        if (v.some(isNaN)) continue;
        var lonL = -180 + ix * g.step;
        var lonR = lonL + g.step;
        var latT = g.latMax - iy * g.step;
        var latB = latT - g.step;
        var p = [
          toXy(lonL, latT),
          toXy(lonR, latT),
          toXy(lonR, latB),
          toXy(lonL, latB),
        ];
        var code =
          (v[0] > threshold ? 8 : 0) +
          (v[1] > threshold ? 4 : 0) +
          (v[2] > threshold ? 2 : 0) +
          (v[3] > threshold ? 1 : 0);
        var top = function () { return interp(p[0], p[1], v[0], v[1]); };
        var right = function () { return interp(p[1], p[2], v[1], v[2]); };
        var bottom = function () { return interp(p[3], p[2], v[3], v[2]); };
        var left = function () { return interp(p[0], p[3], v[0], v[3]); };
        switch (code) {
          case 1: case 14: segs.push([left(), bottom()]); break;
          case 2: case 13: segs.push([bottom(), right()]); break;
          case 3: case 12: segs.push([left(), right()]); break;
          case 4: case 11: segs.push([top(), right()]); break;
          case 6: case 9: segs.push([top(), bottom()]); break;
          case 7: case 8: segs.push([left(), top()]); break;
          case 5: segs.push([left(), top()]); segs.push([bottom(), right()]); break;
          case 10: segs.push([left(), bottom()]); segs.push([top(), right()]); break;
          default: break;
        }
      }
    }
    return segs;
  }

  function toXy(lon, lat) {
    return [((lon + 180) / 360) * 2000, ((90 - lat) / 180) * 1000];
  }

  function segsToPath(segs) {
    var d = "";
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      d +=
        "M" + s[0][0].toFixed(1) + "," + s[0][1].toFixed(1) +
        "L" + s[1][0].toFixed(1) + "," + s[1][1].toFixed(1);
    }
    return d;
  }

  function drawContours() {
    var layer = $("contourLayer");
    layer.textContent = "";
    var g = state.grid;
    if (!g) return;
    var svgNs = "http://www.w3.org/2000/svg";
    var b = buckets(g.criterion);
    // One line per zone edge; the naked-eye edge is drawn brighter because it
    // is the boundary most people are actually looking for.
    for (var i = 1; i < b.length; i++) {
      var segs = marchingSquares(g, b[i].min);
      if (!segs.length) continue;
      var path = document.createElementNS(svgNs, "path");
      path.setAttribute("d", segsToPath(segs));
      if (i === b.length - 1) path.setAttribute("class", "bright");
      layer.appendChild(path);
    }
  }

  /* --------------------------------------------------------------- markers */

  function drawMarkers() {
    var layer = $("markerLayer");
    layer.textContent = "";
    var svgNs = "http://www.w3.org/2000/svg";
    var xy = toXy(state.lon, state.lat);

    ["halo", "halo-inner"].forEach(function (cls) {
      var halo = document.createElementNS(svgNs, "circle");
      halo.setAttribute("cx", xy[0]);
      halo.setAttribute("cy", xy[1]);
      halo.setAttribute("r", 16);
      halo.setAttribute("class", cls);
      layer.appendChild(halo);
    });

    var dot = document.createElementNS(svgNs, "circle");
    dot.setAttribute("cx", xy[0]);
    dot.setAttribute("cy", xy[1]);
    dot.setAttribute("r", 6);
    dot.setAttribute("class", "dot");
    layer.appendChild(dot);

    var label = document.createElementNS(svgNs, "text");
    var right = xy[0] < 1700;
    label.setAttribute("x", xy[0] + (right ? 24 : -24));
    label.setAttribute("y", xy[1] + 7);
    label.setAttribute("text-anchor", right ? "start" : "end");
    label.textContent = siteName();
    layer.appendChild(label);
  }

  /* ----------------------------------------------------------- map hovering */

  function stageLatLon(event) {
    var stage = $("mapStage");
    var r = stage.getBoundingClientRect();
    var fx = (event.clientX - r.left) / r.width;
    var fy = (event.clientY - r.top) / r.height;
    return { lat: 90 - fy * 180, lon: -180 + fx * 360, fx: fx, fy: fy };
  }

  function setupMapInteraction() {
    var stage = $("mapStage");
    var tip = $("mapTip");

    stage.addEventListener("mousemove", function (e) {
      var p = stageLatLon(e);
      var v = sampleGrid(p.lat, p.lon);
      tip.style.left = p.fx * 100 + "%";
      tip.style.top = p.fy * 100 + "%";
      var coord =
        Math.abs(p.lat).toFixed(1) + "°" + (p.lat >= 0 ? "N" : "S") + "  " +
        Math.abs(p.lon).toFixed(1) + "°" + (p.lon >= 0 ? "E" : "W");
      if (isNaN(v)) {
        tip.innerHTML =
          '<div class="tip-coord">' + coord + "</div>" +
          '<div class="tip-zone">No setting event</div>' +
          '<div class="tip-val">Sun or Moon stays up</div>';
      } else {
        var bi = bucketIndex(state.criterion, v);
        var b = buckets(state.criterion)[bi];
        tip.innerHTML =
          '<div class="tip-coord">' + coord + "</div>" +
          '<div class="tip-zone"><span class="sw" style="background:' +
          bucketColor(bi) + '"></span>' + b.label + "</div>" +
          '<div class="tip-val">' +
          (state.criterion === "yallop" ? "q = " : "V = ") +
          v.toFixed(2) + "</div>";
      }
      tip.hidden = false;
    });

    stage.addEventListener("mouseleave", function () {
      tip.hidden = true;
    });

    stage.addEventListener("click", function (e) {
      var p = stageLatLon(e);
      state.lat = Math.max(-89, Math.min(89, Math.round(p.lat * 100) / 100));
      state.lon = Math.round(p.lon * 100) / 100;
      state.elev = 0;
      state.cityIndex = -1;
      $("lat").value = state.lat;
      $("lon").value = state.lon;
      $("city").value = "-1";
      renderSite();
      drawMarkers();
    });
  }

  /* ------------------------------------------------------------ table view */

  function renderGridTable() {
    var host = $("mapTable");
    if (host.hidden) return;
    var g = state.grid;
    if (!g) return;
    var lats = [60, 40, 20, 0, -20, -40];
    var lons = [-150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150];
    var label = g.criterion === "yallop" ? "q" : "V";
    var html =
      '<table><caption class="visually-hidden">Criterion value ' + label +
      " sampled every 30 degrees of longitude</caption><thead><tr><th>lat \\ lon</th>";
    lons.forEach(function (lo) {
      html += "<th>" + (lo >= 0 ? lo + "°E" : -lo + "°W") + "</th>";
    });
    html += "</tr></thead><tbody>";
    lats.forEach(function (la) {
      html += "<tr><td>" + (la >= 0 ? la + "°N" : -la + "°S") + "</td>";
      lons.forEach(function (lo) {
        var v = sampleGrid(la, lo);
        if (isNaN(v)) {
          html += "<td>—</td>";
        } else {
          var bi = bucketIndex(g.criterion, v);
          html +=
            '<td><span style="color:' + bucketColor(bi) + '">' +
            v.toFixed(1) + "</span></td>";
        }
      });
      html += "</tr>";
    });
    html += "</tbody></table>";
    host.innerHTML = html;
  }

  /* ---------------------------------------------------------- moon drawing */

  // Draws the crescent as it actually hangs in the sky at that site: the
  // illuminated fraction sets the terminator, and the bright limb's position
  // angle minus the parallactic angle sets the tilt.
  function drawCrescent(ctx, cx, cy, R, illum, tiltDeg, opts) {
    var m = -Math.cos(2 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, illum)))));
    // illum = (1 - cos ARCL)/2  =>  cos ARCL = 1 - 2*illum  =>  m = -cos(ARCL)
    m = -(1 - 2 * illum);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(((tiltDeg - 90) * Math.PI) / 180);

    if (opts && opts.glow) {
      var glow = ctx.createRadialGradient(0, 0, R * 0.85, 0, 0, R * 1.75);
      glow.addColorStop(0, "rgba(243, 198, 107, 0.2)");
      glow.addColorStop(1, "rgba(243, 198, 107, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, R * 1.75, 0, Math.PI * 2);
      ctx.fill();
    }

    // Earthshine: the unlit disc, just visible against the sky.
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fillStyle = (opts && opts.dark) || "rgba(136, 150, 196, 0.07)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, R, -Math.PI / 2, Math.PI / 2, false);
    if (m < 0) {
      ctx.ellipse(0, 0, R * Math.abs(m), R, 0, Math.PI / 2, -Math.PI / 2, true);
    } else {
      ctx.ellipse(0, 0, R * Math.abs(m), R, 0, Math.PI / 2, (3 * Math.PI) / 2, false);
    }
    ctx.closePath();
    var lit = ctx.createLinearGradient(R * 0.2, -R, -R * 0.6, R);
    lit.addColorStop(0, "#fff6e2");
    lit.addColorStop(0.55, "#f3c66b");
    lit.addColorStop(1, "#c98a2a");
    ctx.fillStyle = lit;
    ctx.fill();
    ctx.restore();
  }

  function parallacticAngle(r) {
    // q = atan2(sin H, tan(phi) cos(dec) - sin(dec) cos H)
    var H = r.moonHa * A.D2R;
    var dec = r.moonDec * A.D2R;
    var phi = state.lat * A.D2R;
    return (
      Math.atan2(
        Math.sin(H),
        Math.tan(phi) * Math.cos(dec) - Math.sin(dec) * Math.cos(H)
      ) * A.R2D
    );
  }

  /* ------------------------------------------------------------------ dial */

  // Hours between UT and the clock at the chosen place.
  function clockOffset(jd) {
    var tz = siteTz();
    if (!tz) return Math.round(state.lon / 15);
    var d = jdToDate(jd);
    var p = {};
    new Intl.DateTimeFormat("en-GB", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric",
      day: "numeric", hour: "numeric", minute: "numeric",
    }).formatToParts(d).forEach(function (x) { p[x.type] = +x.value; });
    var wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    return Math.round((wall - d.getTime()) / 900000) / 4;
  }

  // The Moon's tilt over this place: where the Sun lies from it, against "up".
  function moonTilt(jd) {
    var sun = A.sunEquatorial(jd);
    var moon = A.moonEquatorial(jd);
    var limb = Math.atan2(
      Math.cos(sun.dec * A.D2R) * Math.sin((sun.ra - moon.ra) * A.D2R),
      Math.sin(sun.dec * A.D2R) * Math.cos(moon.dec * A.D2R) -
        Math.cos(sun.dec * A.D2R) * Math.sin(moon.dec * A.D2R) * Math.cos((sun.ra - moon.ra) * A.D2R)
    ) * A.R2D;
    var topo = A.topocentric(moon, jd, state.lat, state.lon, state.elev);
    var up = parallacticAngle({ moonHa: A.horizontal(topo, jd, state.lat, state.lon).ha, moonDec: topo.dec });
    // limb angles run anticlockwise from "up"; the screen turns clockwise
    return A.rev(limb - up);
  }

  function crossing(f, jdA, jdB) {
    var a = jdA, b = jdB, fa = f(a);
    for (var i = 0; i < 22; i++) {
      var m = (a + b) / 2, fm = f(m);
      if (fm > 0 === fa > 0) { a = m; fa = fm; } else b = m;
    }
    return (a + b) / 2;
  }

  var dial = null;
  var dialDay = 0;
  var dialFirst = -1;

  function nextConjunction() {
    return A.nearestNewMoon(state.conjunction + 29.53);
  }

  function dayDetails(day) {
    var midnight = eveningJd(day); // 00:00 UT of that date
    var noon = midnight + 0.5 - clockOffset(midnight + 0.5) / 24;
    var N = 144;
    var sun = [], moon = [];
    var sunF = function (t) { return A.sunAltitude(t, state.lat, state.lon) + 0.8333; };
    var moonF = function (t) { return A.moonAboveSet(t, state.lat, state.lon); };
    var out = { sun: sun, moon: moon, sunset: null, sunrise: null, moonset: null, moonrise: null };
    for (var i = 0; i <= N; i++) {
      sun.push(sunF(noon + i / N));
      moon.push(moonF(noon + i / N));
      if (!i) continue;
      var a = noon + (i - 1) / N, b = noon + i / N;
      if (sun[i - 1] > 0 && sun[i] <= 0) out.sunset = crossing(sunF, a, b);
      if (sun[i - 1] <= 0 && sun[i] > 0) out.sunrise = crossing(sunF, a, b);
      if (moon[i - 1] > 0 && moon[i] <= 0) out.moonset = crossing(moonF, a, b);
      if (moon[i - 1] <= 0 && moon[i] > 0) out.moonrise = crossing(moonF, a, b);
    }
    // a growing Moon is seen at dusk, a shrinking one at dawn
    var elong = dial ? dial.data.evenings[day].elong : 0;
    var look = (elong < 180 ? out.sunset : out.sunrise) || noon + 0.25;
    var t = moonTilt(look);
    // the drawing has its lit side to the right (270) when growing, left (90) when shrinking
    out.tilt = ((elong < 180 ? 270 : 90) - t) * A.D2R;
    out.lit = (1 - Math.cos(elong * A.D2R)) / 2;
    var night = dialFirst >= 0 ? day - dialFirst + 1 : 0;
    out.title = night > 0 ? "Night " + night : "Before sighting";
    out.sub = fmtDate(midnight + 0.5, { weekday: "short", month: "short", year: undefined });
    return out;
  }

  function renderDial() {
    var start = eveningJd(0);
    var count = Math.round(Math.floor(nextConjunction() - 0.5) + 0.5 - start);
    var eye = A.firstVisibleEvening(state.conjunction, state.lat, state.lon, {
      criterion: state.criterion, nakedEye: true,
    });
    dialFirst = eye ? eye.offsetDays : -1;
    var evenings = [];
    for (var i = 0; i < count; i++) {
      var t = start + i + 0.75 - state.lon / 360; // about sunset
      var e = state.evenings[i];
      evenings.push({
        elong: A.rev(A.moonEcliptic(t).lon - A.sunEcliptic(t).lon),
        color: i < 5 ? (e && isFinite(e.value) ? bucketColor(bucketIndex(state.criterion, e.value)) : "#3a4262") : null,
      });
    }
    // the evening of the conjunction can fall just before it
    if (evenings[0].elong > 180) evenings[0].elong = 0.5;
    dialDay = Math.min(dialDay, count - 1);
    if (!dial) {
      dial = new window.Dial($("dial"), {
        hours: dayDetails,
        onDay: function (d, done) { pickDay(d, done); },
        onMonth: turnMonth,
        onReady: renderTonight,
      });
    }
    dial.set(state.month, { evenings: evenings }, dialDay);
    $("dialDay").max = String(count - 1);
    $("dialMonth").value = String(state.month);
    $("dialMonth").setAttribute("aria-valuetext", MONTHS[state.month - 1] + " " + state.year);
    renderDay();
  }

  // The real Moon, right now, in the header.
  function renderTonight(d) {
    var jd = Date.now() / 86400000 + 2440587.5;
    var elong = A.rev(A.moonEcliptic(jd).lon - A.sunEcliptic(jd).lon);
    var c = $("nowMoon"), ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(d.miniAt(elong), 0, 0, c.width, c.height);
    $("nowText").textContent = Math.round((1 - Math.cos(elong * A.D2R)) / 2 * 100) + "% lit";
  }

  // The header marks the part of the page you are in.
  function followPage() {
    var links = Array.from(document.querySelectorAll(".topnav a"));
    var parts = links.map(function (a) { return document.querySelector(a.getAttribute("href")); });
    var queued = false;
    function look() {
      queued = false;
      var line = window.innerHeight * 0.4, at = 0;
      parts.forEach(function (p, i) { if (p.getBoundingClientRect().top < line) at = i; });
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) at = parts.length - 1;
      links.forEach(function (a, i) {
        if (i === at) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
      });
    }
    window.addEventListener("scroll", function () { if (!queued) { queued = true; requestAnimationFrame(look); } }, { passive: true });
    look();
  }

  function renderDay() {
    var d = dial.info;
    $("dialDay").value = String(dialDay);
    $("dialDay").setAttribute("aria-valuetext", d.title + ", evening of " + d.sub);
    $("dayTitle").textContent = "Evening of " +
      fmtDate(eveningJd(dialDay) + 0.5, { weekday: "long", day: "numeric", month: "long", year: undefined });
    $("dayStats").innerHTML = [
      ["Sunset", fmtTime(d.sunset)],
      ["Moonset", fmtTime(d.moonset)],
      ["Moonrise", fmtTime(d.moonrise)],
      ["Lit", (d.lit * 100).toFixed(d.lit < 0.1 ? 1 : 0) + "%"],
    ].map(function (x) { return "<div><dt>" + x[0] + "</dt><dd>" + x[1] + "</dd></div>"; }).join("");
    var note = "";
    var e = state.evenings[dialDay];
    if (e && e.result.ok) {
      var bi = isFinite(e.value) ? bucketIndex(state.criterion, e.value) : -1;
      note = '<span class="sw" style="background:' + (bi < 0 ? "#3a4262" : bucketColor(bi)) + '"></span>' +
        (bi < 0 ? "The Moon sets before the Sun, so there is nothing to see."
          : ["The crescent is too thin to see.", "Only a telescope can show the crescent.",
             "Find it with binoculars first, then try by eye.",
             "You can see the crescent by eye for part of the " + Math.round(e.result.lagMinutes) + " minutes between sunset and moonset."][bi]);
    }
    if (!note) {
      var elong = dial.data.evenings[dialDay].elong;
      note = d.lit > 0.97 ? "Full, or close to it. The Moon is up for most of the night."
        : elong < 180 ? "Growing. Already up at sunset, and gone by " + fmtTime(d.moonset) + "."
        : d.lit < 0.02 ? "Too close to the Sun to see. The next month is about to begin."
        : "Shrinking. Look after it rises at " + fmtTime(d.moonrise) + ".";
    }
    $("dayNote").innerHTML = note;
  }

  function pickDay(day, done) {
    dialDay = day;
    if (dial.day !== day) dial.setDay(day);
    renderDay();
    if (done && day < state.evenings.length && day !== state.evening) {
      state.evening = day;
      state.eveningAuto = false;
      refresh({ mapOnly: true });
    }
  }

  function turnMonth(by) {
    var total = state.month - 1 + by;
    var year = state.year + Math.floor(total / 12);
    var last = $("year").options.length - 1;
    year = Math.max(+$("year").options[0].value, Math.min(+$("year").options[last].value, year));
    state.month = ((total % 12) + 12) % 12 + 1;
    state.year = year;
    $("month").value = String(state.month);
    $("year").value = String(state.year);
    state.eveningAuto = true;
    refresh();
  }

  /* ----------------------------------------------------------- sky diagram */

  function renderSky(r) {
    var canvas = $("skyCanvas");
    var W = 920;
    var H = 520;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    if (!r || !r.ok) {
      ctx.fillStyle = "rgba(185,192,216,0.75)";
      ctx.font = "21px Uncut, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        "The Sun does not set at this site on this date.",
        W / 2,
        H / 2
      );
      $("skySub").textContent = "—";
      return;
    }

    var pad = { l: 64, r: 28, t: 26, b: 56 };
    var plotW = W - pad.l - pad.r;
    var plotH = H - pad.t - pad.b;

    // Azimuth window centred on the Sun; altitude window around the horizon.
    // When the Moon has already set there is no geometry to frame, so fall
    // back to a neutral window and still draw the horizon and the Sun.
    var daz = isFinite(r.daz) ? r.daz : 0;
    var moonAlt = isFinite(r.moonAltTopo) ? r.moonAltTopo : 0;
    var azSpan = Math.max(18, Math.abs(daz) * 2.4 + 10);
    var altMin = -12;
    var altMax = Math.max(16, moonAlt + 8);

    function X(azRel) { return pad.l + ((azRel + azSpan / 2) / azSpan) * plotW; }
    function Y(alt) {
      return pad.t + ((altMax - alt) / (altMax - altMin)) * plotH;
    }

    var horizonY = Y(0);

    // Ground.
    var ground = ctx.createLinearGradient(0, horizonY, 0, H);
    ground.addColorStop(0, "rgba(12, 10, 20, 0.86)");
    ground.addColorStop(1, "rgba(6, 6, 12, 1)");
    ctx.fillStyle = ground;
    ctx.fillRect(0, horizonY, W, H - horizonY);

    // Twilight glow sitting on the Sun's azimuth.
    var sunX = X(0);
    var glow = ctx.createRadialGradient(sunX, horizonY, 0, sunX, horizonY, plotW * 0.52);
    glow.addColorStop(0, "rgba(232, 140, 60, 0.42)");
    glow.addColorStop(0.45, "rgba(150, 80, 90, 0.16)");
    glow.addColorStop(1, "rgba(150, 80, 90, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, pad.t - 20, W, horizonY - pad.t + 20);

    // Altitude gridlines.
    ctx.font = "19px Uncut, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (var alt = Math.ceil(altMin / 5) * 5; alt <= altMax; alt += 5) {
      var y = Y(alt);
      ctx.strokeStyle = alt === 0 ? "rgba(255,255,255,0.4)" : "rgba(255,255,255,0.08)";
      ctx.lineWidth = alt === 0 ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
      ctx.fillStyle = alt === 0 ? "rgba(242,244,251,0.85)" : "rgba(130,139,166,0.9)";
      ctx.fillText(alt + "°", pad.l - 10, y);
    }
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(242,244,251,0.85)";
    ctx.fillText("horizon", pad.l + 6, horizonY - 12);

    // Azimuth ticks, labelled with true bearings.
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (var rel = -Math.floor(azSpan / 2 / 5) * 5; rel <= azSpan / 2; rel += 5) {
      var x = X(rel);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, horizonY);
      ctx.stroke();
      var trueAz = A.rev((r.sunAz || 0) - rel);
      ctx.fillStyle = "rgba(130,139,166,0.95)";
      ctx.fillText(Math.round(trueAz) + "°", x, horizonY + 10);
      if (Math.abs(rel) < 2.5) {
        ctx.fillStyle = "rgba(242,244,251,0.8)";
        ctx.fillText(compass(trueAz), x, horizonY + 26);
      }
    }
    ctx.fillStyle = "rgba(130,139,166,0.95)";
    ctx.fillText("azimuth", W / 2, H - 18);

    if (r.moonSetsFirst) {
      ctx.fillStyle = "rgba(242,244,251,0.8)";
      ctx.font = "20px Uncut, sans-serif";
      ctx.fillText(
        "The Moon sets before the Sun — nothing to see at dusk.",
        W / 2,
        pad.t + 24
      );
      $("skySub").textContent = "Moon below the horizon at sunset";
      return;
    }

    var moonRelAz = -daz; // daz = sunAz - moonAz
    var mx = X(moonRelAz);
    var my = Y(moonAlt);
    var sy = Y(r.sunAltAtBest);

    // ARCV, as a vertical drop from the Moon to the Sun's altitude.
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "rgba(243, 198, 107, 0.65)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx, sy);
    ctx.stroke();

    // DAZ, horizontally across to the Sun.
    ctx.strokeStyle = "rgba(110, 168, 255, 0.7)";
    ctx.beginPath();
    ctx.moveTo(mx, sy);
    ctx.lineTo(sunX, sy);
    ctx.stroke();
    ctx.setLineDash([]);

    // ARCL, the direct separation.
    ctx.strokeStyle = "rgba(255,255,255,0.4)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(sunX, sy);
    ctx.stroke();

    // The Sun, below the horizon.
    ctx.beginPath();
    ctx.arc(sunX, sy, 13, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(235, 140, 70, 0.85)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 210, 150, 0.9)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // The Moon, with the real crescent.
    drawCrescent(ctx, mx, my, 17, r.illumination, r.limbAngle - parallacticAngle(r), {
      glow: true,
    });

    // Labels. Placed to avoid the marks they annotate.
    ctx.font = "600 19px Uncut, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(243, 198, 107, 1)";
    ctx.fillText(
      "ARCV " + r.arcvTopo.toFixed(1) + "°",
      mx + 8,
      (my + sy) / 2
    );
    ctx.fillStyle = "rgba(110, 168, 255, 1)";
    if (Math.abs(mx - sunX) > 54) {
      ctx.textAlign = "center";
      ctx.fillText("DAZ " + Math.abs(daz).toFixed(1) + "°", (mx + sunX) / 2, sy + 16);
    } else {
      ctx.textAlign = "left";
      ctx.fillText("DAZ " + Math.abs(daz).toFixed(1) + "°", pad.l + 6, sy + 16);
    }
    ctx.fillStyle = "rgba(236, 240, 255, 0.95)";
    ctx.textAlign = mx < sunX ? "right" : "left";
    ctx.fillText(
      "ARCL " + r.arclTopo.toFixed(1) + "°",
      (mx + sunX) / 2 + (mx < sunX ? -10 : 10),
      (my + sy) / 2 - 18
    );

    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(242,244,251,0.9)";
    ctx.font = "600 21px Uncut, sans-serif";
    ctx.fillText("Moon", mx + 24, my - 16);
    ctx.fillStyle = "rgba(255, 196, 140, 0.95)";
    ctx.fillText("Sun", sunX + 18, sy + 2);

    $("skySub").textContent =
      "Best time " + fmtTime(r.bestTime) + " local · Sun " +
      Math.abs(r.sunAltAtBest).toFixed(1) + "° below the horizon, Moon " +
      r.moonAltTopo.toFixed(1) + "° above it";
  }

  /* --------------------------------------------------------------- readout */

  function row(k, v, note) {
    return (
      '<div class="readout-row"><div class="k">' + k +
      (note ? " <small>" + note + "</small>" : "") +
      '</div><div class="v">' + v + "</div></div>"
    );
  }

  function renderReadout(r) {
    var host = $("readout");
    if (!r || !r.ok) {
      host.innerHTML =
        '<p class="sub">The Sun does not set at this site on this date, so no ' +
        "dusk sighting is defined.</p>";
      return;
    }
    var zone = state.criterion === "yallop" ? r.yallop : r.odeh;
    var html = "";

    html += '<div class="readout-group"><h3>Times</h3>';
    html += row("Sunset", fmtTime(r.sunset));
    html += row("Moonset", r.moonset ? fmtTime(r.moonset) : "before sunset");
    html += row("Lag", r.moonset ? num(r.lagMinutes, 1, " min") : "—");
    html += row("Best time", r.bestTime ? fmtTime(r.bestTime) : "—", "sunset + 4⁄9 lag");
    html += "</div>";

    html += '<div class="readout-group"><h3>Geometry at best time</h3>';
    html += row("Moon altitude", num(r.moonAltTopo, 2, "°"), "topocentric");
    html += row(
      "Moon azimuth",
      isFinite(r.moonAz) ? num(r.moonAz, 1, "°") + " " + compass(r.moonAz) : "—"
    );
    html += row("Sun altitude", signed(r.sunAltAtBest, 2) + "°");
    html += row("ARCV", num(r.arcvTopo, 2, "°"), "arc of vision");
    html += row("DAZ", signed(r.daz, 2) + "°", "Sun − Moon azimuth");
    html += row("ARCL", num(r.arclTopo, 2, "°"), "arc of light");
    html += "</div>";

    html += '<div class="readout-group"><h3>The crescent itself</h3>';
    html += row("Width W", num(r.widthTopo, 3, "′"), "arcminutes");
    html += row("Semi-diameter", num(r.semiDiameter, 2, "′"));
    html += row("Illuminated", num(r.illumination * 100, 2, "%"));
    html += row("Moon age", num(r.ageHours, 1, " h"), "since conjunction");
    html += row("Distance", Math.round(r.distanceKm).toLocaleString("en-GB") + " km");
    html += row("Parallax", num(r.parallax, 1, "′"));
    html += "</div>";

    html += '<div class="readout-group"><h3>Verdict</h3>';
    if (r.moonSetsFirst) {
      html += row("Outcome", "Moon sets before the Sun");
      html += row("Zone", "Not visible");
      html += "</div>";
      host.innerHTML = html;
      return;
    }
    html += row(
      state.criterion === "yallop" ? "q value" : "V value",
      signed(zone.value, 3)
    );
    html += row(
      "Zone",
      zone.zone.id + " · " +
        buckets(state.criterion)[bucketIndex(state.criterion, zone.value)].label
    );
    html += "</div>";

    host.innerHTML = html;
  }

  /* ----------------------------------------------------------------- trend */

  // Five evenings of the criterion value, against the author's own decision
  // thresholds. The domain is clamped: a four-day-old Moon scores many times
  // the naked-eye threshold, and an unclamped axis would flatten the only
  // part of the range anyone reads.
  function renderTrend() {
    var host = $("trend");
    var evenings = state.evenings;
    var yallop = state.criterion === "yallop";
    var label = yallop ? "q" : "V";
    var vals = evenings
      .map(function (e) { return e.value; })
      .filter(function (v) { return isFinite(v); });
    if (!vals.length) {
      host.innerHTML =
        '<p class="trend-empty">No dusk geometry at this site on these evenings.</p>';
      return;
    }

    var b = buckets(state.criterion);
    var shortLabels = yallop
      ? ["Telescope", "Optics", "Naked eye"]
      : ["Optics only", "Optics + eye", "Naked eye"];
    var thresholds = b.slice(1).map(function (x, i) {
      return { v: x.min, label: shortLabels[i], idx: i + 1 };
    });

    var domain = yallop ? [-1.1, 1.3] : [-14, 22];
    var lo = domain[0];
    var hi = domain[1];

    var W = 640;
    var H = 316;
    var pad = { l: 40, r: 120, t: 16, b: 62 };
    var plotW = W - pad.l - pad.r;
    var plotH = H - pad.t - pad.b;
    var Y = function (v) {
      var t = (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo);
      return pad.t + (1 - t) * plotH;
    };
    var band = plotW / evenings.length;
    var barW = Math.min(44, band - 14);

    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" ' +
      'aria-label="Criterion value ' + label + ' for five consecutive evenings">';

    // Axis ticks.
    var tickStep = yallop ? 0.5 : 10;
    for (var t = Math.ceil(lo / tickStep) * tickStep; t <= hi; t += tickStep) {
      var yv = Y(t);
      svg += '<line class="t-grid" x1="' + pad.l + '" x2="' + (pad.l + plotW) +
        '" y1="' + yv.toFixed(1) + '" y2="' + yv.toFixed(1) + '"/>';
      svg += '<text class="t-axis" x="' + (pad.l - 8) + '" y="' +
        (yv + 3.5).toFixed(1) + '" text-anchor="end">' +
        (Math.round(t * 10) / 10) + "</text>";
    }

    // Decision thresholds, labelled in the right margin.
    thresholds.forEach(function (th) {
      var yv = Y(th.v);
      svg += '<line class="t-threshold" stroke="' + bucketColor(th.idx) +
        '" x1="' + pad.l + '" x2="' + (pad.l + plotW + 8) + '" y1="' +
        yv.toFixed(1) + '" y2="' + yv.toFixed(1) + '"/>';
      svg += '<text class="t-threshold-label" x="' + (pad.l + plotW + 14) +
        '" y="' + (yv + 3.5).toFixed(1) + '">' + th.label + " · " + label +
        " " + th.v + "</text>";
    });

    var zeroY = Y(0);
    svg += '<line class="t-zero" x1="' + pad.l + '" x2="' + (pad.l + plotW) +
      '" y1="' + zeroY.toFixed(1) + '" y2="' + zeroY.toFixed(1) + '"/>';

    evenings.forEach(function (e, i) {
      var cx = pad.l + band * (i + 0.5);
      var x = cx - barW / 2;
      var finite = isFinite(e.value);
      var vClamped = finite ? Math.max(lo, Math.min(hi, e.value)) : 0;
      var yTop = finite ? Math.min(Y(vClamped), zeroY) : zeroY - 2;
      var yBot = finite ? Math.max(Y(vClamped), zeroY) : zeroY + 2;
      var h = Math.max(3, yBot - yTop);
      var color = finite
        ? bucketColor(bucketIndex(state.criterion, e.value))
        : cssVar("--z-null");
      var up = finite && e.value >= 0;
      var r = 4;

      // Rounded only at the data end, square on the baseline.
      svg += '<path d="' + roundedBar(x, yTop, barW, h, r, up) +
        '" fill="' + color + '"/>';

      // A dashed cap marks a bar the axis could not contain.
      if (finite && (e.value > hi || e.value < lo)) {
        var capY = e.value > hi ? pad.t + 3 : pad.t + plotH - 3;
        svg += '<line class="t-clip" x1="' + x + '" x2="' + (x + barW) +
          '" y1="' + capY + '" y2="' + capY + '"/>';
      }

      svg += '<text class="t-value" x="' + cx + '" y="' +
        (up ? yTop - 7 : yBot + 14) + '" text-anchor="middle">' +
        (finite ? signed(e.value, 1) : "—") + "</text>";

      svg += '<text class="t-date" x="' + cx + '" y="' + (H - 26) +
        '" text-anchor="middle">' +
        fmtDate(e.jd + 0.5, {
          weekday: "short", day: "numeric", month: "short", year: undefined,
        }) + "</text>";
      svg += '<text class="t-zone" x="' + cx + '" y="' + (H - 11) +
        '" text-anchor="middle">' +
        (e.zoneId || (e.result.ok ? "moon first" : "no sunset")) + "</text>";
    });

    svg += "</svg>";
    host.innerHTML = svg;

    $("trendTitle").textContent = "Five evenings in a row";
    $("trendSub").textContent =
      siteName() + " · " + (yallop ? "Yallop q" : "Odeh V") +
      " against the criterion's own thresholds; the scale is clipped at " +
      (yallop ? "±" + Math.abs(domain[1]) : domain[1]);
  }

  function roundedBar(x, y, w, h, r, up) {
    r = Math.min(r, w / 2, h);
    if (up) {
      return (
        "M" + x + "," + (y + h) +
        "L" + x + "," + (y + r) +
        "Q" + x + "," + y + " " + (x + r) + "," + y +
        "L" + (x + w - r) + "," + y +
        "Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + r) +
        "L" + (x + w) + "," + (y + h) + "Z"
      );
    }
    return (
      "M" + x + "," + y +
      "L" + x + "," + (y + h - r) +
      "Q" + x + "," + (y + h) + " " + (x + r) + "," + (y + h) +
      "L" + (x + w - r) + "," + (y + h) +
      "Q" + (x + w) + "," + (y + h) + " " + (x + w) + "," + (y + h - r) +
      "L" + (x + w) + "," + y + "Z"
    );
  }

  /* ---------------------------------------------------------- city listing */

  function renderCities() {
    var tbody = $("cityTable").querySelector("tbody");
    var rows = "";
    var current = CITIES[state.cityIndex];

    CITIES.forEach(function (c, idx) {
      var eye = A.firstVisibleEvening(state.conjunction, c.lat, c.lon, {
        criterion: state.criterion,
        nakedEye: true,
      });
      var aid = A.firstVisibleEvening(state.conjunction, c.lat, c.lon, {
        criterion: state.criterion,
        nakedEye: false,
      });
      var ref = aid || eye;
      var r = ref ? ref.result : null;
      var zone = r
        ? state.criterion === "yallop" ? r.yallop : r.odeh
        : null;
      var bi = zone ? bucketIndex(state.criterion, zone.value) : 0;
      var isCurrent = idx === state.cityIndex;

      rows +=
        "<tr" + (isCurrent ? ' class="is-current"' : "") +
        ' data-city="' + idx + '">' +
        "<td>" + c.name +
        (c.country ? ' <span class="country">' + c.country + "</span>" : "") +
        "</td>" +
        "<td>" + (eye ? shortDate(eye.jd, c.tz) : "—") + "</td>" +
        "<td>" + (aid ? shortDate(aid.jd, c.tz) : "—") + "</td>" +
        "<td>" + (r ? r.lagMinutes.toFixed(0) + " min" : "—") + "</td>" +
        "<td>" + (r ? r.ageHours.toFixed(1) + " h" : "—") + "</td>" +
        "<td>" + (zone ? signed(zone.value, 2) : "—") + "</td>" +
        "<td>" +
        (zone
          ? '<span class="zone-cell"><span class="sw" style="background:' +
            bucketColor(bi) + '"></span>' + zone.zone.id + " · " +
            buckets(state.criterion)[bi].label + "</span>"
          : "—") +
        "</td></tr>";
    });

    tbody.innerHTML = rows;
    $("citiesSub").textContent =
      MONTHS[state.month - 1] + " " + state.year + " · " +
      (state.criterion === "yallop" ? "Yallop q-test" : "Odeh criterion") +
      " · lag, age, value and zone are for the earliest evening with any " +
      "visibility · click a row to move the observing site";

    tbody.querySelectorAll("tr").forEach(function (tr) {
      tr.addEventListener("click", function () {
        selectCity(parseInt(tr.dataset.city, 10));
      });
    });

  }

  function shortDate(jd, tz) {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: tz,
      }).format(jdToDate(jd + 0.5));
    } catch (e) {
      var c = A.calendarDate(jd);
      return c.day + "/" + c.month;
    }
  }

  /* ----------------------------------------------------------- hero/verdict */

  function renderVerdict() {
    var eye = A.firstVisibleEvening(state.conjunction, state.lat, state.lon, {
      criterion: state.criterion,
      nakedEye: true,
    });
    var aid = A.firstVisibleEvening(state.conjunction, state.lat, state.lon, {
      criterion: state.criterion,
      nakedEye: false,
    });

    var name = MONTHS[state.month - 1] + " " + state.year;
    $("monthArabic").textContent = MONTHS_AR[state.month - 1];

    if (eye) {
      // The Islamic day starts at sunset, so the evening of first sighting is
      // already night one; the daytime date that follows is day 1.
      $("verdictKicker").textContent = name + " begins on";
      $("verdictDate").innerHTML = fmtDate(eye.jd + 1.5, { day: undefined, month: undefined, year: undefined }) +
        "<br>" + fmtDate(eye.jd + 1.5, { weekday: undefined });
      $("verdictNote").innerHTML =
        "In " + siteName() + " the crescent can first be seen by eye after sunset on <strong>" +
        fmtDate(eye.jd + 0.5, { weekday: "long", day: "numeric", month: "long", year: undefined }) +
        "</strong>" +
        (aid && aid.jd < eye.jd
          ? ". A telescope could show it " + (eye.jd - aid.jd === 1 ? "the evening before." : "earlier.")
          : ".");
    } else if (aid) {
      $("verdictKicker").textContent = name + " in " + siteName();
      $("verdictDate").textContent = "Telescope only";
      $("verdictNote").innerHTML =
        "The crescent stays too low to see by eye in the five evenings after the " +
        "new moon. A telescope could first show it on <strong>" +
        fmtDate(aid.jd + 0.5, { weekday: "long", day: "numeric", month: "long", year: undefined }) +
        "</strong>.";
    } else {
      $("verdictKicker").textContent = name + " in " + siteName();
      $("verdictDate").textContent = "Not visible";
      $("verdictNote").textContent =
        "The Moon is not above the horizon after sunset here in the five evenings " +
        "after the new moon.";
    }

    var ref = (eye || aid) ? (eye || aid).result : null;
    var tabular = A.hijriToJd(state.year, state.month, 1);
    var stats = [
      ["New moon", fmtDate(state.conjunction, { weekday: undefined, month: "short", year: undefined }) + ", " + fmtTime(state.conjunction)],
      ["Moon's age when first seen", ref ? ref.ageHours.toFixed(0) + " hours" : "—"],
      ["Tabular calendar says", fmtDate(tabular + 0.5, { weekday: undefined, month: "short" })],
      ["Rule used", state.criterion === "yallop" ? "Yallop 1997" : "Odeh 2004"],
    ];
    $("verdictStats").innerHTML = stats
      .map(function (s) {
        return "<div><dt>" + s[0] + "</dt><dd>" + s[1] + "</dd></div>";
      })
      .join("");
  }

  /* ---------------------------------------------------------------- method */

  function renderMethod() {
    $("methodConj").textContent = fmtUtc(state.conjunction);
    if (state.criterion === "yallop") {
      $("methodFormula").textContent =
        "q = [ ARCV − (11.8371 − 6.3226 W′ + 0.7319 W′² − 0.1018 W′³) ] / 10";
    } else {
      $("methodFormula").textContent =
        "V = ARCV − (7.1651 − 6.3226 W + 0.7319 W² − 0.1018 W³)";
    }
    var zones = zonesFor(state.criterion);
    $("methodZones").innerHTML = zones
      .map(function (z) {
        var bi = bucketIndex(state.criterion, z.min === -Infinity ? -99 : z.min);
        return (
          '<span><i style="background:' + bucketColor(bi) + '"></i><strong>' +
          z.id + "</strong> — " + z.label +
          (z.min === -Infinity ? "" : " (≥ " + z.min + ")") + "</span>"
        );
      })
      .join("");
  }

  /* ----------------------------------------------------------- orchestration */

  function evaluateEvenings() {
    state.evenings = [];
    for (var i = 0; i < 5; i++) {
      var jd = eveningJd(i);
      var r = A.evaluate(jd, state.lat, state.lon, state.elev);
      var entry = { jd: jd, result: r, value: NaN, zoneId: "", short: "" };
      if (r.ok && r.moonSetsFirst) {
        // No numeric score is meaningful once the Moon has already set.
        entry.short = "Moon sets first";
      } else if (r.ok) {
        var zone = state.criterion === "yallop" ? r.yallop : r.odeh;
        entry.value = zone.value;
        entry.zoneId = zone.zone.id;
        entry.short = buckets(state.criterion)[bucketIndex(state.criterion, zone.value)].label;
      }
      state.evenings.push(entry);
    }
  }

  function renderEveningSwitch() {
    var host = $("eveningSwitch");
    host.textContent = "";
    state.evenings.forEach(function (e, i) {
      var btn = document.createElement("button");
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", i === state.evening ? "true" : "false");
      var color = isFinite(e.value)
        ? bucketColor(bucketIndex(state.criterion, e.value))
        : cssVar("--z-null");
      btn.innerHTML =
        '<span class="swatch" style="background:' + color + '"></span>' +
        fmtDate(e.jd + 0.5, {
          weekday: undefined, day: "numeric", month: "short", year: undefined,
        });
      btn.addEventListener("click", function () {
        state.evening = i;
        state.eveningAuto = false;
        pickDay(i, false);
        refresh({ mapOnly: true });
      });
      host.appendChild(btn);
    });
  }

  function renderSite() {
    var prevEvening = state.evening;
    evaluateEvenings();
    if (state.eveningAuto) {
      // Open on the first evening where the Moon is still up at sunset —
      // the conjunction evening is almost always a blank map.
      var pick = state.evenings.findIndex(function (e) {
        return e.result.ok && !e.result.moonSetsFirst;
      });
      state.evening = pick < 0 ? 0 : pick;
      // the dial opens on the night the month begins
      var first = A.firstVisibleEvening(state.conjunction, state.lat, state.lon, { criterion: state.criterion, nakedEye: true });
      if (first) state.evening = first.offsetDays;
      dialDay = state.evening;
    }
    renderEveningSwitch();
    var r = state.evenings[state.evening].result;
    renderReadout(r);
    renderSky(r);
    renderTrend();
    renderVerdict();
    renderDial();
    updateMapSub();
    if (state.evening !== prevEvening && state.grid) computeGrid();
  }

  function updateMapSub() {
    var e = state.evenings[state.evening];
    $("mapSub").textContent =
      "Evening of " + fmtDate(e.jd + 0.5) + " · " +
      (state.criterion === "yallop" ? "Yallop q-test" : "Odeh criterion") +
      " · hover to read a value, click to move the site";
  }

  function renderLegend() {
    var b = buckets(state.criterion);
    var html = "";
    for (var i = b.length - 1; i >= 0; i--) {
      html +=
        '<div class="legend-row"><span class="sw" style="background:' +
        bucketColor(i) + '"></span><span><b>' + b[i].label +
        "</b><small>" + b[i].detail + "</small></span></div>";
    }
    html +=
      '<div class="legend-row"><span class="sw" style="background:' +
      cssVar("--z-null") + '"></span><span><b>Undefined</b><small>no set event' +
      "</small></span></div>";
    $("legend").innerHTML = html;
  }

  function refresh(opts) {
    opts = opts || {};
    cssCache = {};
    state.runToken++;
    var token = state.runToken;

    if (!opts.mapOnly) {
      state.conjunction = A.nearestNewMoon(A.hijriToJd(state.year, state.month, 1));
      renderMethod();
      renderSite();
      renderCities();
      renderLegend();
    } else {
      renderEveningSwitch();
      var r = state.evenings[state.evening].result;
      renderReadout(r);
      renderSky(r);
      updateMapSub();
    }

    drawMarkers();
    computeGrid(token);
  }

  /* -------------------------------------------------------------- controls */

  function selectCity(idx) {
    var c = CITIES[idx];
    if (!c) return;
    state.cityIndex = idx;
    state.lat = c.lat;
    state.lon = c.lon;
    state.elev = c.elev;
    $("city").value = String(idx);
    $("lat").value = c.lat;
    $("lon").value = c.lon;
    renderSite();
    renderCities();
    drawMarkers();
  }

  function defaultHijriYear() {
    // The next Ramadan that has not yet started, so the page never goes stale.
    var todayJd = Date.now() / 86400000 + 2440587.5;
    var y = A.jdToHijri(todayJd).year;
    for (var i = 0; i < 4; i++) {
      if (A.hijriToJd(y + i, 9, 1) > todayJd) return y + i;
    }
    return y;
  }

  function buildControls() {
    var monthSel = $("month");
    MONTHS.forEach(function (m, i) {
      var o = document.createElement("option");
      o.value = String(i + 1);
      o.textContent = m;
      monthSel.appendChild(o);
    });

    var yearSel = $("year");
    var baseYear = defaultHijriYear();
    for (var y = baseYear - 8; y <= baseYear + 8; y++) {
      var o = document.createElement("option");
      o.value = String(y);
      o.textContent = String(y);
      yearSel.appendChild(o);
    }

    var citySel = $("city");
    var custom = document.createElement("option");
    custom.value = "-1";
    custom.textContent = "Custom coordinates";
    citySel.appendChild(custom);
    CITIES.forEach(function (c, i) {
      var o = document.createElement("option");
      o.value = String(i);
      o.textContent = c.name + (c.country ? " — " + c.country : "");
      citySel.appendChild(o);
    });

    state.year = baseYear;
    state.month = 9;
    monthSel.value = "9";
    yearSel.value = String(baseYear);

    monthSel.addEventListener("change", function () {
      state.month = parseInt(monthSel.value, 10);
      state.eveningAuto = true;
      refresh();
    });
    yearSel.addEventListener("change", function () {
      state.year = parseInt(yearSel.value, 10);
      state.eveningAuto = true;
      refresh();
    });
    citySel.addEventListener("change", function () {
      var idx = parseInt(citySel.value, 10);
      if (idx >= 0) {
        selectCity(idx);
        state.runToken++;
        computeGrid(state.runToken);
      }
    });
    $("criterion").addEventListener("change", function () {
      state.criterion = $("criterion").value;
      refresh();
    });
    $("palette").addEventListener("change", function () {
      document.body.dataset.palette = $("palette").value;
      cssCache = {};
      renderLegend();
      renderMethod();
      renderEveningSwitch();
      renderTrend();
      renderCities();
      renderDial();
      paintGrid();
    });

    function onCoord() {
      var la = parseFloat($("lat").value);
      var lo = parseFloat($("lon").value);
      if (!isFinite(la) || !isFinite(lo)) return;
      state.lat = Math.max(-89, Math.min(89, la));
      state.lon = Math.max(-180, Math.min(180, lo));
      state.elev = 0;
      state.cityIndex = -1;
      $("city").value = "-1";
      renderSite();
      drawMarkers();
      state.runToken++;
      computeGrid(state.runToken);
    }
    $("lat").addEventListener("change", onCoord);
    $("lon").addEventListener("change", onCoord);

    $("dialMonth").addEventListener("input", function () { turnMonth(+this.value - state.month); });
    $("dialDay").addEventListener("input", function () { pickDay(+this.value, false); });
    $("dialDay").addEventListener("change", function () { pickDay(+this.value, true); });

    $("tableToggle").addEventListener("click", function () {
      var t = $("mapTable");
      var open = t.hidden;
      t.hidden = !open;
      this.setAttribute("aria-expanded", String(open));
      this.textContent = open ? "Hide the table" : "Show values as a table";
      if (open) renderGridTable();
    });
  }

  /* ------------------------------------------------------------------ init */

  function init() {
    drawStars();
    var resizeTimer;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(drawStars, 180);
    });

    buildBasemap();
    buildControls();
    setupMapInteraction();
    followPage();

    // Abu Dhabi: the site the original atlas was built around.
    var start = 0;
    CITIES.forEach(function (c, i) {
      if (c.name === "Abu Dhabi") start = i;
    });
    state.cityIndex = start;
    state.lat = CITIES[start].lat;
    state.lon = CITIES[start].lon;
    state.elev = CITIES[start].elev;
    $("city").value = String(start);
    $("lat").value = state.lat;
    $("lon").value = state.lon;

    $("footStamp").textContent =
      GRID_NX * GRID_NY + " grid solves per evening · " + STEP + "° resolution";

    refresh();
    // canvas text needs the web font before it can use it
    if (document.fonts) {
      Promise.all(["500 16px Uncut", "700 16px Uncut", "400 24px 'The Year of Handicrafts'"].map(function (f) { return document.fonts.load(f); }))
        .then(function () { if (dial) dial.wake(); renderSky(state.evenings[state.evening].result); });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
