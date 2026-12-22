/* SNet — 全臺步行路網（前端，無相依套件）。
 * 依 web/net/ 的圖磚，在瀏覽器內算「從起點沿道路步行 R 公尺」可到達的路段。
 * 介面見 web/README.md「路網模組」一節。資料 © OpenStreetMap contributors（ODbL）。 */
(function (root) {
  'use strict';
  var S = root.SNet || {};
  root.SNet = S;
  S.version = '1.0';

  var MAX_TILES = 60, TIMEOUT_MS = 15000, SNAP_MAX = 80, EXTRA_M = 100;
  var base = null, idx = null, idxPromise = null, idxResolve = null;
  var tileSet = null;                 // Set of iy*4096+ix
  var cache = new Map();              // key -> tile（Map 的插入順序即 LRU）
  var pending = new Map();            // key -> {promise, resolve, reject}
  var nodeStamp = null, edgeStamp = null, qid = 0;

  if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) {
    base = document.currentScript.src.replace(/lib\/[^\/]*$/, 'net/');
  }
  S.setBase = function (b) { base = b.charAt(b.length - 1) === '/' ? b : b + '/'; };
  S.setLimits = function (o) { if (o.maxTiles) MAX_TILES = o.maxTiles; if (o.timeoutMs) TIMEOUT_MS = o.timeoutMs; };

  /* ---------- 載入腳本（可被取代，Node 測試用） ---------- */
  S.loadScript = function (url) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script'), done = false;
      var t = setTimeout(function () { fin(new Error('timeout')); }, TIMEOUT_MS);
      function fin(err) {
        if (done) return; done = true; clearTimeout(t);
        s.onload = s.onerror = null;
        if (s.parentNode) s.parentNode.removeChild(s);
        err ? reject(err) : resolve();
      }
      s.onload = function () { fin(); };
      s.onerror = function () { fin(new Error('error')); };
      s.async = true; s.src = url;
      document.head.appendChild(s);
    });
  };

  /* ---------- 索引 ---------- */
  S._index = function (d) {
    idx = d; tileSet = new Set();
    for (var i = 0; i < d.tiles.length; i++) {
      var iy = d.tiles[i][0], xs = d.tiles[i][1];
      for (var j = 0; j < xs.length; j++) tileSet.add(iy * 4096 + xs[j]);
    }
    nodeStamp = new Int32Array(d.nodes + 2); edgeStamp = new Int32Array(d.edges + 2);
    if (idxResolve) idxResolve(d);
  };
  function ensureIndex() {
    if (idx) return Promise.resolve(idx);
    if (!idxPromise) {
      idxPromise = new Promise(function (res) { idxResolve = res; });
      var go = function (n) {
        S.loadScript(base + 'index.js').then(function () { if (!idx) { idxPromise = null; } }, function () {
          if (n > 0) go(n - 1); else { idxPromise = null; idxResolve(null); }
        });
      };
      go(1);
    }
    return idxPromise;
  }
  S.ready = function () { return ensureIndex(); };
  S.info = function () { return idx; };
  if (typeof document !== 'undefined' && base) { try { ensureIndex(); } catch (e) { } }

  S.coverage = function (lon, lat) {
    if (!idx) return null;
    var ix = Math.floor((lon - idx.origin[0]) / idx.size), iy = Math.floor((lat - idx.origin[1]) / idx.size);
    return tileSet.has(iy * 4096 + ix);
  };

  /* ---------- 圖磚 ---------- */
  function decode(ix, iy, d) {
    var e = d.e, n = d.n, i = 0, total = 0, k;
    // 先數折點數
    for (k = 0, i = 0; k < n; k++) { var c = e[i + 3]; total += c; i += 6 + 2 * (c - 1); }
    var eid = new Int32Array(n), ea = new Int32Array(n), eb = new Int32Array(n), off = new Int32Array(n + 1);
    var X = new Int32Array(total), Y = new Int32Array(total), bb = new Int32Array(4 * n);
    var p = 0; i = 0;
    for (k = 0; k < n; k++) {
      eid[k] = e[i]; ea[k] = e[i + 1]; eb[k] = e[i + 2]; var cnt = e[i + 3];
      off[k] = p;
      var x = d.o[0] + e[i + 4], y = d.o[1] + e[i + 5];
      var x0 = x, x1 = x, y0 = y, y1 = y;
      X[p] = x; Y[p] = y; p++; i += 6;
      for (var j = 1; j < cnt; j++) {
        x += e[i]; y += e[i + 1]; i += 2;
        X[p] = x; Y[p] = y; p++;
        if (x < x0) x0 = x; else if (x > x1) x1 = x;
        if (y < y0) y0 = y; else if (y > y1) y1 = y;
      }
      bb[4 * k] = x0; bb[4 * k + 1] = y0; bb[4 * k + 2] = x1; bb[4 * k + 3] = y1;
    }
    off[n] = p;
    return { ix: ix, iy: iy, n: n, eid: eid, ea: ea, eb: eb, off: off, X: X, Y: Y, bb: bb };
  }
  S._tile = function (ix, iy, d) {
    var key = iy * 4096 + ix;
    var t = decode(ix, iy, d);
    cache.delete(key); cache.set(key, t);
    var p = pending.get(key);
    if (p) p.got = t;
  };
  function loadTile(ix, iy) {
    var key = iy * 4096 + ix;
    var t = cache.get(key);
    if (t) { cache.delete(key); cache.set(key, t); return Promise.resolve(t); }
    var p = pending.get(key);
    if (p) return p.promise;
    p = { got: null };
    var url = base + 't_' + ix + '_' + iy + '.js';
    p.promise = S.loadScript(url).catch(function () { return S.loadScript(url); }).then(function () {
      pending.delete(key);
      var g = p.got || cache.get(key);
      if (!g) throw new Error('tile ' + key + ' empty');
      return g;
    }, function (e) { pending.delete(key); throw e; });
    pending.set(key, p);
    return p.promise;
  }
  function evict(keep) {
    if (cache.size <= MAX_TILES) return;
    var it = cache.keys(), r;
    while (cache.size > MAX_TILES && !(r = it.next()).done) { if (!keep.has(r.value)) cache.delete(r.value); }
  }

  /* ---------- 距離尺度 ---------- */
  function scales(lat) {
    var p = lat * Math.PI / 180;
    return {
      mx: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p),
      my: 111132.954 - 559.822 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p)
    };
  }

  /* ---------- 二元堆積（lazy deletion） ---------- */
  function Heap(cap) { this.k = new Float64Array(cap); this.v = new Int32Array(cap); this.n = 0; }
  Heap.prototype.push = function (key, val) {
    if (this.n === this.k.length) {
      var k2 = new Float64Array(this.n * 2), v2 = new Int32Array(this.n * 2); k2.set(this.k); v2.set(this.v); this.k = k2; this.v = v2;
    }
    var k = this.k, v = this.v, i = this.n++;
    while (i > 0) { var p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  };
  Heap.prototype.pop = function () { // 回傳 val，key 存 this.top
    var k = this.k, v = this.v, n = --this.n, rv = v[0]; this.top = k[0];
    if (n > 0) {
      var key = k[n], val = v[n], i = 0;
      for (;;) {
        var c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = key; v[i] = val;
    }
    return rv;
  };

  function emptyResult(reason, tiles, snap) {
    return {
      ok: false, reason: reason, snap: snap || null, segs: [], lengthM: 0, nodes: 0, edges: 0, tiles: tiles || [], ms: 0,
      reach: function () { return { within: false, dist: Infinity }; },
      distTo: function () { return { d: Infinity, snapM: Infinity, ok: false }; },
      pathTo: function () { return { ok: false, d: Infinity, snapM: Infinity, line: [], from: null, to: null }; }
    };
  }

  /* ---------- 主查詢 ---------- */
  S.query = function (lon, lat, R) {
    var t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (!(isFinite(lon) && isFinite(lat) && R > 0)) return Promise.resolve(emptyResult('bad_args'));
    return ensureIndex().then(function (ix0) {
      if (!ix0) return emptyResult('no_index');
      var sc = scales(lat), mx = sc.mx, my = sc.my;
      var m = R + EXTRA_M;
      var w = lon - m / mx, e = lon + m / mx, s = lat - m / my, n = lat + m / my;
      var ixa = Math.floor((w - idx.origin[0]) / idx.size), ixb = Math.floor((e - idx.origin[0]) / idx.size);
      var iya = Math.floor((s - idx.origin[1]) / idx.size), iyb = Math.floor((n - idx.origin[1]) / idx.size);
      var need = [], keys = new Set();
      for (var iy = iya; iy <= iyb; iy++) for (var ix = ixa; ix <= ixb; ix++) {
        if (tileSet.has(iy * 4096 + ix)) { need.push([ix, iy]); keys.add(iy * 4096 + ix); }
      }
      if (!need.length) return emptyResult('no_tiles');
      return Promise.all(need.map(function (t) {
        return loadTile(t[0], t[1]).then(function (x) { return x; }, function () { return null; });
      })).then(function (tl) {
        evict(keys);
        var tiles = tl.filter(Boolean);
        var names = tiles.map(function (t) { return 't_' + t.ix + '_' + t.iy; });
        if (!tiles.length) return emptyResult('load_failed', []);
        var res = compute(tiles, lon, lat, R, mx, my, m);
        res.tiles = names; res.failedTiles = need.length - tiles.length;
        res.ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
        return res;
      });
    });
  };

  function compute(tiles, lon, lat, R, mx, my, m) {
    qid++;
    var Xq = Math.round(lon * 1e6), Yq = Math.round(lat * 1e6);
    var kx = 1e-6 * mx, ky = 1e-6 * my;
    var bx0 = Xq - m / kx, bx1 = Xq + m / kx, by0 = Yq - m / ky, by1 = Yq + m / ky;
    var ti, k;
    // 1. 候選邊
    var ct = [], ck = [], total = 0;
    for (ti = 0; ti < tiles.length; ti++) {
      var T = tiles[ti], bb = T.bb;
      for (k = 0; k < T.n; k++) {
        if (bb[4 * k + 2] < bx0 || bb[4 * k] > bx1 || bb[4 * k + 3] < by0 || bb[4 * k + 1] > by1) continue;
        var id = T.eid[k];
        if (edgeStamp[id] === qid) continue;
        edgeStamp[id] = qid;
        ct.push(ti); ck.push(k); total += T.off[k + 1] - T.off[k];
      }
    }
    var M = ct.length;
    var PX = new Float64Array(total), PY = new Float64Array(total), LX = new Float64Array(total), LY = new Float64Array(total), CUM = new Float64Array(total);
    var pS = new Int32Array(M + 1), eA = new Int32Array(M), eB = new Int32Array(M), eL = new Float64Array(M), eI = new Int32Array(M);
    var nl = 0, p = 0;
    for (var c = 0; c < M; c++) {
      var Tt = tiles[ct[c]], kk = ck[c];
      pS[c] = p;
      var a = Tt.ea[kk], b = Tt.eb[kk];
      if (nodeStamp[a] !== qid) { nodeStamp[a] = qid; nodeLocalSet(a, nl++); }
      if (nodeStamp[b] !== qid) { nodeStamp[b] = qid; nodeLocalSet(b, nl++); }
      eA[c] = nodeLocalGet(a); eB[c] = nodeLocalGet(b); eI[c] = Tt.eid[kk];
      var o0 = Tt.off[kk], o1 = Tt.off[kk + 1], cum = 0;
      for (var j = o0; j < o1; j++, p++) {
        PX[p] = Tt.X[j]; PY[p] = Tt.Y[j];
        LX[p] = (Tt.X[j] - Xq) * kx; LY[p] = (Tt.Y[j] - Yq) * ky;
        if (j > o0) cum += Math.hypot(LX[p] - LX[p - 1], LY[p] - LY[p - 1]);
        CUM[p] = cum;
      }
      eL[c] = cum;
    }
    pS[M] = p;
    // 2. 起點接到最近邊的投影點
    var best = Infinity, bE = -1, bS = -1, bT = 0, bPos = 0;
    for (c = 0; c < M; c++) {
      for (var q = pS[c]; q < pS[c + 1] - 1; q++) {
        var ax = LX[q], ay = LY[q], dx = LX[q + 1] - ax, dy = LY[q + 1] - ay, l2 = dx * dx + dy * dy;
        var t = l2 > 0 ? -(ax * dx + ay * dy) / l2 : 0; if (t < 0) t = 0; else if (t > 1) t = 1;
        var qx = ax + t * dx, qy = ay + t * dy, d2 = qx * qx + qy * qy;
        if (d2 < best) { best = d2; bE = c; bS = q; bT = t; bPos = CUM[q] + t * (CUM[q + 1] - CUM[q]); }
      }
    }
    if (bE < 0 || Math.sqrt(best) > SNAP_MAX) {
      var r0 = emptyResult('far', null, bE < 0 ? null : snapObj());
      r0.snap = bE < 0 ? { distM: Infinity } : snapObj(); return r0;
    }
    function snapObj() {
      var X = PX[bS] + bT * (PX[bS + 1] - PX[bS]), Y = PY[bS] + bT * (PY[bS + 1] - PY[bS]);
      return { lon: X / 1e6, lat: Y / 1e6, distM: Math.sqrt(best), eid: eI[bE], posM: bPos };
    }
    var snap = snapObj();
    // 3. 鄰接（CSR）
    var deg = new Int32Array(nl + 1);
    for (c = 0; c < M; c++) { deg[eA[c] + 1]++; if (eB[c] !== eA[c]) deg[eB[c] + 1]++; }
    for (var i = 0; i < nl; i++) deg[i + 1] += deg[i];
    var fill = deg.slice(0, nl), adj = new Int32Array(deg[nl]);
    for (c = 0; c < M; c++) { adj[fill[eA[c]]++] = c; if (eB[c] !== eA[c]) adj[fill[eB[c]]++] = c; }
    // 4. 有界 Dijkstra
    var dist = new Float64Array(nl).fill(Infinity), heap = new Heap(Math.max(64, M)), nReached = 0;
    var sA = eA[bE], sB = eB[bE], sL = eL[bE];
    var prevE = new Int32Array(nl).fill(-1), prevN = new Int32Array(nl).fill(-1), sSide = new Uint8Array(nl);
    if (bPos < dist[sA]) { dist[sA] = bPos; sSide[sA] = 0; heap.push(bPos, sA); }
    if (sL - bPos < dist[sB]) { dist[sB] = sL - bPos; sSide[sB] = 1; heap.push(sL - bPos, sB); }
    while (heap.n > 0) {
      var u = heap.pop(), du = heap.top;
      if (du > dist[u]) continue;
      if (du > R) break;
      nReached++;
      for (var z = deg[u]; z < deg[u + 1]; z++) {
        var ed = adj[z], v = eA[ed] === u ? eB[ed] : eA[ed], nd = du + eL[ed];
        if (nd < dist[v] && nd <= R) { dist[v] = nd; prevE[v] = ed; prevN[v] = u; heap.push(nd, v); }
      }
    }
    // 5. 各邊可達區間 → 折線
    var segs = [], lengthM = 0, edgesUsed = 0;
    for (c = 0; c < M; c++) {
      var L = eL[c], da = dist[eA[c]], db = dist[eB[c]], iv = [];
      if (da <= R) iv.push(0, Math.min(L, R - da));
      if (db <= R) iv.push(Math.max(0, L - (R - db)), L);
      if (c === bE) iv.push(Math.max(0, bPos - R), Math.min(L, bPos + R));
      if (!iv.length) continue;
      edgesUsed++;
      // 合併
      var pairs = [];
      for (i = 0; i < iv.length; i += 2) pairs.push([iv[i], iv[i + 1]]);
      pairs.sort(function (x, y) { return x[0] - y[0]; });
      var cur = pairs[0];
      for (i = 1; i <= pairs.length; i++) {
        if (i < pairs.length && pairs[i][0] <= cur[1] + 1e-9) { if (pairs[i][1] > cur[1]) cur[1] = pairs[i][1]; continue; }
        if (cur[1] - cur[0] > 1e-6) { segs.push(cut(c, cur[0], cur[1])); lengthM += cur[1] - cur[0]; }
        if (i < pairs.length) cur = pairs[i];
      }
    }
    function cut(c, u, v) {
      var s0 = pS[c], s1 = pS[c + 1], out = [], j = s0;
      while (j < s1 - 2 && CUM[j + 1] - CUM[s0] <= u) j++;
      var base0 = CUM[s0];
      function at(j, pos) {
        var seg = CUM[j + 1] - CUM[j], t = seg > 0 ? (pos - (CUM[j] - base0)) / seg : 0; if (t < 0) t = 0; else if (t > 1) t = 1;
        return [(PX[j] + t * (PX[j + 1] - PX[j])) / 1e6, (PY[j] + t * (PY[j + 1] - PY[j])) / 1e6];
      }
      out.push(at(j, u));
      for (var q = j + 1; q < s1 - 1 && CUM[q] - base0 < v; q++) {
        if (CUM[q] - base0 > u) out.push([PX[q] / 1e6, PY[q] / 1e6]);
      }
      var jj = j; while (jj < s1 - 2 && CUM[jj + 1] - base0 < v) jj++;
      out.push(at(jj, v));
      return out;
    }
    // 6. reach 索引（延遲建立）
    var grid = null, CS = 50;
    function buildGrid() {
      grid = new Map();
      for (var si = 0; si < segs.length; si++) {
        var pl = segs[si];
        for (var j = 0; j < pl.length - 1; j++) {
          var ax = (pl[j][0] * 1e6 - Xq) * kx, ay = (pl[j][1] * 1e6 - Yq) * ky, bx = (pl[j + 1][0] * 1e6 - Xq) * kx, by = (pl[j + 1][1] * 1e6 - Yq) * ky;
          var cx0 = Math.floor(Math.min(ax, bx) / CS), cx1 = Math.floor(Math.max(ax, bx) / CS);
          var cy0 = Math.floor(Math.min(ay, by) / CS), cy1 = Math.floor(Math.max(ay, by) / CS);
          var rec = [ax, ay, bx, by];
          for (var cy = cy0; cy <= cy1; cy++) for (var cx = cx0; cx <= cx1; cx++) {
            var key = (cx + 32768) * 65536 + (cy + 32768), lst = grid.get(key);
            if (lst) lst.push(rec); else grid.set(key, [rec]);
          }
        }
      }
    }
    function reach(lo, la, tol) {
      if (tol == null) tol = 25;
      if (!grid) buildGrid();
      var px = (lo * 1e6 - Xq) * kx, py = (la * 1e6 - Yq) * ky, rs = Math.max(tol, CS);
      var best2 = Infinity;
      var cx0 = Math.floor((px - rs) / CS), cx1 = Math.floor((px + rs) / CS), cy0 = Math.floor((py - rs) / CS), cy1 = Math.floor((py + rs) / CS);
      for (var cy = cy0; cy <= cy1; cy++) for (var cx = cx0; cx <= cx1; cx++) {
        var lst = grid.get((cx + 32768) * 65536 + (cy + 32768)); if (!lst) continue;
        for (var i = 0; i < lst.length; i++) {
          var r = lst[i], dx = r[2] - r[0], dy = r[3] - r[1], l2 = dx * dx + dy * dy;
          var t = l2 > 0 ? ((px - r[0]) * dx + (py - r[1]) * dy) / l2 : 0; if (t < 0) t = 0; else if (t > 1) t = 1;
          var ex = r[0] + t * dx - px, ey = r[1] + t * dy - py, d2 = ex * ex + ey * ey;
          if (d2 < best2) best2 = d2;
        }
      }
      var d = Math.sqrt(best2);
      return { within: d <= tol, dist: d };
    }
    // 7. distTo：把任意點接到最近路段（不限可達）的投影點，回傳沿路網距起點的最短距離（延遲建立 50 m 格網）
    var eg = null, segEdge = null;
    function buildEg() {
      eg = new Map(); segEdge = new Int32Array(total);
      for (var c2 = 0; c2 < M; c2++) {
        for (var q = pS[c2]; q < pS[c2 + 1] - 1; q++) {
          segEdge[q] = c2;
          var cx0 = Math.floor(Math.min(LX[q], LX[q + 1]) / CS), cx1 = Math.floor(Math.max(LX[q], LX[q + 1]) / CS);
          var cy0 = Math.floor(Math.min(LY[q], LY[q + 1]) / CS), cy1 = Math.floor(Math.max(LY[q], LY[q + 1]) / CS);
          for (var cy = cy0; cy <= cy1; cy++) for (var cx = cx0; cx <= cx1; cx++) {
            var key = (cx + 32768) * 65536 + (cy + 32768), l = eg.get(key);
            if (l) l.push(q); else eg.set(key, [q]);
          }
        }
      }
    }
    function snapTarget(lo, la, maxSnap) {
      if (maxSnap == null) maxSnap = 100;
      if (!eg) buildEg();
      var px = (lo * 1e6 - Xq) * kx, py = (la * 1e6 - Yq) * ky;
      var cx0 = Math.floor((px - maxSnap) / CS), cx1 = Math.floor((px + maxSnap) / CS), cy0 = Math.floor((py - maxSnap) / CS), cy1 = Math.floor((py + maxSnap) / CS);
      var b2 = Infinity, bq = -1, bt = 0;
      for (var cy = cy0; cy <= cy1; cy++) for (var cx = cx0; cx <= cx1; cx++) {
        var l = eg.get((cx + 32768) * 65536 + (cy + 32768)); if (!l) continue;
        for (var i = 0; i < l.length; i++) {
          var q = l[i], ax = LX[q], ay = LY[q], dx = LX[q + 1] - ax, dy = LY[q + 1] - ay, l2 = dx * dx + dy * dy;
          var t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; if (t < 0) t = 0; else if (t > 1) t = 1;
          var ex = ax + t * dx - px, ey = ay + t * dy - py, d2 = ex * ex + ey * ey;
          if (d2 < b2) { b2 = d2; bq = q; bt = t; }
        }
      }
      if (bq < 0 || b2 > maxSnap * maxSnap) return null;
      var c3 = segEdge[bq], a = CUM[bq] - CUM[pS[c3]] + bt * (CUM[bq + 1] - CUM[bq]), L3 = eL[c3];
      var viaU = dist[eA[c3]] + a, viaV = dist[eB[c3]] + (L3 - a), d = Math.min(viaU, viaV), same = false;
      if (c3 === bE && Math.abs(a - bPos) < d) { d = Math.abs(a - bPos); same = true; }
      return { c: c3, a: a, snapM: Math.sqrt(b2), viaU: viaU, viaV: viaV, d: d <= R ? d : Infinity, same: same,
        lon: (PX[bq] + bt * (PX[bq + 1] - PX[bq])) / 1e6, lat: (PY[bq] + bt * (PY[bq + 1] - PY[bq])) / 1e6 };
    }
    function distTo(lo, la, maxSnap) {
      var r = snapTarget(lo, la, maxSnap);
      return r ? { d: r.d, snapM: r.snapM, ok: true } : { d: Infinity, snapM: Infinity, ok: false };
    }
    function pathPts(c, u, v) {      // 邊 c 上由位置 u 走到 v 的點列
      var pts = cut(c, Math.min(u, v), Math.max(u, v));
      return u <= v ? pts : pts.reverse();
    }
    function push(line, pts) {
      for (var i = 0; i < pts.length; i++) {
        var l = line[line.length - 1];
        if (!l || Math.abs(l[0] - pts[i][0]) > 1e-9 || Math.abs(l[1] - pts[i][1]) > 1e-9) line.push(pts[i]);
      }
    }
    function pathTo(lo, la, maxSnap) {
      var bad = { ok: false, d: Infinity, snapM: Infinity, line: [], from: null, to: null };
      var r = snapTarget(lo, la, maxSnap);
      if (!r) return bad;
      bad.snapM = r.snapM;
      if (r.d === Infinity) return bad;
      var line = [[snap.lon, snap.lat]], c = r.c, L3 = eL[c];
      if (r.same) {
        push(line, pathPts(c, bPos, r.a));
      } else {
        var viaU = r.viaU <= r.viaV, node = viaU ? eA[c] : eB[c];
        var chain = [], x = node;
        while (prevE[x] >= 0) { chain.push([prevE[x], prevN[x], x]); x = prevN[x]; }
        // x 為由起點所在邊直接進入的節點
        var sx = sSide[x];
        push(line, pathPts(bE, bPos, sx === 0 ? 0 : sL));
        for (var i = chain.length - 1; i >= 0; i--) {
          var ed = chain[i][0], fr = chain[i][1];
          var fwd = eA[ed] === fr;
          push(line, pathPts(ed, fwd ? 0 : eL[ed], fwd ? eL[ed] : 0));
        }
        push(line, pathPts(c, viaU ? 0 : L3, r.a));
      }
      line.push([r.lon, r.lat]);
      return { ok: true, d: r.d, snapM: r.snapM, line: line,
        from: [[lon, lat], [snap.lon, snap.lat]], to: [[r.lon, r.lat], [lo, la]] };
    }
    return { ok: true, reason: null, snap: snap, segs: segs, lengthM: lengthM, nodes: nReached, edges: edgesUsed, reach: reach, distTo: distTo, pathTo: pathTo, tiles: [], ms: 0 };
  }

  // 節點全域編號 → 本次查詢的本地編號（以 Int32Array 暫存，與 nodeStamp 配對）
  var nodeLocal = null;
  function nodeLocalSet(g, l) { if (!nodeLocal || nodeLocal.length < nodeStamp.length) nodeLocal = new Int32Array(nodeStamp.length); nodeLocal[g] = l; }
  function nodeLocalGet(g) { return nodeLocal[g]; }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
