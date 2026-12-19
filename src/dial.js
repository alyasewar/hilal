/*
 * dial.js — the instrument at the top of the page.
 *
 *   outer ring   the twelve Hijri months; turn it to change month
 *   moon ring    every evening from one new moon to the next, drawn with its
 *                real phase; move the hand round it to change evening
 *   hour ring    one day from noon to noon: when the Sun is up, when the Moon is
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
  var R_DAYS = 262, R_HOURS = 214;
  var MOON_R = 104, MOON_Y = -24;

  var SHORT = ["Muharram", "Safar", "Rabiʿ I", "Rabiʿ II", "Jumada I", "Jumada II",
    "Rajab", "Shaʿban", "Ramadan", "Shawwal", "Dhu al-Qaʿda", "Dhu al-Hijja"];

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* -------------------------------------------------------- the Moon itself */

  function hash(x, y) {
    var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  }
  function noise(x, y) {
    var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    var a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  // Brightness of the ground and its slope, worked out once. The seas are broad
  // smooth patches; the craters are bowls with a raised rim. An impression of
  // the Moon, not a map of it.
  function makeSurface(size) {
    var albedo = new Float32Array(size * size);
    var height = new Float32Array(size * size);
    var craters = [];
    for (var i = 0; i < 150; i++) {
      var a = hash(i, 1) * TAU, d = Math.sqrt(hash(i, 2)) * 0.97;
      craters.push([Math.cos(a) * d, Math.sin(a) * d, 0.012 + Math.pow(hash(i, 3), 5) * 0.085]);
    }
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var u = (x / (size - 1)) * 2 - 1, v = (y / (size - 1)) * 2 - 1;
        if (u * u + v * v > 1.02) continue;
        var sea = noise(u * 1.9 + 4.2, v * 1.9 + 9.1) * 0.65 + noise(u * 4.3 + 1.7, v * 4.3) * 0.35;
        sea = clamp((sea - 0.47) * 5, 0, 1) * clamp(1.25 - v * 0.9, 0, 1);
        var fine = noise(u * 22, v * 22) * 0.5 + noise(u * 55, v * 55) * 0.3 + noise(u * 120, v * 120) * 0.2;
        var k = y * size + x;
        albedo[k] = 0.97 - sea * 0.4 + (fine - 0.5) * 0.2;
        height[k] = fine * 0.012 * (1 - sea * 0.7);
      }
    }
    craters.forEach(function (c) {
      var reach = Math.ceil(c[2] * 1.5 * size / 2);
      var cx = Math.round((c[0] + 1) / 2 * size), cy = Math.round((c[1] + 1) / 2 * size);
      for (var y2 = Math.max(0, cy - reach); y2 < Math.min(size, cy + reach); y2++) {
        for (var x2 = Math.max(0, cx - reach); x2 < Math.min(size, cx + reach); x2++) {
          var q = Math.hypot(x2 - cx, y2 - cy) / (c[2] * size / 2);
          if (q > 1.5) continue;
          var lift = q < 1 ? q * q * 1.3 - 1 : 0.3 * Math.pow((1.5 - q) / 0.5, 2);
          height[y2 * size + x2] += lift * c[2] * 0.2;
        }
      }
    });
    return { albedo: albedo, height: height, size: size };
  }

  // elong: 0 new, 180 full, 360 new again. The lit side faces +x while waxing.
  function lightMoon(ctx, surf, elong) {
    var n = surf.size, img = ctx.createImageData(n, n), px = img.data;
    var e = elong * Math.PI / 180;
    var lx = Math.sin(e), lz = -Math.cos(e);
    var earth = 0.085 * (1 + Math.cos(e)) / 2 + 0.006; // light off the Earth fills the dark side
    // a thin crescent is lit at a very low angle: expose for it, and soften the
    // relief so it stays an unbroken line, as it looks to the eye
    var lean = (1 + Math.cos(e)) / 2;
    var gain = 1 + lean * lean * 1.3, relief = 1.4 * (1 - lean * 0.93);
    for (var y = 0; y < n; y++) {
      var v = (y / (n - 1)) * 2 - 1;
      for (var x = 0; x < n; x++) {
        var u = (x / (n - 1)) * 2 - 1, rr = u * u + v * v;
        if (rr > 1) continue;
        var k = y * n + x, z = Math.sqrt(1 - rr);
        var gx = x > 0 && x < n - 1 ? (surf.height[k + 1] - surf.height[k - 1]) * n * 0.25 : 0;
        var sun = (u - gx * relief) * lx + z * lz;
        // the Moon is nearly as bright at its edge as in the middle
        var lit = sun > 0 ? Math.min(1.15, Math.pow(sun, 0.42) * gain) : 0;
        var a = surf.albedo[k];
        var i = k * 4;
        px[i] = 255 * Math.pow(clamp(lit * a * 1.0 + earth * a * 0.8, 0, 1), 0.8);
        px[i + 1] = 255 * Math.pow(clamp(lit * a * 0.93 + earth * a * 0.95, 0, 1), 0.8);
        px[i + 2] = 255 * Math.pow(clamp(lit * a * 0.79 + earth * a * 1.25, 0, 1), 0.8);
        px[i + 3] = 255 * clamp((1 - Math.sqrt(rr)) * n / 2, 0, 1);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function miniMoon(ctx, x, y, r, elong, tilt) {
    var e = A.rev(elong), wax = e < 180, m = Math.cos(e * A.D2R);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = "#2b3350";
    ctx.fill();
    ctx.beginPath();
    if (wax) {
      ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
      ctx.ellipse(0, 0, r * Math.abs(m), r, 0, Math.PI / 2, -Math.PI / 2, m > 0);
    } else {
      ctx.arc(0, 0, r, Math.PI / 2, -Math.PI / 2, false);
      ctx.ellipse(0, 0, r * Math.abs(m), r, 0, -Math.PI / 2, Math.PI / 2, m > 0);
    }
    ctx.fillStyle = "#f6e7c4";
    ctx.fill();
    ctx.restore();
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
    this.surface = makeSurface(420);
    this.moon = document.createElement("canvas");
    this.moon.width = this.moon.height = 420;
    this.moonCtx = this.moon.getContext("2d");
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
    var font = function (size, weight) {
      return (weight || 500) + " " + size * (small ? 1.5 : 1) + "px Archivo, system-ui, sans-serif";
    };
    ctx.setTransform(k, 0, 0, k, C * k, C * k);
    ctx.clearRect(-C, -C, 720, 720);

    /* the plate */
    var plate = ctx.createRadialGradient(-90, -140, 30, 0, 0, R_OUT);
    plate.addColorStop(0, "#1c2547");
    plate.addColorStop(0.6, "#10162c");
    plate.addColorStop(1, "#0a0e1d");
    ctx.beginPath();
    ctx.arc(0, 0, R_OUT, 0, TAU);
    ctx.fillStyle = plate;
    ctx.fill();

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
      this.arcText(SHORT[m], m * TAU / 12, R_MONTH, font(small ? 17 : 19, m === now ? 700 : 500),
        m === now ? "#ffd98a" : "#aab3d2");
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
    ctx.beginPath(); // the fixed pointer
    ctx.moveTo(0, -R_IN + 1);
    ctx.lineTo(-9, -R_IN - 11);
    ctx.lineTo(9, -R_IN - 11);
    ctx.closePath();
    ctx.fillStyle = "#ffd98a";
    ctx.fill();

    /* moon ring */
    var ev = this.data.evenings, n = ev.length;
    var handA = this.hand / n * TAU;
    ctx.save();
    ctx.rotate(handA);
    ctx.strokeStyle = "#ffd98a";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, -R_DAYS, 27, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -R_DAYS + 27);
    ctx.lineTo(0, -R_HOURS - 11);
    ctx.stroke();
    ctx.restore();
    for (var i = 0; i < n; i++) {
      var a = i / n * TAU;
      var near = Math.abs(((i - this.hand + n * 1.5) % n) - n / 2);
      var r = 14 + 5.5 * clamp(1 - near, 0, 1);
      miniMoon(ctx, Math.sin(a) * R_DAYS, -Math.cos(a) * R_DAYS, r, ev[i].elong, 0);
      if (ev[i].color) { // how the crescent scores on the evenings that decide the month
        ctx.beginPath();
        ctx.arc(0, 0, R_DAYS + 27, a - Math.PI / 2 - TAU / n * 0.36, a - Math.PI / 2 + TAU / n * 0.36);
        ctx.lineWidth = 4.5;
        ctx.lineCap = "round";
        ctx.strokeStyle = ev[i].color;
        ctx.stroke();
      }
    }

    /* hour ring: noon at the top, midnight at the bottom */
    var info = this.info;
    var ang = function (h) { return (h / 24) * TAU - Math.PI / 2; };
    var steps = info.sun.length - 1;
    ctx.lineCap = "butt";
    for (var s = 0; s < steps; s += 0.25) {
      var s0 = Math.floor(s), alt = info.sun[s0] + (info.sun[s0 + 1] - info.sun[s0]) * (s - s0);
      ctx.beginPath();
      ctx.arc(0, 0, R_HOURS, ang(s / steps * 24) - 0.002, ang((s + 0.25) / steps * 24) + 0.002);
      ctx.lineWidth = 15;
      ctx.strokeStyle = skyColor(alt);
      ctx.stroke();
    }
    ctx.lineCap = "round";
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = "#f4f1e6";
    var from = -1;
    for (var j = 0; j <= steps + 1; j++) {
      var up = j <= steps && info.moon[j] > 0;
      if (up && from < 0) from = j;
      if (!up && from >= 0) {
        ctx.beginPath();
        ctx.arc(0, 0, R_HOURS, ang(from / steps * 24), ang((j - 1) / steps * 24));
        ctx.stroke();
        from = -1;
      }
    }
    for (var h = 0; h < 24; h++) {
      ctx.save();
      ctx.rotate(h / 24 * TAU);
      ctx.fillStyle = "rgba(200,208,232," + (h % 6 ? 0.35 : 0.9) + ")";
      ctx.fillRect(-0.75, -R_HOURS + 12, 1.5, h % 6 ? 5 : 9);
      ctx.restore();
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = font(16, 600);
    ctx.fillStyle = "#c7cfe8";
    var lr = R_HOURS - (small ? 38 : 33);
    [["12", 0], ["18", 6], ["00", 12], ["06", 18]].forEach(function (p) {
      var t = p[1] / 24 * TAU;
      ctx.fillText(p[0], Math.sin(t) * lr, -Math.cos(t) * lr);
    });

    /* the Moon */
    var elong = ev[this.day].elong;
    var lo = Math.floor(this.hand) % n, hi = (lo + 1) % n, f = this.hand - Math.floor(this.hand);
    elong = A.rev(ev[lo].elong + A.rev180(ev[hi].elong - ev[lo].elong) * f);
    if (this.lastElong !== elong) { lightMoon(this.moonCtx, this.surface, elong); this.lastElong = elong; }
    var bright = (1 - Math.cos(elong * A.D2R)) / 2;
    var glow = ctx.createRadialGradient(0, MOON_Y, MOON_R * 0.9, 0, MOON_Y, MOON_R * 1.75);
    glow.addColorStop(0, "rgba(255,226,160," + (0.07 + bright * 0.26) + ")");
    glow.addColorStop(1, "rgba(255,226,160,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, MOON_Y, MOON_R * 1.75, 0, TAU);
    ctx.fill();
    ctx.save();
    ctx.translate(0, MOON_Y);
    ctx.rotate(info.tilt);
    ctx.drawImage(this.moon, -MOON_R, -MOON_R, MOON_R * 2, MOON_R * 2);
    ctx.restore();

    ctx.font = font(22, 700);
    ctx.fillStyle = "#fff";
    ctx.fillText(info.title, 0, small ? 106 : 106);
    ctx.font = font(16, 500);
    ctx.fillStyle = "#b9c0d8";
    ctx.fillText(info.sub, 0, small ? 140 : 131);
  };

  function skyColor(alt) {
    var stops = [[-18, [13, 20, 48]], [-9, [40, 48, 104]], [-3, [142, 74, 104]], [0, [232, 128, 70]], [7, [246, 184, 84]], [40, [255, 222, 148]]];
    if (alt <= -18) return "rgb(13,20,48)";
    for (var i = 1; i < stops.length; i++) {
      if (alt <= stops[i][0]) {
        var a = stops[i - 1], b = stops[i], t = (alt - a[0]) / (b[0] - a[0]);
        return "rgb(" + a[1].map(function (v, q) { return Math.round(v + (b[1][q] - v) * t); }).join(",") + ")";
      }
    }
    return "rgb(255,222,148)";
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
      return p.r > R_HOURS + 12 ? "day" : null;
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
      if (!h) return;
      self.hold = null;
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
