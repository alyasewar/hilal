/*
 * astro.js — lunar crescent visibility engine.
 *
 * Everything here is computed from first principles; nothing is table-driven
 * or hard-coded to a particular date.
 *
 *   Sun        low-precision Kepler solution (~0.01 deg)
 *   Moon       orbital elements + the 12 largest longitude perturbations,
 *              5 in latitude, 2 in distance (~2 arcmin in longitude)
 *   Parallax   exact, via rectangular topocentric reduction on the IAU 1976
 *              reference ellipsoid
 *   Criteria   Odeh (2004) and Yallop (1997), both evaluated at Yallop's
 *              "best time" = sunset + 4/9 * lag
 *
 * Angles are in degrees unless a name ends in Rad. Times are Julian Days (UT).
 */
(function (global) {
  "use strict";

  var D2R = Math.PI / 180;
  var R2D = 180 / Math.PI;
  var FLATTENING = 1 / 298.257;
  var EARTH_RADIUS_KM = 6378.14;

  function rev(x) {
    return x - 360 * Math.floor(x / 360);
  }

  // Wrap to (-180, 180].
  function rev180(x) {
    var v = rev(x);
    return v > 180 ? v - 360 : v;
  }

  function sind(x) { return Math.sin(x * D2R); }
  function cosd(x) { return Math.cos(x * D2R); }
  function tand(x) { return Math.tan(x * D2R); }
  function asind(x) { return Math.asin(Math.max(-1, Math.min(1, x))) * R2D; }
  function acosd(x) { return Math.acos(Math.max(-1, Math.min(1, x))) * R2D; }
  function atan2d(y, x) { return Math.atan2(y, x) * R2D; }

  /* ------------------------------------------------------------------ time */

  // Gregorian calendar date (UT) -> Julian Day.
  function julianDay(year, month, day, hours) {
    var y = year;
    var m = month;
    if (m <= 2) {
      y -= 1;
      m += 12;
    }
    var a = Math.floor(y / 100);
    var b = 2 - a + Math.floor(a / 4);
    var jd =
      Math.floor(365.25 * (y + 4716)) +
      Math.floor(30.6001 * (m + 1)) +
      day +
      b -
      1524.5;
    return jd + (hours || 0) / 24;
  }

  // Julian Day -> { year, month, day, hours } in UT.
  function calendarDate(jd) {
    var z = Math.floor(jd + 0.5);
    var f = jd + 0.5 - z;
    var a = z;
    if (z >= 2299161) {
      var alpha = Math.floor((z - 1867216.25) / 36524.25);
      a = z + 1 + alpha - Math.floor(alpha / 4);
    }
    var b = a + 1524;
    var c = Math.floor((b - 122.1) / 365.25);
    var d = Math.floor(365.25 * c);
    var e = Math.floor((b - d) / 30.6001);
    var day = b - d - Math.floor(30.6001 * e) + f;
    var month = e < 14 ? e - 1 : e - 13;
    var year = month > 2 ? c - 4716 : c - 4715;
    var dayInt = Math.floor(day);
    return {
      year: year,
      month: month,
      day: dayInt,
      hours: (day - dayInt) * 24,
    };
  }

  // Days since the 2000 Jan 0.0 epoch used by the series below.
  function epochDays(jd) {
    return jd - 2451543.5;
  }

  function obliquity(d) {
    return 23.4393 - 3.563e-7 * d;
  }

  /* ------------------------------------------------------------------- sun */

  function sunEcliptic(jd) {
    var d = epochDays(jd);
    var w = 282.9404 + 4.70935e-5 * d;
    var e = 0.016709 - 1.151e-9 * d;
    var M = rev(356.047 + 0.9856002585 * d);

    // One Newton step on Kepler's equation is ample at this eccentricity.
    var E = M + R2D * e * sind(M) * (1 + e * cosd(M));
    var xv = cosd(E) - e;
    var yv = Math.sqrt(1 - e * e) * sind(E);
    var v = atan2d(yv, xv);
    var r = Math.sqrt(xv * xv + yv * yv);

    return {
      lon: rev(v + w),
      lat: 0,
      dist: r, // AU
      meanLon: rev(M + w),
      meanAnomaly: M,
    };
  }

  // Greenwich mean sidereal time, in degrees.
  function gmst(jd) {
    var sun = sunEcliptic(jd);
    var ut = (jd + 0.5 - Math.floor(jd + 0.5)) * 24;
    return rev(sun.meanLon + 180 + ut * 15);
  }

  function sunEquatorial(jd) {
    var d = epochDays(jd);
    var ecl = obliquity(d);
    var s = sunEcliptic(jd);
    var xe = cosd(s.lon);
    var ye = sind(s.lon) * cosd(ecl);
    var ze = sind(s.lon) * sind(ecl);
    return {
      ra: rev(atan2d(ye, xe)),
      dec: atan2d(ze, Math.sqrt(xe * xe + ye * ye)),
      dist: s.dist * 23454.8, // AU -> Earth radii
      lon: s.lon,
    };
  }

  /* ------------------------------------------------------------------ moon */

  function moonEcliptic(jd) {
    var d = epochDays(jd);

    var N = rev(125.1228 - 0.0529538083 * d); // ascending node
    var i = 5.1454;
    var w = rev(318.0634 + 0.1643573223 * d); // argument of perigee
    var a = 60.2666; // Earth radii
    var e = 0.0549;
    var M = rev(115.3654 + 13.0649929509 * d); // mean anomaly

    // Kepler, iterated — lunar eccentricity needs more than one pass.
    var E = M + R2D * e * sind(M) * (1 + e * cosd(M));
    for (var k = 0; k < 6; k++) {
      var dE = (E - R2D * e * sind(E) - M) / (1 - e * cosd(E));
      E -= dE;
      if (Math.abs(dE) < 1e-9) break;
    }

    var xv = a * (cosd(E) - e);
    var yv = a * Math.sqrt(1 - e * e) * sind(E);
    var v = atan2d(yv, xv);
    var r = Math.sqrt(xv * xv + yv * yv);

    // Orbital plane -> ecliptic.
    var xh = r * (cosd(N) * cosd(v + w) - sind(N) * sind(v + w) * cosd(i));
    var yh = r * (sind(N) * cosd(v + w) + cosd(N) * sind(v + w) * cosd(i));
    var zh = r * sind(v + w) * sind(i);

    var lon = rev(atan2d(yh, xh));
    var lat = atan2d(zh, Math.sqrt(xh * xh + yh * yh));

    // Perturbations. Ls/Lm are mean longitudes, D elongation, F argument
    // of latitude.
    var sun = sunEcliptic(jd);
    var Ls = sun.meanLon;
    var Ms = sun.meanAnomaly;
    var Lm = rev(N + w + M);
    var Mm = M;
    var Dm = rev(Lm - Ls);
    var F = rev(Lm - N);

    lon +=
      -1.274 * sind(Mm - 2 * Dm) + //  evection
      0.658 * sind(2 * Dm) + //        variation
      -0.186 * sind(Ms) + //           yearly equation
      -0.059 * sind(2 * Mm - 2 * Dm) +
      -0.057 * sind(Mm - 2 * Dm + Ms) +
      0.053 * sind(Mm + 2 * Dm) +
      0.046 * sind(2 * Dm - Ms) +
      0.041 * sind(Mm - Ms) +
      -0.035 * sind(Dm) + //           parallactic equation
      -0.031 * sind(Mm + Ms) +
      -0.015 * sind(2 * F - 2 * Dm) +
      0.011 * sind(Mm - 4 * Dm);

    lat +=
      -0.173 * sind(F - 2 * Dm) +
      -0.055 * sind(Mm - F - 2 * Dm) +
      -0.046 * sind(Mm + F - 2 * Dm) +
      0.033 * sind(F + 2 * Dm) +
      0.017 * sind(2 * Mm + F);

    r += -0.58 * cosd(Mm - 2 * Dm) - 0.46 * cosd(2 * Dm);

    return { lon: rev(lon), lat: lat, dist: r };
  }

  function moonEquatorial(jd) {
    var d = epochDays(jd);
    var ecl = obliquity(d);
    var m = moonEcliptic(jd);
    var xg = m.dist * cosd(m.lon) * cosd(m.lat);
    var yg = m.dist * sind(m.lon) * cosd(m.lat);
    var zg = m.dist * sind(m.lat);
    var xe = xg;
    var ye = yg * cosd(ecl) - zg * sind(ecl);
    var ze = yg * sind(ecl) + zg * cosd(ecl);
    return {
      ra: rev(atan2d(ye, xe)),
      dec: atan2d(ze, Math.sqrt(xe * xe + ye * ye)),
      dist: m.dist, // Earth radii
      lon: m.lon,
      lat: m.lat,
    };
  }

  /* ------------------------------------------------- observer and topocentre */

  // Observer's geocentric position on the reference ellipsoid, in Earth radii.
  function observerVector(latDeg, heightM) {
    var u = Math.atan((1 - FLATTENING) * tand(latDeg));
    var h = (heightM || 0) / (EARTH_RADIUS_KM * 1000);
    return {
      rhoCos: Math.cos(u) + h * cosd(latDeg),
      rhoSin: (1 - FLATTENING) * Math.sin(u) + h * sind(latDeg),
    };
  }

  // Exact parallax reduction: subtract the observer vector in the equatorial
  // frame. No small-angle approximations, no polar singularity.
  function topocentric(eq, jd, latDeg, lonDeg, heightM) {
    var theta = rev(gmst(jd) + lonDeg);
    var obs = observerVector(latDeg, heightM);
    var x = eq.dist * cosd(eq.dec) * cosd(eq.ra) - obs.rhoCos * cosd(theta);
    var y = eq.dist * cosd(eq.dec) * sind(eq.ra) - obs.rhoCos * sind(theta);
    var z = eq.dist * sind(eq.dec) - obs.rhoSin;
    var dist = Math.sqrt(x * x + y * y + z * z);
    return {
      ra: rev(atan2d(y, x)),
      dec: atan2d(z, Math.sqrt(x * x + y * y)),
      dist: dist,
    };
  }

  // Horizontal coordinates. Azimuth is measured from north, through east.
  function horizontal(eq, jd, latDeg, lonDeg) {
    var ha = rev(gmst(jd) + lonDeg - eq.ra);
    var alt = asind(
      sind(latDeg) * sind(eq.dec) + cosd(latDeg) * cosd(eq.dec) * cosd(ha)
    );
    var az = rev(
      atan2d(
        -cosd(eq.dec) * sind(ha),
        sind(eq.dec) * cosd(latDeg) - cosd(eq.dec) * cosd(ha) * sind(latDeg)
      )
    );
    return { alt: alt, az: az, ha: rev180(ha) };
  }

  function sunAltitude(jd, lat, lon) {
    return horizontal(sunEquatorial(jd), jd, lat, lon).alt;
  }

  function moonTopoAltitude(jd, lat, lon, height) {
    var eq = moonEquatorial(jd);
    return horizontal(topocentric(eq, jd, lat, lon, height), jd, lat, lon).alt;
  }

  // Apparent horizon for the Moon's upper limb: refraction, semi-diameter and
  // parallax (Meeus, Astronomical Algorithms, ch. 15).
  function moonSetAltitude(jd) {
    var parallax = asind(1 / moonEquatorial(jd).dist);
    return 0.7275 * parallax - 0.5666;
  }

  // Positive while the Moon is up. The limit above already contains the parallax,
  // so it has to be compared with the geocentric altitude; using the topocentric
  // one would count parallax twice and set the Moon about five minutes early.
  function moonAboveSet(jd, lat, lon) {
    return horizontal(moonEquatorial(jd), jd, lat, lon).alt - moonSetAltitude(jd);
  }

  var SUN_SET_ALTITUDE = -0.8333; // refraction + solar semi-diameter

  /* ------------------------------------------------------- event root-finder */

  // Bisect f between two Julian Days where it changes sign.
  function bisect(f, lo, hi, iterations) {
    var flo = f(lo);
    var a = lo;
    var b = hi;
    for (var i = 0; i < (iterations || 40); i++) {
      var mid = (a + b) / 2;
      var fm = f(mid);
      if (fm === 0) return mid;
      if (fm > 0 === flo > 0) {
        a = mid;
        flo = fm;
      } else {
        b = mid;
      }
    }
    return (a + b) / 2;
  }

  // Scan forward from `fromJd` for the first downward zero crossing of f.
  function findSetting(f, fromJd, spanDays, stepMinutes) {
    var step = (stepMinutes || 10) / 1440;
    var prev = f(fromJd);
    for (var t = fromJd + step; t <= fromJd + spanDays; t += step) {
      var cur = f(t);
      if (prev > 0 && cur <= 0) {
        return bisect(f, t - step, t, 32);
      }
      prev = cur;
    }
    return null;
  }

  // UT of local solar noon on the UT day containing `jdDayStart`.
  function localNoonGuess(jdMidnightUt, lon) {
    return jdMidnightUt + 0.5 - lon / 360;
  }

  /*
   * Sunset for the local evening of the UT date starting at jdMidnightUt.
   * "Local" is longitude-based, so the result is well defined everywhere
   * without reference to civil time zones.
   */
  function sunsetFor(jdMidnightUt, lat, lon) {
    var noon = localNoonGuess(jdMidnightUt, lon);
    var f = function (t) {
      return sunAltitude(t, lat, lon) - SUN_SET_ALTITUDE;
    };
    if (f(noon) <= 0) return null; // sun already down at local noon: polar night
    return findSetting(f, noon, 0.75, 8);
  }

  function moonsetAfter(jdSunset, lat, lon, height) {
    var f = function (t) { return moonAboveSet(t, lat, lon); };
    if (f(jdSunset) <= 0) return null; // moon is already below the horizon
    return findSetting(f, jdSunset, 1.2, 8);
  }

  /* -------------------------------------------------------------- new moon */

  // Geocentric elongation in ecliptic longitude, wrapped to (-180, 180].
  function elongationInLongitude(jd) {
    return rev180(moonEcliptic(jd).lon - sunEcliptic(jd).lon);
  }

  // Instant of the conjunction belonging to lunation k (k = 0 is Jan 2000).
  function newMoonForLunation(k) {
    var jd = 2451550.09766 + 29.530588861 * k; // Meeus mean phase
    for (var i = 0; i < 12; i++) {
      var e = elongationInLongitude(jd);
      var delta = e / 12.1907; // mean elongation rate, deg/day
      jd -= delta;
      if (Math.abs(delta) < 1e-6) break;
    }
    return jd;
  }

  function nearestNewMoon(jd) {
    var k = Math.round((jd - 2451550.09766) / 29.530588861);
    var best = null;
    for (var dk = -1; dk <= 1; dk++) {
      var nm = newMoonForLunation(k + dk);
      if (best === null || Math.abs(nm - jd) < Math.abs(best - jd)) best = nm;
    }
    return best;
  }

  /* --------------------------------------------------- Hijri (tabular civil) */

  // Tabular Islamic calendar. Used only to locate the right lunation; the
  // actual month start comes from the visibility computation.
  function hijriToJd(hy, hm, hd) {
    return (
      hd +
      Math.ceil(29.5 * (hm - 1)) +
      (hy - 1) * 354 +
      Math.floor((3 + 11 * hy) / 30) +
      1948439.5
    );
  }

  function jdToHijri(jd) {
    var z = Math.floor(jd - 0.5) + 0.5;
    var hy = Math.floor((30 * (z - 1948439.5) + 10646) / 10631);
    var firstDay = hijriToJd(hy, 1, 1);
    var dayOfYear = Math.floor(z - firstDay) + 1;
    var hm = Math.min(12, Math.ceil(dayOfYear / 29.5));
    var hd = Math.floor(z - hijriToJd(hy, hm, 1)) + 1;
    return { year: hy, month: hm, day: hd };
  }

  /* ----------------------------------------------------------- the criteria */

  var ODEH_ZONES = [
    { id: "A", min: 5.65, label: "Visible to the naked eye", color: "green" },
    { id: "B", min: 2.0, label: "Optical aid finds it, eye may follow", color: "magenta" },
    { id: "C", min: -0.96, label: "Optical aid only", color: "blue" },
    { id: "D", min: -Infinity, label: "Not visible", color: "red" },
  ];

  var YALLOP_ZONES = [
    { id: "A", min: 0.216, label: "Easily visible", color: "green" },
    { id: "B", min: -0.014, label: "Visible under perfect conditions", color: "green" },
    { id: "C", min: -0.16, label: "May need optical aid to find", color: "magenta" },
    { id: "D", min: -0.232, label: "Needs optical aid to see", color: "blue" },
    { id: "E", min: -0.293, label: "Not visible with a telescope", color: "red" },
    { id: "F", min: -Infinity, label: "Below the Danjon limit", color: "red" },
  ];

  function classify(zones, value) {
    for (var i = 0; i < zones.length; i++) {
      if (value >= zones[i].min) return zones[i];
    }
    return zones[zones.length - 1];
  }

  /*
   * Full evaluation for one place and one local evening.
   *
   * jdMidnightUt — 00:00 UT of the Gregorian date whose evening is wanted
   * Returns null-ish results (visible: false, reason set) when the geometry
   * rules the sighting out before any criterion applies.
   */
  function evaluate(jdMidnightUt, lat, lon, height) {
    var sunset = sunsetFor(jdMidnightUt, lat, lon);
    if (sunset === null) {
      return { ok: false, reason: "no-sunset" };
    }

    var moonset = moonsetAfter(sunset, lat, lon, height);
    if (moonset === null) {
      // The Moon sets before the Sun: the crescent cannot be seen at dusk.
      return {
        ok: true,
        sunset: sunset,
        moonset: null,
        lagMinutes: 0,
        moonSetsFirst: true,
        odeh: { value: -99, zone: ODEH_ZONES[3] },
        yallop: { value: -9.9, zone: YALLOP_ZONES[5] },
      };
    }

    var lag = (moonset - sunset) * 1440; // minutes
    var best = sunset + (4 / 9) * (moonset - sunset);

    var sunEq = sunEquatorial(best);
    var moonEq = moonEquatorial(best);
    var moonTopoEq = topocentric(moonEq, best, lat, lon, height);

    var sunHz = horizontal(sunEq, best, lat, lon);
    var moonGeoHz = horizontal(moonEq, best, lat, lon);
    var moonTopoHz = horizontal(moonTopoEq, best, lat, lon);

    // Geocentric arc of light (elongation of the centres).
    var arclGeo = acosd(
      sind(sunEq.dec) * sind(moonEq.dec) +
        cosd(sunEq.dec) * cosd(moonEq.dec) * cosd(sunEq.ra - moonEq.ra)
    );
    var arclTopo = acosd(
      sind(sunHz.alt) * sind(moonTopoHz.alt) +
        cosd(sunHz.alt) * cosd(moonTopoHz.alt) * cosd(sunHz.az - moonTopoHz.az)
    );

    var arcvGeo = moonGeoHz.alt - sunHz.alt;
    var arcvTopo = moonTopoHz.alt - sunHz.alt;
    var daz = rev180(sunHz.az - moonTopoHz.az);

    // Semi-diameter and crescent width.
    var parallax = asind(1 / moonEq.dist); // degrees
    var sdGeo = 0.27245 * parallax * 60; // arcmin
    var sdTopo = sdGeo * (1 + sind(moonTopoHz.alt) * sind(parallax));
    var wTopo = sdTopo * (1 - cosd(arclTopo)); // arcmin
    var wYallop = sdTopo * (1 - cosd(arclGeo)); // arcmin, Yallop's W'

    // Odeh (2004), ICOP. Topocentric ARCV and crescent width.
    var odehLimit =
      -0.1018 * wTopo * wTopo * wTopo +
      0.7319 * wTopo * wTopo -
      6.3226 * wTopo +
      7.1651;
    var V = arcvTopo - odehLimit;

    // Yallop (1997) q-test. Geocentric ARCV, topocentric width.
    var yallopLimit =
      11.8371 -
      6.3226 * wYallop +
      0.7319 * wYallop * wYallop -
      0.1018 * wYallop * wYallop * wYallop;
    var q = (arcvGeo - yallopLimit) / 10;

    var conjunction = nearestNewMoon(sunset);
    var ageHours = (sunset - conjunction) * 24;
    var illumination = (1 - cosd(arclGeo)) / 2;

    // Position angle of the bright limb, measured from north through east.
    var limbAngle = rev(
      atan2d(
        cosd(sunEq.dec) * sind(sunEq.ra - moonEq.ra),
        sind(sunEq.dec) * cosd(moonEq.dec) -
          cosd(sunEq.dec) * sind(moonEq.dec) * cosd(sunEq.ra - moonEq.ra)
      )
    );

    return {
      ok: true,
      sunset: sunset,
      moonset: moonset,
      bestTime: best,
      lagMinutes: lag,
      moonSetsFirst: false,
      moonAltTopo: moonTopoHz.alt,
      moonAltGeo: moonGeoHz.alt,
      moonAz: moonTopoHz.az,
      moonHa: moonTopoHz.ha,
      moonDec: moonTopoEq.dec,
      sunAz: sunHz.az,
      sunAltAtBest: sunHz.alt,
      arclGeo: arclGeo,
      arclTopo: arclTopo,
      arcvGeo: arcvGeo,
      arcvTopo: arcvTopo,
      daz: daz,
      widthTopo: wTopo,
      widthYallop: wYallop,
      semiDiameter: sdTopo,
      parallax: parallax * 60,
      distanceKm: moonEq.dist * EARTH_RADIUS_KM,
      ageHours: ageHours,
      conjunction: conjunction,
      illumination: illumination,
      limbAngle: limbAngle,
      odeh: { value: V, zone: classify(ODEH_ZONES, V) },
      yallop: { value: q, zone: classify(YALLOP_ZONES, q) },
    };
  }

  /*
   * Lightweight variant for the world grid: returns only the criterion value.
   * Reuses a caller-supplied sunset bracket hint to cut the search short.
   */
  function gridValue(jdMidnightUt, lat, lon, criterion) {
    var r = evaluate(jdMidnightUt, lat, lon, 0);
    if (!r.ok) return NaN;
    if (r.moonSetsFirst) return criterion === "yallop" ? -1.2 : -12;
    return criterion === "yallop" ? r.yallop.value : r.odeh.value;
  }

  /*
   * First evening, at a given place, on which the new crescent reaches a
   * requested visibility level. Starts on the day of the conjunction.
   */
  function firstVisibleEvening(conjunctionJd, lat, lon, opts) {
    var criterion = (opts && opts.criterion) || "odeh";
    var naked = !opts || opts.nakedEye !== false;
    var start = Math.floor(conjunctionJd - 0.5) + 0.5; // 00:00 UT that day
    for (var i = 0; i < 5; i++) {
      var jd = start + i;
      var r = evaluate(jd, lat, lon, 0);
      if (!r.ok || r.moonSetsFirst) continue;
      if (r.sunset < conjunctionJd) continue; // conjunction not yet past
      var pass;
      if (criterion === "yallop") {
        pass = naked ? r.yallop.value > -0.014 : r.yallop.value > -0.232;
      } else {
        pass = naked ? r.odeh.value >= 5.65 : r.odeh.value >= -0.96;
      }
      if (pass) return { jd: jd, result: r, offsetDays: i };
    }
    return null;
  }

  global.Astro = {
    D2R: D2R,
    R2D: R2D,
    rev: rev,
    rev180: rev180,
    julianDay: julianDay,
    calendarDate: calendarDate,
    gmst: gmst,
    sunEquatorial: sunEquatorial,
    sunEcliptic: sunEcliptic,
    moonEquatorial: moonEquatorial,
    moonEcliptic: moonEcliptic,
    topocentric: topocentric,
    horizontal: horizontal,
    sunAltitude: sunAltitude,
    moonTopoAltitude: moonTopoAltitude,
    moonAboveSet: moonAboveSet,
    sunsetFor: sunsetFor,
    moonsetAfter: moonsetAfter,
    newMoonForLunation: newMoonForLunation,
    nearestNewMoon: nearestNewMoon,
    hijriToJd: hijriToJd,
    jdToHijri: jdToHijri,
    evaluate: evaluate,
    gridValue: gridValue,
    firstVisibleEvening: firstVisibleEvening,
    classify: classify,
    ODEH_ZONES: ODEH_ZONES,
    YALLOP_ZONES: YALLOP_ZONES,
  };
})(typeof window !== "undefined" ? window : globalThis);
