/**
 * The geometry kit for the "js" mesh-recipe language: plain JavaScript that
 * runs inside the QuickJS sandbox (see jsRecipe.ts) before the building
 * agent's code. It defines the kit as globals; whatever the agent adds to
 * parts becomes the mesh. LAWS/natural/harness/js-kit.md is the reference
 * the agent reads, so keep the two in step.
 *
 * Conventions: Y up, metres, linear rgb 0..1 vertex colours, counter-clockwise
 * front faces. Internals live in a closure; only the documented names (plus
 * `__holoPack`, which the host takes and removes before the agent runs) are
 * put on globalThis.
 *
 * This is a String.raw template: no backticks and no dollar-brace inside.
 */
export const JS_KIT_SOURCE = String.raw`
(function () {
  "use strict";
  var G = globalThis;
  var LIMITS = G.__HOLO_LIMITS || { maxTriangles: 200000, maxVertices: 200000 };
  delete G.__HOLO_LIMITS;
  var SLOT_RE = /^[a-z][a-z0-9-]{0,31}$/;
  var MAX_SLOTS = 8;
  var TAU = Math.PI * 2;
  var totalVertices = 0;
  var totalTriangles = 0;
  var parts = [];
  var partsBySlot = Object.create(null);

  function fail(message) { throw new Error(message); }
  function isNum(x) { return typeof x === "number" && isFinite(x); }
  function show(v) {
    try { var s = JSON.stringify(v); return s === undefined ? String(v) : s.slice(0, 80); }
    catch (e) { return String(v); }
  }
  function vec3(v, what) {
    if (!v || !isNum(v[0]) || !isNum(v[1]) || !isNum(v[2])) fail(what + " must be [x, y, z] with three finite numbers, got " + show(v));
    return v;
  }
  function intOpt(v, def, lo, hi, what) {
    if (v === undefined || v === null) return def;
    if (!isNum(v)) fail(what + " must be a number, got " + show(v));
    var n = Math.round(v);
    if (n < lo || n > hi) fail(what + " must be between " + lo + " and " + hi + ", got " + v);
    return n;
  }
  function numOpt(v, def, what) {
    if (v === undefined || v === null) return def;
    if (!isNum(v)) fail(what + " must be a finite number, got " + show(v));
    return v;
  }
  function fnOrValue(v, args, what) {
    var out = typeof v === "function" ? v.apply(null, args) : v;
    if (!isNum(out)) fail(what + " must be a finite number, got " + show(out));
    return out;
  }
  function colorAt(c, args) {
    if (c === undefined || c === null) return null;
    var out = typeof c === "function" ? c.apply(null, args) : c;
    return out === undefined || out === null ? null : out;
  }

  // ---------- scalars ----------
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(e0, e1, x) { var t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
  function remap(x, a, b, c, d) { return c + (d - c) * ((x - a) / (b - a)); }

  // ---------- vectors ----------
  var v3 = {
    add: function (a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; },
    sub: function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; },
    scale: function (a, s) { return [a[0] * s, a[1] * s, a[2] * s]; },
    mul: function (a, b) { return [a[0] * b[0], a[1] * b[1], a[2] * b[2]]; },
    dot: function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; },
    cross: function (a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; },
    length: function (a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); },
    distance: function (a, b) { return v3.length(v3.sub(a, b)); },
    normalize: function (a) {
      var l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
      return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
    },
    lerp: function (a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; },
    rotate: function (v, axis, angle) {
      var k = v3.normalize(axis), c = Math.cos(angle), s = Math.sin(angle);
      var kxv = v3.cross(k, v), kdv = v3.dot(k, v);
      return [
        v[0] * c + kxv[0] * s + k[0] * kdv * (1 - c),
        v[1] * c + kxv[1] * s + k[1] * kdv * (1 - c),
        v[2] * c + kxv[2] * s + k[2] * kdv * (1 - c)
      ];
    }
  };

  // ---------- rotations (quaternions [x, y, z, w]) ----------
  function quatFromEuler(x, y, z) {
    var c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
    var s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
    return [
      s1 * c2 * c3 + c1 * s2 * s3,
      c1 * s2 * c3 - s1 * c2 * s3,
      c1 * c2 * s3 + s1 * s2 * c3,
      c1 * c2 * c3 - s1 * s2 * s3
    ];
  }
  function quatFromAxisAngle(axis, angle) {
    var k = v3.normalize(axis), s = Math.sin(angle / 2);
    return [k[0] * s, k[1] * s, k[2] * s, Math.cos(angle / 2)];
  }
  function quatMul(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
    ];
  }
  function toQuat(r) {
    if (r === undefined || r === null) return [0, 0, 0, 1];
    if (r.length === 3) { vec3(r, "rotation"); return quatFromEuler(r[0], r[1], r[2]); }
    if (r.length === 4 && isNum(r[0]) && isNum(r[1]) && isNum(r[2]) && isNum(r[3])) {
      var l = Math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2] + r[3] * r[3]);
      if (l < 1e-12) fail("a rotation quaternion must not be all zeros");
      return [r[0] / l, r[1] / l, r[2] / l, r[3] / l];
    }
    if (r.axis && isNum(r.angle)) return quatFromAxisAngle(vec3(r.axis, "rotation axis"), r.angle);
    fail("rotation must be [rx, ry, rz] in radians, a quaternion [x, y, z, w], or { axis, angle }; got " + show(r));
  }
  function quatRotate(q, v) {
    var tx = 2 * (q[1] * v[2] - q[2] * v[1]);
    var ty = 2 * (q[2] * v[0] - q[0] * v[2]);
    var tz = 2 * (q[0] * v[1] - q[1] * v[0]);
    return [
      v[0] + q[3] * tx + (q[1] * tz - q[2] * ty),
      v[1] + q[3] * ty + (q[2] * tx - q[0] * tz),
      v[2] + q[3] * tz + (q[0] * ty - q[1] * tx)
    ];
  }
  /** The rotation that turns +Y to point along dir, then spins it by spin radians about dir. */
  function alignY(dir, spin) {
    var d = v3.normalize(vec3(dir, "alignY direction"));
    var q;
    if (d[1] > 0.999999) q = [0, 0, 0, 1];
    else if (d[1] < -0.999999) q = [1, 0, 0, 0];
    else {
      var axis = v3.cross([0, 1, 0], d);
      q = quatFromAxisAngle(axis, Math.acos(clamp(d[1], -1, 1)));
    }
    if (spin) q = quatMul(q, quatFromAxisAngle([0, 1, 0], spin));
    return q;
  }

  // ---------- randomness and noise ----------
  function hashSeed(seed) {
    if (typeof seed === "string") {
      var h = 2166136261;
      for (var i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
      return h >>> 0;
    }
    var n = isNum(seed) ? seed : 0;
    var x = (Math.floor(n) ^ Math.floor((n - Math.floor(n)) * 4294967296)) | 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    return (x ^ (x >>> 16)) >>> 0;
  }
  function rng(seed) {
    var s = hashSeed(seed === undefined ? 1 : seed) | 0;
    function next() {
      s = (s + 0x6d2b79f5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    next.range = function (a, b) { return a + (b - a) * next(); };
    next.int = function (a, b) { return a + Math.floor((b - a + 1) * next()); };
    next.pick = function (list) { return list[Math.floor(next() * list.length)]; };
    next.chance = function (p) { return next() < p; };
    next.vary = function (x, amount) { return x * (1 + (next() * 2 - 1) * amount); };
    next.gauss = function () {
      var u = 1 - next(), v = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
    };
    return next;
  }
  function lattice(ix, iy, iz, seed) {
    var h = Math.imul(ix | 0, 73856093) ^ Math.imul(iy | 0, 19349663) ^ Math.imul(iz | 0, 83492791) ^ Math.imul(seed, 2654435761 | 0);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h ^= h >>> 16;
    return ((h >>> 0) / 4294967295) * 2 - 1;
  }
  function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  function noise3(x, y, z, seed) {
    var sd = hashSeed(seed === undefined ? 0 : seed) | 0;
    var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    var fx = fade(x - ix), fy = fade(y - iy), fz = fade(z - iz);
    var c000 = lattice(ix, iy, iz, sd), c100 = lattice(ix + 1, iy, iz, sd);
    var c010 = lattice(ix, iy + 1, iz, sd), c110 = lattice(ix + 1, iy + 1, iz, sd);
    var c001 = lattice(ix, iy, iz + 1, sd), c101 = lattice(ix + 1, iy, iz + 1, sd);
    var c011 = lattice(ix, iy + 1, iz + 1, sd), c111 = lattice(ix + 1, iy + 1, iz + 1, sd);
    var x00 = lerp(c000, c100, fx), x10 = lerp(c010, c110, fx);
    var x01 = lerp(c001, c101, fx), x11 = lerp(c011, c111, fx);
    return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz);
  }
  function fbm3(x, y, z, opts) {
    opts = opts || {};
    var octaves = intOpt(opts.octaves, 4, 1, 10, "fbm3 octaves");
    var seed = opts.seed === undefined ? 0 : opts.seed;
    var lac = numOpt(opts.lacunarity, 2, "fbm3 lacunarity");
    var gain = numOpt(opts.gain, 0.5, "fbm3 gain");
    var sum = 0, amp = 1, norm = 0, f = 1;
    var base = hashSeed(seed);
    for (var i = 0; i < octaves; i++) {
      var o = i * 17.31;
      sum += amp * noise3(x * f + o, y * f - o, z * f + o * 0.5, (base + i * 1013) | 0);
      norm += amp; amp *= gain; f *= lac;
    }
    return norm > 0 ? sum / norm : 0;
  }

  // ---------- colour ----------
  function toLinear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function rgb(r, g, b) {
    if (typeof r === "string") {
      var m = /^#?([0-9a-fA-F]{6})$/.exec(r);
      if (!m) fail("rgb needs a colour like \"#a0522d\", got " + show(r));
      var n = parseInt(m[1], 16);
      return [toLinear(((n >> 16) & 255) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)];
    }
    if (!isNum(r) || !isNum(g) || !isNum(b)) fail("rgb needs a hex string or three sRGB numbers 0..1");
    return [toLinear(clamp(r, 0, 1)), toLinear(clamp(g, 0, 1)), toLinear(clamp(b, 0, 1))];
  }
  function hsl(h, s, l) {
    h = ((h % 1) + 1) % 1;
    function f(n) {
      var k = (n + h * 12) % 12;
      var a = s * Math.min(l, 1 - l);
      return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    }
    return [toLinear(f(0)), toLinear(f(8)), toLinear(f(4))];
  }
  function mixColor(a, b, t) {
    t = clamp(t, 0, 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  // ---------- curves ----------
  function spline(points, samples, opts) {
    if (!points || points.length < 2) fail("spline needs at least two points");
    var closed = !!(opts && opts.closed);
    var n = points.length, dim = points[0].length;
    for (var q = 0; q < n; q++) {
      if (!points[q] || points[q].length !== dim) fail("spline points must all have the same number of numbers (point " + q + " is " + show(points[q]) + ")");
      for (var d0 = 0; d0 < dim; d0++) if (!isNum(points[q][d0])) fail("spline point " + q + " has a value that is not a finite number: " + show(points[q]));
    }
    var segs = closed ? n : n - 1;
    samples = intOpt(samples, segs * 8, 1, 4096, "spline samples");
    function P(i) {
      if (closed) return points[((i % n) + n) % n];
      return points[i < 0 ? 0 : i >= n ? n - 1 : i];
    }
    var out = [];
    for (var s = 0; s <= samples; s++) {
      var u = (s / samples) * segs;
      var k = Math.min(Math.floor(u), segs - 1), f = u - k, f2 = f * f, f3 = f2 * f;
      var p0 = P(k - 1), p1 = P(k), p2 = P(k + 1), p3 = P(k + 2);
      var pt = [];
      for (var d = 0; d < dim; d++) {
        pt.push(0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * f + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * f2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * f3));
      }
      out.push(pt);
    }
    return out;
  }

  // ---------- parts ----------
  function Part(slot, counted) {
    this.slot = slot;
    this.counted = counted;
    this.P = []; this.N = []; this.hasN = []; this.UV = []; this.C = []; this.I = [];
    this.anyUV = false; this.anyColor = false;
  }
  function addVertices(p, k) {
    var total = p.counted ? (totalVertices += k) : p.hasN.length + k;
    if (total > LIMITS.maxVertices) {
      fail("stopped: the recipe made more than " + LIMITS.maxVertices + " vertices, which is the vertex limit in the building law. Use fewer segments, sides or copies.");
    }
  }
  function addTriangles(p, k) {
    var total = p.counted ? (totalTriangles += k) : p.I.length / 3 + k;
    if (total > LIMITS.maxTriangles) {
      fail("stopped: the recipe made more than " + LIMITS.maxTriangles + " triangles, which is the triangle limit in the building law. Use fewer segments, sides or copies.");
    }
  }
  Part.prototype.vertex = function (pos, normal, uv, color) {
    vec3(pos, "vertex position");
    var index = this.hasN.length;
    addVertices(this, 1);
    this.P.push(+pos[0], +pos[1], +pos[2]);
    var n = null;
    if (normal) {
      vec3(normal, "vertex normal");
      var l = Math.sqrt(normal[0] * normal[0] + normal[1] * normal[1] + normal[2] * normal[2]);
      if (l > 1e-12) n = [normal[0] / l, normal[1] / l, normal[2] / l];
    }
    if (n) { this.N.push(n[0], n[1], n[2]); this.hasN.push(1); }
    else { this.N.push(0, 1, 0); this.hasN.push(0); }
    if (uv) {
      if (!isNum(uv[0]) || !isNum(uv[1])) fail("vertex uv must be [u, v] with two finite numbers, got " + show(uv));
      this.UV.push(uv[0], uv[1]); this.anyUV = true;
    } else this.UV.push(0, 0);
    if (color) {
      vec3(color, "vertex colour");
      this.C.push(clamp(color[0], 0, 1), clamp(color[1], 0, 1), clamp(color[2], 0, 1)); this.anyColor = true;
    } else this.C.push(1, 1, 1);
    return index;
  };
  Part.prototype.tri = function (a, b, c) {
    var n = this.hasN.length;
    if (!(a >= 0 && a < n && b >= 0 && b < n && c >= 0 && c < n && a % 1 === 0 && b % 1 === 0 && c % 1 === 0)) {
      fail("tri(" + a + ", " + b + ", " + c + ") on part \"" + this.slot + "\" uses a vertex index that does not exist (the part has " + n + " vertices, numbered 0 to " + (n - 1) + ")");
    }
    addTriangles(this, 1);
    this.I.push(a, b, c);
  };
  Part.prototype.quad = function (a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); };
  Part.prototype.mark = function () { return this.hasN.length; };
  Object.defineProperty(Part.prototype, "vertexCount", { get: function () { return this.hasN.length; } });
  Object.defineProperty(Part.prototype, "triangleCount", { get: function () { return this.I.length / 3; } });

  /** Smooth, angle-weighted normals for every vertex given without one. Vertices at the same spot share a normal unless their surfaces meet at more than 60 degrees. */
  Part.prototype.computeNormals = function () {
    var nv = this.hasN.length, P = this.P, I = this.I, N = this.N, hasN = this.hasN;
    var anyAuto = false;
    for (var q = 0; q < nv; q++) if (!hasN[q]) { anyAuto = true; break; }
    if (!anyAuto) return;
    var acc = new Float64Array(nv * 3);
    for (var t = 0; t < I.length; t += 3) {
      var ia = I[t], ib = I[t + 1], ic = I[t + 2];
      var ax = P[ia * 3], ay = P[ia * 3 + 1], az = P[ia * 3 + 2];
      var bx = P[ib * 3], by = P[ib * 3 + 1], bz = P[ib * 3 + 2];
      var cx = P[ic * 3], cy = P[ic * 3 + 1], cz = P[ic * 3 + 2];
      var e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      var e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      var e3x = cx - bx, e3y = cy - by, e3z = cz - bz;
      var fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
      var fl = Math.sqrt(fx * fx + fy * fy + fz * fz);
      if (fl < 1e-20) continue;
      fx /= fl; fy /= fl; fz /= fl;
      var l1 = Math.sqrt(e1x * e1x + e1y * e1y + e1z * e1z), l2 = Math.sqrt(e2x * e2x + e2y * e2y + e2z * e2z), l3 = Math.sqrt(e3x * e3x + e3y * e3y + e3z * e3z);
      if (l1 < 1e-20 || l2 < 1e-20 || l3 < 1e-20) continue;
      var angA = Math.acos(clamp((e1x * e2x + e1y * e2y + e1z * e2z) / (l1 * l2), -1, 1));
      var angB = Math.acos(clamp((-e1x * e3x - e1y * e3y - e1z * e3z) / (l1 * l3), -1, 1));
      var angC = Math.PI - angA - angB;
      acc[ia * 3] += fx * angA; acc[ia * 3 + 1] += fy * angA; acc[ia * 3 + 2] += fz * angA;
      acc[ib * 3] += fx * angB; acc[ib * 3 + 1] += fy * angB; acc[ib * 3 + 2] += fz * angB;
      acc[ic * 3] += fx * angC; acc[ic * 3 + 1] += fy * angC; acc[ic * 3 + 2] += fz * angC;
    }
    var groups = new Map();
    for (var v = 0; v < nv; v++) {
      if (hasN[v]) continue;
      var key = Math.round(P[v * 3] * 1e5) + "," + Math.round(P[v * 3 + 1] * 1e5) + "," + Math.round(P[v * 3 + 2] * 1e5);
      var g = groups.get(key);
      if (g) g.push(v); else groups.set(key, [v]);
    }
    groups.forEach(function (g) {
      for (var i = 0; i < g.length; i++) {
        var a = g[i];
        var sx = acc[a * 3], sy = acc[a * 3 + 1], sz = acc[a * 3 + 2];
        if (g.length > 1 && g.length <= 96) {
          var la = Math.sqrt(sx * sx + sy * sy + sz * sz);
          var ox = sx, oy = sy, oz = sz;
          for (var j = 0; j < g.length; j++) {
            if (j === i) continue;
            var b = g[j];
            var bx2 = acc[b * 3], by2 = acc[b * 3 + 1], bz2 = acc[b * 3 + 2];
            var lb = Math.sqrt(bx2 * bx2 + by2 * by2 + bz2 * bz2);
            if (la < 1e-20 || ox * bx2 + oy * by2 + oz * bz2 > 0.5 * la * lb) { sx += bx2; sy += by2; sz += bz2; }
          }
        }
        var l = Math.sqrt(sx * sx + sy * sy + sz * sz);
        if (l > 1e-20) { N[a * 3] = sx / l; N[a * 3 + 1] = sy / l; N[a * 3 + 2] = sz / l; }
        else { N[a * 3] = 0; N[a * 3 + 1] = 1; N[a * 3 + 2] = 0; }
      }
    });
  };

  /** Move, turn and scale vertices from..to (default: the whole part). Mirroring scales flip the triangles so they still face out. */
  Part.prototype.transform = function (t, from, to) {
    t = t || {};
    from = from === undefined ? 0 : from;
    to = to === undefined ? this.hasN.length : to;
    var q = toQuat(t.rotation);
    var s = t.scale === undefined ? [1, 1, 1] : isNum(t.scale) ? [t.scale, t.scale, t.scale] : vec3(t.scale, "scale");
    if (s[0] === 0 || s[1] === 0 || s[2] === 0) fail("scale must not be zero");
    var p = t.position === undefined ? [0, 0, 0] : vec3(t.position, "position");
    var P = this.P, N = this.N;
    for (var v = from; v < to; v++) {
      var r = quatRotate(q, [P[v * 3] * s[0], P[v * 3 + 1] * s[1], P[v * 3 + 2] * s[2]]);
      P[v * 3] = r[0] + p[0]; P[v * 3 + 1] = r[1] + p[1]; P[v * 3 + 2] = r[2] + p[2];
      if (this.hasN[v]) {
        var n = v3.normalize(quatRotate(q, [N[v * 3] / s[0], N[v * 3 + 1] / s[1], N[v * 3 + 2] / s[2]]));
        N[v * 3] = n[0]; N[v * 3 + 1] = n[1]; N[v * 3 + 2] = n[2];
      }
    }
    if (s[0] * s[1] * s[2] < 0) {
      var I = this.I;
      for (var k = 0; k < I.length; k += 3) {
        if (I[k] >= from && I[k] < to) { var tmp = I[k + 1]; I[k + 1] = I[k + 2]; I[k + 2] = tmp; }
      }
    }
    return this;
  };

  /** Push vertices from..to by fn(position, normal, index): a number moves along the normal, [x, y, z] moves by that offset. */
  Part.prototype.displace = function (fn, from, to) {
    if (typeof fn !== "function") fail("displace needs a function (position, normal) => number or [x, y, z]");
    from = from === undefined ? 0 : from;
    to = to === undefined ? this.hasN.length : to;
    this.computeNormals();
    var P = this.P, N = this.N;
    var moved = [];
    for (var v = from; v < to; v++) {
      var pos = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], nrm = [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]];
      var d = fn(pos, nrm, v);
      if (isNum(d)) moved.push(pos[0] + nrm[0] * d, pos[1] + nrm[1] * d, pos[2] + nrm[2] * d);
      else if (d && isNum(d[0]) && isNum(d[1]) && isNum(d[2])) moved.push(pos[0] + d[0], pos[1] + d[1], pos[2] + d[2]);
      else if (d === undefined || d === null) moved.push(pos[0], pos[1], pos[2]);
      else fail("displace function must return a number or [x, y, z], got " + show(d));
    }
    for (var i = 0; i < moved.length; i++) P[from * 3 + i] = moved[i];
    return this;
  };

  function Piece(part, from, to) { this.part = part; this.from = from; this.to = to; }
  Piece.prototype.transform = function (t) { this.part.transform(t, this.from, this.to); return this; };
  Piece.prototype.displace = function (fn) { this.part.displace(fn, this.from, this.to); return this; };

  function part(slot) {
    if (slot instanceof Part) return slot;
    if (typeof slot !== "string" || !SLOT_RE.test(slot)) {
      fail("slot names must be lowercase letters, digits and dashes, starting with a letter, at most 32 characters (like \"bark\" or \"brass-trim\"); got " + show(slot));
    }
    var p = partsBySlot[slot];
    if (p) return p;
    if (parts.length >= MAX_SLOTS) fail("a recipe can use at most " + MAX_SLOTS + " slots; \"" + slot + "\" would be slot " + (MAX_SLOTS + 1));
    p = new Part(slot, true);
    partsBySlot[slot] = p;
    parts.push(p);
    return p;
  }
  function target(slot) {
    if (slot instanceof Piece) return slot;
    return part(slot);
  }

  // ---------- builders ----------
  function pathInfo(path, what) {
    if (!path || path.length < 2) fail(what + " needs a path of at least two [x, y, z] points");
    var n = path.length, L = [0];
    for (var i = 0; i < n; i++) vec3(path[i], what + " path point " + i);
    for (var k = 1; k < n; k++) L.push(L[k - 1] + v3.distance(path[k], path[k - 1]));
    var total = L[n - 1];
    if (!(total > 1e-9)) fail(what + " path points are all in the same place");
    var closed = v3.distance(path[0], path[n - 1]) < 1e-9;
    var T = [];
    for (var j = 0; j < n; j++) {
      var a = j > 0 ? path[j - 1] : closed ? path[n - 2] : path[j];
      var b = j < n - 1 ? path[j + 1] : closed ? path[1] : path[j];
      var d = v3.sub(b, a);
      if (v3.length(d) < 1e-12) d = j > 0 ? v3.sub(path[j], path[j - 1]) : v3.sub(path[1], path[0]);
      T.push(v3.normalize(d));
    }
    return { n: n, L: L, total: total, T: T, closed: closed };
  }
  function perpendicular(t) {
    var a = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    return v3.normalize(v3.cross(a, t));
  }

  function lathe(slot, profile, opts) {
    var m = part(slot);
    opts = opts || {};
    if (!profile || profile.length < 2) fail("lathe needs a profile of at least two [radius, y] points");
    var seg = intOpt(opts.segments, 24, 3, 512, "lathe segments");
    var phase = numOpt(opts.phase, 0, "lathe phase");
    var n = profile.length, L = [0];
    for (var i = 0; i < n; i++) {
      var pr = profile[i];
      if (!pr || !isNum(pr[0]) || !isNum(pr[1])) fail("lathe profile point " + i + " must be [radius, y], got " + show(pr));
      if (i > 0) L.push(L[i - 1] + Math.hypot(pr[0] - profile[i - 1][0], pr[1] - profile[i - 1][1]));
    }
    var total = L[n - 1] || 1;
    var from = m.vertexCount;
    for (var r = 0; r < n; r++) {
      var y = profile[r][1], t = r / (n - 1);
      for (var j = 0; j <= seg; j++) {
        var a = phase + (j / seg) * TAU;
        var rad = profile[r][0];
        if (opts.radiusFn) rad = fnOrValue(opts.radiusFn, [a, y, rad, t], "lathe radiusFn result");
        m.vertex([rad * Math.cos(a), y, rad * Math.sin(a)], null, [j / seg, L[r] / total], colorAt(opts.color, [a, y, t]));
      }
    }
    var row = seg + 1;
    for (var k = 0; k < n - 1; k++) {
      for (var s = 0; s < seg; s++) {
        var va = from + k * row + s, vb = va + 1, vd = va + row, vc = vd + 1;
        m.tri(va, vc, vb); m.tri(va, vd, vc);
      }
    }
    return new Piece(m, from, m.vertexCount);
  }

  function sweep(slot, path, opts) {
    var m = part(slot);
    opts = opts || {};
    var info = pathInfo(path, "sweep");
    var sides = intOpt(opts.sides, 8, 3, 256, "sweep sides");
    var twist = numOpt(opts.twist, 0, "sweep twist");
    var radius = opts.radius === undefined ? 0.05 : opts.radius;
    var cap = opts.cap === undefined ? !info.closed : !!opts.cap;
    var n = info.n, T = info.T;
    var N = [opts.up ? v3.normalize(v3.sub(vec3(opts.up, "sweep up"), v3.scale(T[0], v3.dot(opts.up, T[0])))) : perpendicular(T[0])];
    for (var i = 1; i < n; i++) {
      var prev = N[i - 1];
      var proj = v3.sub(prev, v3.scale(T[i], v3.dot(prev, T[i])));
      N.push(v3.length(proj) < 1e-9 ? perpendicular(T[i]) : v3.normalize(proj));
    }
    var from = m.vertexCount, radii = [];
    for (var k = 0; k < n; k++) {
      var t = info.L[k] / info.total;
      var r = fnOrValue(radius, [t, k], "sweep radius");
      radii.push(r);
      var B = v3.cross(T[k], N[k]);
      for (var s = 0; s <= sides; s++) {
        var ang = (s / sides) * TAU + twist * t;
        var c = Math.cos(ang), sn = Math.sin(ang);
        var dir = [N[k][0] * c + B[0] * sn, N[k][1] * c + B[1] * sn, N[k][2] * c + B[2] * sn];
        m.vertex(v3.add(path[k], v3.scale(dir, r)), null, [s / sides, info.L[k]], colorAt(opts.color, [t, ang]));
      }
    }
    var row = sides + 1;
    for (var q = 0; q < n - 1; q++) {
      for (var e = 0; e < sides; e++) {
        var va = from + q * row + e, vb = va + 1, vd = va + row, vc = vd + 1;
        m.tri(va, vb, vc); m.tri(va, vc, vd);
      }
    }
    if (cap) {
      var ends = [[0, -1], [n - 1, 1]];
      for (var w = 0; w < 2; w++) {
        var at = ends[w][0], sign = ends[w][1];
        if (Math.abs(radii[at]) < 1e-6) continue;
        var nrm = v3.scale(T[at], sign), tt = at === 0 ? 0 : 1;
        var Bc = v3.cross(T[at], N[at]);
        var center = m.vertex(path[at], nrm, [0.5, 0.5], colorAt(opts.color, [tt, 0]));
        var ring = m.vertexCount;
        for (var z = 0; z <= sides; z++) {
          var ag = (z / sides) * TAU + twist * tt;
          var cc = Math.cos(ag), ss = Math.sin(ag);
          var dd = [N[at][0] * cc + Bc[0] * ss, N[at][1] * cc + Bc[1] * ss, N[at][2] * cc + Bc[2] * ss];
          m.vertex(v3.add(path[at], v3.scale(dd, radii[at])), nrm, [0.5 + 0.5 * cc, 0.5 + 0.5 * ss], colorAt(opts.color, [tt, ag]));
        }
        for (var u = 0; u < sides; u++) {
          if (sign > 0) m.tri(center, ring + u, ring + u + 1);
          else m.tri(center, ring + u + 1, ring + u);
        }
      }
    }
    return new Piece(m, from, m.vertexCount);
  }

  function ribbon(slot, path, opts) {
    var m = part(slot);
    opts = opts || {};
    var info = pathInfo(path, "ribbon");
    var width = opts.width === undefined ? 0.1 : opts.width;
    var hint = opts.normalHint === undefined ? [0, 1, 0] : opts.normalHint;
    var fold = opts.fold === undefined ? 0 : opts.fold;
    var doubleSided = opts.doubleSided === undefined ? true : !!opts.doubleSided;
    var n = info.n, T = info.T;
    var rows = [];
    var lastSide = null;
    for (var i = 0; i < n; i++) {
      var t = info.L[i] / info.total;
      var w = fnOrValue(width, [t, i], "ribbon width") / 2;
      var h = typeof hint === "function" ? hint(t, i) : hint;
      vec3(h, "ribbon normalHint");
      var side = v3.cross(T[i], h);
      if (v3.length(side) < 1e-9) side = lastSide || perpendicular(T[i]);
      side = v3.normalize(side);
      lastSide = side;
      var face = v3.normalize(v3.cross(side, T[i]));
      var f = fnOrValue(fold, [t, i], "ribbon fold");
      var cf = Math.cos(f), sf = Math.sin(f);
      var left = v3.add(path[i], v3.add(v3.scale(side, -w * cf), v3.scale(face, w * sf)));
      var right = v3.add(path[i], v3.add(v3.scale(side, w * cf), v3.scale(face, w * sf)));
      rows.push({ t: t, pts: [left, path[i], right] });
    }
    var from = m.vertexCount;
    var passes = doubleSided ? 2 : 1;
    for (var pass = 0; pass < passes; pass++) {
      var base = m.vertexCount;
      for (var r = 0; r < n; r++) {
        for (var c = 0; c < 3; c++) {
          var sAcross = c - 1;
          m.vertex(rows[r].pts[c], null, [c / 2, rows[r].t], colorAt(opts.color, [rows[r].t, sAcross]));
        }
      }
      for (var k = 0; k < n - 1; k++) {
        for (var e = 0; e < 2; e++) {
          var va = base + k * 3 + e, vb = va + 1, vd = va + 3, vc = vd + 1;
          if (pass === 0) { m.tri(va, vb, vc); m.tri(va, vc, vd); }
          else { m.tri(va, vc, vb); m.tri(va, vd, vc); }
        }
      }
    }
    return new Piece(m, from, m.vertexCount);
  }

  function triangulate(pts) {
    var n = pts.length, idx = [], out = [];
    for (var i = 0; i < n; i++) idx.push(i);
    function cr(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
    function inside(p, a, b, c) { return cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0; }
    var guard = 0;
    while (idx.length > 3 && guard++ < 100000) {
      var found = false, len = idx.length;
      for (var k = 0; k < len; k++) {
        var i0 = idx[(k + len - 1) % len], i1 = idx[k], i2 = idx[(k + 1) % len];
        if (cr(pts[i0], pts[i1], pts[i2]) <= 1e-14) continue;
        var blocked = false;
        for (var j = 0; j < len; j++) {
          var o = idx[j];
          if (o === i0 || o === i1 || o === i2) continue;
          if (inside(pts[o], pts[i0], pts[i1], pts[i2])) { blocked = true; break; }
        }
        if (blocked) continue;
        out.push([i0, i1, i2]); idx.splice(k, 1); found = true; break;
      }
      if (!found) {
        for (var f = 1; f < idx.length - 1; f++) out.push([idx[0], idx[f], idx[f + 1]]);
        return out;
      }
    }
    if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
    return out;
  }

  function extrudePolygon(slot, polygon, opts) {
    var m = part(slot);
    opts = opts || {};
    if (!polygon || polygon.length < 3) fail("extrudePolygon needs at least three [x, z] points");
    var pts = [];
    for (var i = 0; i < polygon.length; i++) {
      var p = polygon[i];
      if (!p || !isNum(p[0]) || !isNum(p[1])) fail("extrudePolygon point " + i + " must be [x, z], got " + show(p));
      pts.push([p[0], p[1]]);
    }
    if (pts.length > 3 && Math.abs(pts[0][0] - pts[pts.length - 1][0]) < 1e-12 && Math.abs(pts[0][1] - pts[pts.length - 1][1]) < 1e-12) pts.pop();
    if (pts.length > 2000) fail("extrudePolygon takes at most 2000 points");
    var area = 0;
    for (var a = 0; a < pts.length; a++) { var b = pts[(a + 1) % pts.length]; area += pts[a][0] * b[1] - b[0] * pts[a][1]; }
    if (Math.abs(area) < 1e-14) fail("extrudePolygon points enclose no area");
    if (area < 0) pts.reverse();
    var bottom = numOpt(opts.bottom, 0, "extrudePolygon bottom");
    var top = bottom + numOpt(opts.height, 1, "extrudePolygon height");
    var taper = numOpt(opts.taper, 1, "extrudePolygon taper");
    var cx = 0, cz = 0;
    for (var c0 = 0; c0 < pts.length; c0++) { cx += pts[c0][0]; cz += pts[c0][1]; }
    cx /= pts.length; cz /= pts.length;
    function topPt(q) { return [cx + (q[0] - cx) * taper, top, cz + (q[1] - cz) * taper]; }
    function col(pos) { return colorAt(opts.color, [pos[0], pos[1], pos[2]]); }
    var from = m.vertexCount;
    var tris = triangulate(pts);
    var capTop = opts.capTop === undefined ? true : !!opts.capTop;
    var capBottom = opts.capBottom === undefined ? true : !!opts.capBottom;
    if (capTop) {
      var tb = m.vertexCount;
      for (var t1 = 0; t1 < pts.length; t1++) { var tp = topPt(pts[t1]); m.vertex(tp, [0, 1, 0], [tp[0], tp[2]], col(tp)); }
      for (var t2 = 0; t2 < tris.length; t2++) m.tri(tb + tris[t2][0], tb + tris[t2][2], tb + tris[t2][1]);
    }
    if (capBottom) {
      var bb = m.vertexCount;
      for (var b1 = 0; b1 < pts.length; b1++) { var bp = [pts[b1][0], bottom, pts[b1][1]]; m.vertex(bp, [0, -1, 0], [bp[0], bp[2]], col(bp)); }
      for (var b2 = 0; b2 < tris.length; b2++) m.tri(bb + tris[b2][0], bb + tris[b2][1], bb + tris[b2][2]);
    }
    var run = 0;
    for (var e = 0; e < pts.length; e++) {
      var p0 = pts[e], p1 = pts[(e + 1) % pts.length];
      var A = [p0[0], bottom, p0[1]], B = [p1[0], bottom, p1[1]], C = topPt(p1), D = topPt(p0);
      var nrm = v3.normalize(v3.cross(v3.sub(D, A), v3.sub(B, A)));
      var len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      var va = m.vertex(A, nrm, [run, bottom], col(A));
      var vb = m.vertex(B, nrm, [run + len, bottom], col(B));
      var vc = m.vertex(C, nrm, [run + len, top], col(C));
      var vd = m.vertex(D, nrm, [run, top], col(D));
      m.tri(va, vc, vb); m.tri(va, vd, vc);
      run += len;
    }
    return new Piece(m, from, m.vertexCount);
  }

  function box(slot, size, opts) {
    var m = part(slot);
    opts = opts || {};
    var s = isNum(size) ? [size, size, size] : vec3(size, "box size");
    var hx = s[0] / 2, hy = s[1] / 2, hz = s[2] / 2;
    var from = m.vertexCount;
    var faces = [
      [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]
    ];
    for (var f = 0; f < 6; f++) {
      var nn = faces[f][0], u = faces[f][1], w = faces[f][2];
      var base = m.vertexCount;
      var corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (var c = 0; c < 4; c++) {
        var cu = corners[c][0], cw = corners[c][1];
        var pos = [
          (nn[0] + u[0] * cu + w[0] * cw) * hx,
          (nn[1] + u[1] * cu + w[1] * cw) * hy,
          (nn[2] + u[2] * cu + w[2] * cw) * hz
        ];
        m.vertex(pos, nn, [(cu + 1) / 2, (cw + 1) / 2], colorAt(opts.color, [pos[0], pos[1], pos[2]]));
      }
      m.quad(base, base + 1, base + 2, base + 3);
    }
    var piece = new Piece(m, from, m.vertexCount);
    if (opts.position || opts.rotation) piece.transform({ position: opts.position, rotation: opts.rotation });
    return piece;
  }

  function sphere(slot, radius, opts) {
    var m = part(slot);
    opts = opts || {};
    var R = radius === undefined ? 0.5 : isNum(radius) ? [radius, radius, radius] : vec3(radius, "sphere radius");
    var seg = intOpt(opts.segments, 24, 3, 512, "sphere segments");
    var rings = intOpt(opts.rings, Math.max(2, Math.round(seg / 2)), 2, 512, "sphere rings");
    var center = opts.center === undefined ? [0, 0, 0] : vec3(opts.center, "sphere center");
    var from = m.vertexCount;
    for (var i = 0; i <= rings; i++) {
      var phi = (i / rings) * Math.PI;
      for (var j = 0; j <= seg; j++) {
        var a = (j / seg) * TAU;
        var dir = [Math.sin(phi) * Math.cos(a), -Math.cos(phi), Math.sin(phi) * Math.sin(a)];
        var k = opts.radiusFn ? fnOrValue(opts.radiusFn, [dir], "sphere radiusFn result") : 1;
        var pos = [center[0] + dir[0] * R[0] * k, center[1] + dir[1] * R[1] * k, center[2] + dir[2] * R[2] * k];
        m.vertex(pos, null, [j / seg, i / rings], colorAt(opts.color, [dir, pos]));
      }
    }
    var row = seg + 1;
    for (var r = 0; r < rings; r++) {
      for (var s = 0; s < seg; s++) {
        var va = from + r * row + s, vb = va + 1, vd = va + row, vc = vd + 1;
        m.tri(va, vc, vb); m.tri(va, vd, vc);
      }
    }
    return new Piece(m, from, m.vertexCount);
  }

  function instance(slot, build, transforms) {
    var m = part(slot);
    if (typeof build !== "function") fail("instance needs a function that builds one copy, like m => lathe(m, ...)");
    if (!transforms || typeof transforms.length !== "number") fail("instance needs a list of transforms like [{ position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }]");
    var tmp = new Part(m.slot, false);
    build(tmp);
    tmp.computeNormals();
    var from = m.vertexCount;
    var nv = tmp.hasN.length;
    for (var i = 0; i < transforms.length; i++) {
      var t = transforms[i] || {};
      var tint = t.tint ? vec3(t.tint, "instance tint") : null;
      var base = m.vertexCount;
      for (var v = 0; v < nv; v++) {
        var col = null;
        if (tmp.anyColor || tint) {
          col = [tmp.C[v * 3], tmp.C[v * 3 + 1], tmp.C[v * 3 + 2]];
          if (tint) col = [col[0] * tint[0], col[1] * tint[1], col[2] * tint[2]];
        }
        m.vertex(
          [tmp.P[v * 3], tmp.P[v * 3 + 1], tmp.P[v * 3 + 2]],
          [tmp.N[v * 3], tmp.N[v * 3 + 1], tmp.N[v * 3 + 2]],
          tmp.anyUV ? [tmp.UV[v * 2], tmp.UV[v * 2 + 1]] : null,
          col
        );
      }
      for (var k = 0; k < tmp.I.length; k += 3) m.tri(base + tmp.I[k], base + tmp.I[k + 1], base + tmp.I[k + 2]);
      m.transform(t, base, m.vertexCount);
    }
    return new Piece(m, from, m.vertexCount);
  }

  /**
   * A smooth surface through a grid of points: rows[i][j] is row i, column j.
   * Front side: seen from the front, each row runs left to right and later
   * rows lie below earlier ones, like lines of text (the face normal is
   * (toward next row) x (along the row)). Same winding as lathe.
   */
  function skin(slot, rows, opts) {
    var m = part(slot);
    opts = opts || {};
    if (!rows || typeof rows.length !== "number" || rows.length < 2) fail("skin needs a list of at least two rows, each a list of [x, y, z] points");
    var closed = !!opts.closed, flip = !!opts.flip;
    var nr = rows.length, nc = -1;
    for (var i = 0; i < nr; i++) {
      var row = rows[i];
      if (!row || typeof row.length !== "number") fail("skin row " + i + " must be a list of [x, y, z] points, got " + show(row));
      if (nc < 0) nc = row.length;
      if (row.length !== nc) fail("skin rows must all have the same number of points: row 0 has " + nc + " and row " + i + " has " + row.length);
      for (var j = 0; j < nc; j++) vec3(row[j], "skin row " + i + " point " + j);
    }
    if (nc < (closed ? 3 : 2)) fail("skin rows need at least " + (closed ? "three points each when closed" : "two points each") + ", got " + nc);
    var cols = closed ? nc + 1 : nc;
    var uSpan = cols - 1, vSpan = nr - 1;
    function tri(a, b, c) { if (flip) m.tri(a, c, b); else m.tri(a, b, c); }
    function colorFor(r, c) {
      var u = c / uSpan, v = r / vSpan;
      return colorAt(opts.color, [r, c % nc, u, v]);
    }
    var from = m.vertexCount;
    for (var r = 0; r < nr; r++) {
      for (var c = 0; c < cols; c++) {
        m.vertex(rows[r][c % nc], null, [c / uSpan, r / vSpan], colorFor(r, c));
      }
    }
    for (var k = 0; k < nr - 1; k++) {
      for (var s = 0; s < cols - 1; s++) {
        var va = from + k * cols + s, vb = va + 1, vd = va + cols, vc = vd + 1;
        tri(va, vc, vb); tri(va, vd, vc);
      }
    }
    // Caps: a fan from the row's centroid, wound to match the surface, so on
    // an outward-facing tube they face away from the rest of the tube.
    var ends = [];
    if (opts.capStart) ends.push(0);
    if (opts.capEnd) ends.push(nr - 1);
    for (var e = 0; e < ends.length; e++) {
      var at = ends[e], ring = rows[at];
      var cen = [0, 0, 0];
      for (var p = 0; p < nc; p++) cen = v3.add(cen, ring[p]);
      cen = v3.scale(cen, 1 / nc);
      var avg = null;
      if (opts.color !== undefined && opts.color !== null) {
        avg = [0, 0, 0];
        for (var q = 0; q < nc; q++) { var cq = colorFor(at, q); if (cq) avg = v3.add(avg, vec3(cq, "skin color")); }
        avg = v3.scale(avg, 1 / nc);
      }
      var center = m.vertex(cen, null, [0.5, at / vSpan], avg);
      var rim = m.vertexCount;
      for (var z = 0; z < cols; z++) m.vertex(ring[z % nc], null, [z / uSpan, at / vSpan], colorFor(at, z));
      for (var w = 0; w < cols - 1; w++) {
        if (at === 0) tri(center, rim + w, rim + w + 1);
        else tri(center, rim + w + 1, rim + w);
      }
    }
    return new Piece(m, from, m.vertexCount);
  }

  function transformPart(what, t) {
    var x = target(what);
    if (x instanceof Piece) return x.transform(t);
    x.transform(t);
    return new Piece(x, 0, x.vertexCount);
  }
  function displace(what, fn) {
    var x = target(what);
    if (x instanceof Piece) return x.displace(fn);
    x.displace(fn);
    return new Piece(x, 0, x.vertexCount);
  }

  // ---------- packing (host only) ----------
  function pack() {
    var used = [], nv = 0, nt = 0, anyUV = false, anyColor = false;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.I.length === 0) continue;
      p.computeNormals();
      used.push(p);
      nv += p.hasN.length; nt += p.I.length / 3;
      anyUV = anyUV || p.anyUV; anyColor = anyColor || p.anyColor;
    }
    var F = new Float32Array(nv * (6 + (anyUV ? 2 : 0) + (anyColor ? 3 : 0)));
    var I = new Uint32Array(nt * 3);
    var groups = [], vOff = 0, iOff = 0;
    var nOff = nv * 3, uvOff = nv * 6, cOff = nv * (anyUV ? 8 : 6);
    for (var j = 0; j < used.length; j++) {
      var q = used[j], count = q.hasN.length;
      for (var a = 0; a < count * 3; a++) { F[vOff * 3 + a] = q.P[a]; F[nOff + vOff * 3 + a] = q.N[a]; }
      if (anyUV) for (var b = 0; b < count * 2; b++) F[uvOff + vOff * 2 + b] = q.UV[b];
      if (anyColor) for (var c = 0; c < count * 3; c++) F[cOff + vOff * 3 + c] = q.C[c];
      for (var d = 0; d < q.I.length; d++) I[iOff + d] = q.I[d] + vOff;
      groups.push({ slot: q.slot, start: iOff, count: q.I.length });
      vOff += count; iOff += q.I.length;
    }
    var meta = JSON.stringify({ vertices: nv, triangles: nt, uvs: anyUV, colors: anyColor, groups: groups });
    return [meta, F.buffer, I.buffer];
  }

  // ---------- determinism and logging ----------
  var seeded = rng(20261214);
  Math.random = function () { return seeded(); };
  var hostLog = G.log;
  var con = { log: hostLog, info: hostLog, warn: hostLog, error: hostLog, debug: hostLog };

  var api = {
    TAU: TAU, clamp: clamp, lerp: lerp, smoothstep: smoothstep, remap: remap,
    v3: v3, quatFromEuler: quatFromEuler, quatFromAxisAngle: quatFromAxisAngle, quatMul: quatMul, alignY: alignY,
    rng: rng, noise3: noise3, fbm3: fbm3,
    rgb: rgb, hsl: hsl, mixColor: mixColor,
    spline: spline,
    part: part, lathe: lathe, sweep: sweep, ribbon: ribbon, extrudePolygon: extrudePolygon,
    box: box, sphere: sphere, skin: skin, instance: instance, transformPart: transformPart, displace: displace,
    console: con,
    __holoPack: pack
  };
  Object.keys(api).forEach(function (k) {
    Object.defineProperty(G, k, { value: api[k], writable: k === "__holoPack", configurable: k === "__holoPack", enumerable: false });
  });
  Object.freeze(v3);
})();
`;
