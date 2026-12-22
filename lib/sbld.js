/* SBld — 建物輪廓（前端，無相依套件）。依 web/bld/ 圖磚取出某點周圍的建物輪廓與高度，供畫立體建物。
 * 資料 © OpenStreetMap contributors（ODbL）。介面見 web/README.md「建物模組」。 */
(function (root) {
  'use strict';
  var S = root.SBld || {}; root.SBld = S; S.version = '1.0';
  var MAX_TILES = 60, TIMEOUT_MS = 15000;
  var base = null, idx = null, idxPromise = null, idxResolve = null, tileSet = null;
  var cache = new Map(), pending = new Map();
  if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src)
    base = document.currentScript.src.replace(/lib\/[^\/]*$/, 'bld/');
  S.setBase = function (b) { base = b.charAt(b.length - 1) === '/' ? b : b + '/'; };
  S.setLimits = function (o) { if (o.maxTiles) MAX_TILES = o.maxTiles; if (o.timeoutMs) TIMEOUT_MS = o.timeoutMs; };

  S.loadScript = function (url) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script'), done = false;
      var t = setTimeout(function () { fin(new Error('timeout')); }, TIMEOUT_MS);
      function fin(err) { if (done) return; done = true; clearTimeout(t); s.onload = s.onerror = null; if (s.parentNode) s.parentNode.removeChild(s); err ? reject(err) : resolve(); }
      s.onload = function () { fin(); }; s.onerror = function () { fin(new Error('error')); };
      s.async = true; s.src = url; document.head.appendChild(s);
    });
  };

  S._index = function (d) {
    idx = d; tileSet = new Set();
    for (var i = 0; i < d.tiles.length; i++) for (var j = 0; j < d.tiles[i][1].length; j++) tileSet.add(d.tiles[i][0] * 4096 + d.tiles[i][1][j]);
    if (idxResolve) idxResolve(d);
  };
  function ensureIndex() {
    if (idx) return Promise.resolve(idx);
    if (!idxPromise) {
      idxPromise = new Promise(function (res) { idxResolve = res; });
      var go = function (n) {
        S.loadScript(base + 'index.js').catch(function () { if (n > 0) go(n - 1); else { idxPromise = null; idxResolve(null); } });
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
    return tileSet.has(Math.floor((lat - idx.origin[1]) / idx.size) * 4096 + Math.floor((lon - idx.origin[0]) / idx.size));
  };

  S._tile = function (ix, iy, d) {
    var key = iy * 4096 + ix, b = d.b, n = d.n, i = 0, k, total = 0;
    for (k = 0; k < n; k++) { var c = b[i + 2]; total += c; i += 3 + 2 * c; }
    var id = new Int32Array(n), hv = new Int32Array(n), off = new Int32Array(n + 1), X = new Int32Array(total), Y = new Int32Array(total), p = 0;
    i = 0;
    for (k = 0; k < n; k++) {
      id[k] = b[i]; hv[k] = b[i + 1]; var cnt = b[i + 2]; off[k] = p;
      var x = d.o[0] + b[i + 3], y = d.o[1] + b[i + 4]; X[p] = x; Y[p] = y; p++; i += 5;
      for (var j = 1; j < cnt; j++) { x += b[i]; y += b[i + 1]; i += 2; X[p] = x; Y[p] = y; p++; }
    }
    off[n] = p;
    cache.delete(key); cache.set(key, { ix: ix, iy: iy, n: n, id: id, hv: hv, off: off, X: X, Y: Y });
    var pd = pending.get(key); if (pd) pd.got = cache.get(key);
  };
  function loadTile(ix, iy) {
    var key = iy * 4096 + ix, t = cache.get(key);
    if (t) { cache.delete(key); cache.set(key, t); return Promise.resolve(t); }
    var p = pending.get(key); if (p) return p.promise;
    p = { got: null }; var url = base + 'b_' + ix + '_' + iy + '.js';
    p.promise = S.loadScript(url).catch(function () { return S.loadScript(url); }).then(function () {
      pending.delete(key); var g = p.got || cache.get(key); if (!g) throw new Error('empty'); return g;
    }, function (e) { pending.delete(key); throw e; });
    pending.set(key, p); return p.promise;
  }
  function evict(keep) {
    if (cache.size <= MAX_TILES) return;
    var it = cache.keys(), r; while (cache.size > MAX_TILES && !(r = it.next()).done) if (!keep.has(r.value)) cache.delete(r.value);
  }

  /* 取 (lon,lat) 周圍 radiusM 公尺內的建物：外框到該點的距離 ≤ radiusM 者。
   * 回傳陣列 [{ring:[[lon,lat],…], h, est, id}]，陣列另帶 covered（該範圍是否有圖磚）、tiles、failedTiles。 */
  S.load = function (lon, lat, radiusM) {
    var empty = function (cov) { var a = []; a.covered = cov; a.tiles = 0; a.failedTiles = 0; return a; };
    if (!(isFinite(lon) && isFinite(lat) && radiusM > 0)) return Promise.resolve(empty(false));
    return ensureIndex().then(function (d) {
      if (!d) return empty(false);
      var p = lat * Math.PI / 180, mx = 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p), my = 111132.954 - 559.822 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p);
      var ixa = Math.floor((lon - radiusM / mx - d.origin[0]) / d.size), ixb = Math.floor((lon + radiusM / mx - d.origin[0]) / d.size);
      var iya = Math.floor((lat - radiusM / my - d.origin[1]) / d.size), iyb = Math.floor((lat + radiusM / my - d.origin[1]) / d.size);
      var need = [], keys = new Set();
      for (var iy = iya; iy <= iyb; iy++) for (var ix = ixa; ix <= ixb; ix++) if (tileSet.has(iy * 4096 + ix)) { need.push([ix, iy]); keys.add(iy * 4096 + ix); }
      if (!need.length) return empty(false);
      return Promise.all(need.map(function (t) { return loadTile(t[0], t[1]).then(function (x) { return x; }, function () { return null; }); })).then(function (tl) {
        evict(keys);
        var out = [], seen = new Set(), Xq = lon * 1e6, Yq = lat * 1e6, kx = 1e-6 * mx, ky = 1e-6 * my, ok = 0;
        for (var ti = 0; ti < tl.length; ti++) {
          var T = tl[ti]; if (!T) continue; ok++;
          for (var k = 0; k < T.n; k++) {
            var id = T.id[k]; if (seen.has(id)) continue;
            var s = T.off[k], e = T.off[k + 1], x0 = 1e18, x1 = -1e18, y0 = 1e18, y1 = -1e18;
            for (var j = s; j < e; j++) { if (T.X[j] < x0) x0 = T.X[j]; if (T.X[j] > x1) x1 = T.X[j]; if (T.Y[j] < y0) y0 = T.Y[j]; if (T.Y[j] > y1) y1 = T.Y[j]; }
            var dx = Xq < x0 ? x0 - Xq : (Xq > x1 ? Xq - x1 : 0), dy = Yq < y0 ? y0 - Yq : (Yq > y1 ? Yq - y1 : 0);
            if (Math.hypot(dx * kx, dy * ky) > radiusM) continue;
            seen.add(id);
            var ring = []; for (j = s; j < e; j++) ring.push([T.X[j] / 1e6, T.Y[j] / 1e6]);
            out.push({ ring: ring, h: (T.hv[k] >> 1) / 10, est: (T.hv[k] & 1) === 1, id: id });
          }
        }
        out.covered = ok > 0; out.tiles = ok; out.failedTiles = need.length - ok;
        return out;
      });
    });
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
