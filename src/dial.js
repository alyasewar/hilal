/*
 * dial.js — the instrument at the top of the page.
 *
 *   outer ring   the twelve Hijri months; turn it to change month
 *   moon ring    every evening from one new moon to the next, drawn with its
 *                real phase; move the hand round it to change evening
 *   hour ring    one day from noon to noon: the colour of the sky, and a bright
 *                line inside it while the Moon is up
 *   centre       the Moon as it hangs over the chosen place that evening
 *
 * Drawn on one canvas in a 720 × 720 space and scaled to fit.
 */
(function (global) {
  "use strict";

  var A = global.Astro;
  var TAU = Math.PI * 2;
  var C = 360;
  var R_OUT = 350, R_MONTH = 322, R_IN = 296;
  var R_DAYS = 262, R_HOURS = 208, BAND = 22;
  var MOON_R = 116, MOON_Y = -30;

  var SHORT = ["Muharram", "Safar", "Rabi‘ I", "Rabi‘ II", "Jumada I", "Jumada II",
    "Rajab", "Sha‘ban", "Ramadan", "Shawwal", "Dhu al-Qa‘da", "Dhu al-Hijja"];

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* -------------------------------------------------------- the Moon itself */

  function hash(x, y) {
    var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  }

  // src/moon.js holds three squares side by side: how bright the ground is, how
  // far it leans right, how far it leans down. Read them at any size.
  function readSurface(img, size) {
    var c = document.createElement("canvas");
    c.width = size * 3; c.height = size;
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, size * 3, size);
    var px = ctx.getImageData(0, 0, size * 3, size).data;
    var out = { size: size, albedo: new Float32Array(size * size), nx: new Float32Array(size * size), ny: new Float32Array(size * size) };
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var k = y * size + x, row = y * size * 3 + x;
        out.albedo[k] = px[row * 4] / 255;
        out.nx[k] = px[(row + size) * 4] / 127.5 - 1;
        out.ny[k] = px[(row + size * 2) * 4] / 127.5 - 1;
      }
    }
    return out;
  }

  // elong: 0 new, 180 full, 360 new again. The lit side faces +x while waxing.
  // `lift` brightens the small ones, which have no room for shadow detail.
  function lightMoon(ctx, surf, elong, lift) {
    var n = surf.size, img = ctx.createImageData(n, n), px = img.data;
    var e = elong * Math.PI / 180;
    var lx = Math.sin(e), lz = -Math.cos(e);
    var lean = (1 + Math.cos(e)) / 2;                 // 1 at new moon, 0 at full
    var earth = 0.03 + 0.3 * lean * lean + (lift ? 0.07 : 0); // light off the Earth fills the dark side
    // a thin crescent is lit at a very low angle: expose for it, and soften the
    // relief so it stays an unbroken line, as it looks to the eye
    var gain = 1.2 + lean * lean * 2.6 + (lift || 0) * (1 + lean * 3);
    var relief = 1.15 * (1 - Math.pow(lean, 3) * 0.95);
    for (var y = 0; y < n; y++) {
      var v = (y / (n - 1)) * 2 - 1;
      for (var x = 0; x < n; x++) {
        var u = (x / (n - 1)) * 2 - 1, rr = u * u + v * v;
        if (rr > 1) continue;
        var k = y * n + x, z = Math.sqrt(1 - rr);
        var ax = u + surf.nx[k] * relief, ay = v + surf.ny[k] * relief;
        var sun = (ax * lx + z * lz) / Math.sqrt(ax * ax + ay * ay + z * z);
        // the Moon is nearly as bright at its edge as in the middle
        var lit = sun > 0 ? Math.pow(sun, 0.55 - lean * 0.2) * gain : 0;
        var g = surf.albedo[k];
        var a = 0.2 + 0.8 * Math.pow(g, 1.12);
        // a highlight rolls off instead of clipping flat
        var b = lit * a;
        b = b < 0.7 ? b : 0.7 + 0.32 * (1 - Math.exp(-(b - 0.7) / 0.32));
        var dim = earth * a * (0.55 + 0.45 * z);
        var rim = Math.pow(1 - z, 4) * earth * 0.9;   // earthlight catches the edge
        var i = k * 4;
        px[i] = 255 * clamp(b * (0.97 + g * 0.04) + dim * 0.62 + rim * 0.6, 0, 1);
        px[i + 1] = 255 * clamp(b * (0.93 + g * 0.03) + dim * 0.8 + rim * 0.85, 0, 1);
        px[i + 2] = 255 * clamp(b * (0.9 - g * 0.06) + dim * 1.35 + rim * 1.5, 0, 1);
        px[i + 3] = 255 * clamp((1 - Math.sqrt(rr)) * n / 2, 0, 1);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function square(n) {
    var c = document.createElement("canvas");
    c.width = c.height = n;
    return c;
  }

  /* --------------------------------------------------------------- the dial */

  function Dial(canvas, opts) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.opts = opts;
    this.month = 1;
    this.turn = 0;      // how far the month ring is turned, in months
    this.hand = 0;      // the evening the hand points at; may sit between two
    this.day = 0;
    this.data = null;
    this.hold = null;
    this.hover = null;
    this.raf = 0;
    this.still = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.moon = square(560);
    this.moonCtx = this.moon.getContext("2d");
    this.minis = [];
    var ready = new Image(), me = this;
    ready.onload = function () {
      me.surface = readSurface(ready, 560);
      me.small = readSurface(ready, 88);
      me.lastElong = undefined;
      me.minis = [];
      me.wake();
      if (opts.onReady) opts.onReady(me);
    };
    ready.src = global.MOON_MAP;
    this.grain = this.makeGrain();
    this.bind();
    var self = this;
    if (global.ResizeObserver) new ResizeObserver(function () { self.wake(); }).observe(canvas);
  }

  Dial.prototype.makeGrain = function () {
    var g = document.createElement("canvas");
    g.width = g.height = 180;
    var c = g.getContext("2d"), img = c.createImageData(180, 180);
    for (var i = 0; i < img.data.length; i += 4) {
      var v = hash(i, 7) * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 20;
    }
    c.putImageData(img, 0, 0);
    return g;
  };

  // data: { evenings: [{ elong, color, first }], hours(day) }
  Dial.prototype.set = function (month, data, day) {
    // turn the short way round
    var diff = ((month - 1 - this.turn) % 12 + 18) % 12 - 6;
    this.turnTo = this.turn + diff;
    if (!this.data || this.still) this.turn = this.turnTo;
    this.month = month;
    this.data = data;
    this.minis = [];
    this.setDay(day);
    if (this.first === undefined) { this.hand = day; this.first = false; }
  };

  Dial.prototype.setDay = function (day) {
    var n = this.data.evenings.length;
    this.day = clamp(day, 0, n - 1);
    this.info = this.opts.hours(this.day);
    if (this.still) this.hand = this.day;
    this.wake();
  };

  // One picture of the Moon at this phase, for the ring and for the page.
  Dial.prototype.miniAt = function (elong) {
    var c = square(88);
    lightMoon(c.getContext("2d"), this.small, A.rev(elong), 0.25);
    return c;
  };

  Dial.prototype.wake = function () {
    var self = this;
    if (!this.raf) this.raf = requestAnimationFrame(function () { self.raf = 0; self.frame(); });
  };

  Dial.prototype.frame = function () {
    if (!this.data) return;
    var moving = false;
    if (!this.hold || this.hold.ring !== "month") {
      var dt = this.turnTo - this.turn;
      if (Math.abs(dt) > 0.002) { this.turn += dt * 0.18; moving = true; } else this.turn = this.turnTo;
    }
    var n = this.data.evenings.length;
    var dd = this.day - this.hand;
    if (Math.abs(dd) > n / 2) dd -= Math.sign(dd) * n;
    if (Math.abs(dd) > 0.004) { this.hand = (this.hand + dd * 0.24 + n) % n; moving = true; } else this.hand = this.day;
    this.draw();
    if (moving) this.wake();
  };

  Dial.prototype.arcText = function (text, angle, r, font, color) {
    var ctx = this.ctx;
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    var chars = Array.from(text);
    var widths = chars.map(function (ch) { return ctx.measureText(ch).width + 0.8; });
    var total = widths.reduce(function (a, b) { return a + b; }, 0);
    var at = angle - total / r / 2;
    for (var i = 0; i < chars.length; i++) {
      var a = at + widths[i] / r / 2;
      ctx.save();
      ctx.rotate(a);
      ctx.translate(0, -r);
      ctx.fillText(chars[i], 0, 0);
      ctx.restore();
      at += widths[i] / r;
    }
  };

  Dial.prototype.draw = function () {
    var canvas = this.canvas, ctx = this.ctx;
    var css = canvas.clientWidth;
    if (!css) return;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    var px = Math.round(css * dpr);
    if (canvas.width !== px) { canvas.width = px; canvas.height = px; }
    var k = px / 720;
    var small = css < 520;
    var font = function (size, weight, face) {
      return (weight || 500) + " " + size * (small ? 1.5 : 1) + "px " + (face || '"Theater Basel Grotesk VAR", "Uncut"') + ", system-ui, sans-serif";
    };
    ctx.setTransform(k, 0, 0, k, C * k, C * k);
    ctx.clearRect(-C, -C, 720, 720);

    /* the plate */
    var plate = ctx.createRadialGradient(0, -60, 20, 0, 0, R_OUT);
    plate.addColorStop(0, "#1b2450");
    plate.addColorStop(0.5, "#0c1230");
    plate.addColorStop(0.86, "#060919");
    plate.addColorStop(1, "#04060f");
    disc(ctx, 0, 0, R_OUT, plate);

    /* month ring */
    var bezel = ctx.createConicGradient ? ctx.createConicGradient(-2.2, 0, 0) : null;
    if (bezel) {
      [[0, "#39426a"], [0.12, "#232b4b"], [0.3, "#151b33"], [0.5, "#2a3256"], [0.68, "#161c35"], [0.86, "#20284a"], [1, "#39426a"]]
        .forEach(function (s) { bezel.addColorStop(s[0], s[1]); });
    }
    ctx.beginPath();
    ctx.arc(0, 0, R_OUT, 0, TAU);
    ctx.arc(0, 0, R_IN, 0, TAU, true);
    ctx.fillStyle = bezel || "#1c2340";
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = ctx.createPattern(this.grain, "repeat");
    ctx.globalCompositeOperation = "overlay";
    ctx.fillRect(-C, -C, 720, 720);
    ctx.restore();
    ctx.save();
    ctx.rotate(-this.turn * TAU / 12);
    var now = ((Math.round(this.turn) % 12) + 12) % 12;
    for (var m = 0; m < 12; m++) {
      this.arcText(SHORT[m], m * TAU / 12, R_MONTH, font(small ? 15 : 18, m === now ? 700 : 500),
        m === now ? "#ffe2a0" : "#c3cbe6");
      ctx.save();
      ctx.rotate((m + 0.5) * TAU / 12);
      ctx.beginPath();
      ctx.arc(0, -R_MONTH, 2.2, 0, TAU);
      ctx.fillStyle = "rgba(170,179,210,.55)";
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255,255,255,.16)";
    [R_OUT - 0.5, R_IN].forEach(function (r) { ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke(); });
    // the ring stands above the plate, so it throws a shadow inwards
    shade(ctx, R_IN - 34, R_IN, "rgba(0,0,0,0)", "rgba(0,0,0,.72)");
    ctx.save(); // and its edges catch the light from the upper left
    ctx.lineWidth = 2;
    [[R_OUT - 1.5, 1], [R_IN + 1, -1]].forEach(function (q) {
      var l = ctx.createLinearGradient(-R_OUT * 0.7 * q[1], -R_OUT * 0.7 * q[1], R_OUT * 0.7 * q[1], R_OUT * 0.7 * q[1]);
      l.addColorStop(0, "rgba(226,234,255,.75)");
      l.addColorStop(0.45, "rgba(226,234,255,.06)");
      l.addColorStop(1, "rgba(0,0,0,.4)");
      ctx.strokeStyle = l;
      ctx.beginPath(); ctx.arc(0, 0, q[0], 0, TAU); ctx.stroke();
    });
    ctx.restore();
    ctx.beginPath(); // the fixed pointer
    ctx.moveTo(0, -R_IN + 1);
    ctx.lineTo(-9, -R_IN - 11);
    ctx.lineTo(9, -R_IN - 11);
    ctx.closePath();
    ctx.save();
    ctx.shadowColor = "rgba(255,200,96,.95)";
    ctx.shadowBlur = 16 * k;
    ctx.fillStyle = "#ffe2a0";
    ctx.fill();
    ctx.restore();

    /* moon ring */
    var ev = this.data.evenings, n = ev.length;
    var handA = this.hand / n * TAU;
    ctx.save();
    ctx.rotate(handA);
    var pool = ctx.createRadialGradient(0, -R_DAYS, 12, 0, -R_DAYS, 60);
    pool.addColorStop(0, "rgba(255,214,130,.4)");
    pool.addColorStop(1, "rgba(255,214,130,0)");
    disc(ctx, 0, -R_DAYS, 60, pool);
    ctx.shadowColor = "rgba(255,196,90,.9)";
    ctx.shadowBlur = 14 * k;
    ctx.strokeStyle = "#ffe2a0";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, -R_DAYS, 28, 0, TAU);
    ctx.moveTo(0, -R_DAYS + 28);
    ctx.lineTo(0, -R_HOURS - BAND / 2 - 2);
    ctx.stroke();
    ctx.restore();
    for (var i = 0; i < n; i++) {
      var a = i / n * TAU;
      var near = clamp(1 - Math.abs(((i - this.hand + n * 1.5) % n) - n / 2), 0, 1);
      var r = 17.5 + 5 * near;
      var mx = Math.sin(a) * R_DAYS, my = -Math.cos(a) * R_DAYS;
      var part = (1 - Math.cos(ev[i].elong * A.D2R)) / 2;
      var halo = ctx.createRadialGradient(mx, my, r * 0.8, mx, my, r * 1.7);
      halo.addColorStop(0, "rgba(255,232,184," + (0.06 + part * 0.34) + ")");
      halo.addColorStop(1, "rgba(255,232,184,0)");
      disc(ctx, mx, my, r * 1.7, halo);
      if (this.small) {
        var pic = this.minis[i] || (this.minis[i] = this.miniAt(ev[i].elong));
        ctx.drawImage(pic, mx - r, my - r, r * 2, r * 2);
      }
      if (ev[i].color) { // how the crescent scores on the evenings that decide the month
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, R_DAYS + 27, a - Math.PI / 2 - TAU / n * 0.36, a - Math.PI / 2 + TAU / n * 0.36);
        ctx.lineWidth = 4.5;
        ctx.lineCap = "round";
        ctx.strokeStyle = ev[i].color;
        ctx.shadowColor = ev[i].color;
        ctx.shadowBlur = 9 * k;
        ctx.stroke();
        ctx.restore();
      }
    }

    /* hour ring: noon at the top, midnight at the bottom */
    var info = this.info;
    var ang = function (h) { return (h / 24) * TAU - Math.PI / 2; };
    var steps = info.sun.length - 1;
    if (this.skyOf !== info) { this.sky = skyRing(ctx, info.sun); this.skyOf = info; }
    ctx.lineCap = "butt";
    // light spills off the band on both sides, then the band itself
    [[BAND + 44, 0.05], [BAND + 30, 0.07], [BAND + 18, 0.1], [BAND + 8, 0.16], [BAND, 1]].forEach(function (w) {
      ctx.globalAlpha = w[1];
      ctx.lineWidth = w[0];
      ctx.strokeStyle = this.sky;
      ctx.beginPath(); ctx.arc(0, 0, R_HOURS, 0, TAU); ctx.stroke();
    }, this);
    ctx.globalAlpha = 1;
    var OUT = R_HOURS + BAND / 2, IN = R_HOURS - BAND / 2;
    // rounded like a glass tube: bright along the top, dark at both edges
    shade(ctx, IN, OUT, "rgba(0,0,12,.5)", "rgba(0,0,12,.34)", "rgba(160,180,255,.08)");
    for (var q = 0; q < 90; q++) { // stars, where the sky is dark enough for them
      var at = hash(q, 3) * steps, al = info.sun[Math.floor(at)];
      if (al > -9) continue;
      var sa = ang(at / steps * 24), sr = IN + 4 + hash(q, 5) * (BAND - 8);
      disc(ctx, Math.cos(sa) * sr, Math.sin(sa) * sr, 0.5 + hash(q, 9) * 0.9,
        "rgba(232,238,255," + clamp((-9 - al) / 9, 0, 1) * (0.35 + hash(q, 8) * 0.6) + ")");
    }
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = "#fffaf0";
    ctx.shadowColor = "rgba(255,244,214,1)";
    ctx.shadowBlur = 10 * k;
    var from = -1;
    for (var j = 0; j <= steps + 1; j++) {
      var up = j <= steps && info.moon[j] > 0;
      if (up && from < 0) from = j;
      if (!up && from >= 0) {
        ctx.beginPath();
        ctx.arc(0, 0, IN - 7, ang(from / steps * 24), ang((j - 1) / steps * 24));
        ctx.stroke();
        from = -1;
      }
    }
    ctx.restore();
    for (var h = 0; h < 24; h++) {
      ctx.save();
      ctx.rotate(h / 24 * TAU);
      ctx.fillStyle = "rgba(214,222,246," + (h % 6 ? 0.4 : 1) + ")";
      ctx.fillRect(-0.9, -IN + 13, 1.8, h % 6 ? 4 : 8);
      ctx.restore();
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = font(16, 700);
    ctx.fillStyle = "#e4e9fa";
    var lr = IN - (small ? 34 : 33);
    // on a phone the date needs the room that midnight's label would take
    [["12", 0], ["18", 6], ["00", 12], ["06", 18]].forEach(function (p) {
      if (small && p[0] === "00") return;
      var t = p[1] / 24 * TAU;
      ctx.fillText(p[0], Math.sin(t) * lr, -Math.cos(t) * lr);
    });

    /* the Moon */
    var elong = ev[this.day].elong;
    var lo = Math.floor(this.hand) % n, hi = (lo + 1) % n, f = this.hand - Math.floor(this.hand);
    elong = A.rev(ev[lo].elong + A.rev180(ev[hi].elong - ev[lo].elong) * f);
    if (this.surface && this.lastElong !== elong) { lightMoon(this.moonCtx, this.surface, elong); this.lastElong = elong; }
    var bright = (1 - Math.cos(elong * A.D2R)) / 2;
    // the glow sits on the lit side, so a crescent glows from its own edge
    var side = (elong < 180 ? 1 : -1) * (1 - bright) * MOON_R * 0.55;
    ctx.save();
    ctx.translate(0, MOON_Y);
    ctx.rotate(info.tilt);
    ctx.globalCompositeOperation = "lighter";
    [[1.62, 0.1 + bright * 0.2, "150,176,255"], [1.3, 0.16 + bright * 0.42, "255,226,170"]].forEach(function (g) {
      var glow = ctx.createRadialGradient(side, 0, MOON_R * 0.62, side * 0.6, 0, MOON_R * g[0]);
      glow.addColorStop(0, "rgba(" + g[2] + "," + g[1] + ")");
      glow.addColorStop(0.45, "rgba(" + g[2] + "," + g[1] * 0.42 + ")");
      glow.addColorStop(1, "rgba(" + g[2] + ",0)");
      disc(ctx, 0, 0, MOON_R * 1.62, glow);
    });
    ctx.globalCompositeOperation = "source-over";
    disc(ctx, 0, 0, MOON_R - 1, "#0a0f22");
    if (this.surface) {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(this.moon, -MOON_R, -MOON_R, MOON_R * 2, MOON_R * 2);
    }
    ctx.restore();

    ctx.font = font(21, 700);
    ctx.fillStyle = "#fff";
    ctx.fillText(info.title, 0, 112);
    ctx.font = font(16, 600, "Uncut");
    ctx.fillStyle = "#ccd4ec";
    ctx.fillText(info.sub, 0, small ? 143 : 138);
  };

  function disc(ctx, x, y, r, fill) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  // a ring from r0 to r1, shaded across its width
  function shade(ctx, r0, r1, inner, outer, middle) {
    var g = ctx.createRadialGradient(0, 0, r0, 0, 0, r1);
    g.addColorStop(0, inner);
    if (middle) g.addColorStop(0.6, middle);
    g.addColorStop(1, outer);
    ctx.beginPath();
    ctx.arc(0, 0, r1, 0, TAU);
    ctx.arc(0, 0, r0, 0, TAU, true);
    ctx.fillStyle = g;
    ctx.fill();
  }

  // The sky's colour through one day, noon to noon, as a single smooth ring.
  function skyRing(ctx, sun) {
    if (!ctx.createConicGradient) return "#2a3566";
    var g = ctx.createConicGradient(-Math.PI / 2, 0, 0), N = 360, last = sun.length - 1;
    for (var i = 0; i <= N; i++) {
      var t = i / N * last, k = Math.min(last - 1, Math.floor(t));
      g.addColorStop(i / N, skyColor(sun[k] + (sun[k + 1] - sun[k]) * (t - k)));
    }
    return g;
  }

  // [height of the Sun in degrees, colour]
  var SKY = [[-20, [9, 13, 46]], [-13, [27, 30, 98]], [-8, [74, 48, 146]], [-4, [158, 62, 148]], [-1, [240, 92, 96]],
    [2, [255, 150, 70]], [7, [255, 208, 112]], [15, [255, 240, 200]], [28, [172, 216, 255]], [60, [104, 172, 250]]];

  function skyColor(alt) {
    for (var i = 1; i < SKY.length; i++) {
      if (alt <= SKY[i][0]) {
        var a = SKY[i - 1], b = SKY[i], t = clamp((alt - a[0]) / (b[0] - a[0]), 0, 1);
        return "rgb(" + a[1].map(function (v, q) { return Math.round(v + (b[1][q] - v) * t); }).join(",") + ")";
      }
    }
    return "rgb(" + SKY[SKY.length - 1][1] + ")";
  }

  /* ---------------------------------------------------------- touch and mouse */

  Dial.prototype.bind = function () {
    var self = this, canvas = this.canvas;
    function at(e) {
      var b = canvas.getBoundingClientRect();
      var x = ((e.clientX - b.left) / b.width) * 720 - C, y = ((e.clientY - b.top) / b.height) * 720 - C;
      return { r: Math.hypot(x, y), a: Math.atan2(x, -y) };
    }
    function ringAt(p) {
      if (p.r > R_OUT + 6) return null;
      if (p.r > R_IN) return "month";
      return p.r > R_HOURS + BAND / 2 + 4 ? "day" : null;
    }
    function dayAt(p) {
      var n = self.data.evenings.length;
      return (Math.round(p.a / TAU * n) + n) % n;
    }
    canvas.addEventListener("pointerdown", function (e) {
      var p = at(e), ring = ringAt(p);
      if (!ring || !self.data) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      self.hold = { ring: ring, a: p.a, turn: self.turn, moved: 0, id: e.pointerId, day: self.day };
      if (ring === "day") { self.setDay(dayAt(p)); self.opts.onDay(self.day, false); }
    });
    canvas.addEventListener("pointermove", function (e) {
      var p = at(e), h = self.hold;
      if (!h) { canvas.style.cursor = ringAt(p) ? "grab" : ""; return; }
      if (h.id !== e.pointerId) return;
      if (h.ring === "day") {
        var d = dayAt(p);
        if (d !== self.day) { self.setDay(d); self.opts.onDay(d, false); }
        return;
      }
      var da = p.a - h.a;
      if (da > Math.PI) da -= TAU;
      if (da < -Math.PI) da += TAU;
      h.a = p.a;
      h.moved += Math.abs(da);
      self.turn -= da / TAU * 12;
      self.wake();
    });
    function end(e) {
      var h = self.hold;
      if (!h || h.id !== e.pointerId) return;
      self.hold = null;
      if (e.type === "pointercancel") {
        if (h.ring === "day") { self.setDay(h.day); self.opts.onDay(h.day, false); }
        else { self.turnTo = Math.round(h.turn); self.wake(); }
        return;
      }
      if (h.ring === "day") { self.opts.onDay(self.day, true); return; }
      var target = Math.round(self.turn);
      // a tap on a month brings it to the top
      if (h.moved < 0.03 && e.type === "pointerup") target = Math.round(h.turn + at(e).a / TAU * 12);
      self.finishTurn(target - Math.round(h.turn));
    }
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  };

  Dial.prototype.finishTurn = function (months) {
    if (months) this.opts.onMonth(months);
    else { this.turnTo = Math.round(this.turn); this.wake(); }
  };

  global.Dial = Dial;
})(window);
