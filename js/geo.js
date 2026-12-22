/* 距離與查詢計算（無 DOM 相依，selfcheck.html 與 app.js 共用）。
   距離：以查詢點緯度的等距圓柱近似（局部平面），每度公尺數取 GRS80 橢球的級數式，
   400 公尺內與測地線距離的誤差小於 0.01%。 */
(function (root) {
  'use strict';
  var RAD = Math.PI / 180;
  function scales(latDeg) {
    var p = latDeg * RAD;
    return {
      mlat: 111132.954 - 559.822 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
      mlon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p)
    };
  }
  function Pack(code, d, publicCats) {
    this.code = code; this.n = d.n; this.cats = d.cats;
    this.lon = Int32Array.from(d.lon); this.lat = Int32Array.from(d.lat); this.cap = Int32Array.from(d.cap);
    this.cat = Int8Array.from(d.cat); this.name = d.name; this.addr = d.addr; this.fl = d.fl;
    this.pop = { lon: Int32Array.from(d.pop.lon), lat: Int32Array.from(d.pop.lat), p: Int32Array.from(d.pop.p) };
    var pub = {}; this.cats.forEach(function (c, i) { if (publicCats.indexOf(c) >= 0) pub[i] = 1; });
    this.isPub = new Uint8Array(this.n);
    for (var i = 0; i < this.n; i++) this.isPub[i] = pub[this.cat[i]] ? 1 : 0;
  }
  // 規模：小型未滿 150 人、中型 150 至 1,000 人、大型超過 1,000 人
  function sizeClass(cap) { return cap < 150 ? 0 : (cap <= 1000 ? 1 : 2); }

  // packs：陣列；scope 'all' 或 'pub'。回傳統計與依距離排序的前 maxList 筆（{k:pack, i, d}）。
  function query(packs, lon, lat, r, scope, maxList, filter) {
    var s = scales(lat), L1 = Math.round(lon * 1e5), A1 = Math.round(lat * 1e5), r2 = r * r;
    var dLon = Math.ceil(r / s.mlon * 1e5) + 1, dLat = Math.ceil(r / s.mlat * 1e5) + 1, kx = s.mlon / 1e5, ky = s.mlat / 1e5;
    var n = 0, cap = 0, pop = 0, nearest = Infinity, hits = [], pubOnly = scope === 'pub', skipped = 0, fv, sd;
    for (var pi = 0; pi < packs.length; pi++) {
      var k = packs[pi], LO = k.lon, LA = k.lat, N = k.n, i, dx, dy, d2;
      for (i = 0; i < N; i++) {
        dx = LO[i] - L1; if (dx > dLon || dx < -dLon) continue;
        dy = LA[i] - A1; if (dy > dLat || dy < -dLat) continue;
        dx *= kx; dy *= ky; d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        if (pubOnly && !k.isPub[i]) continue;
        sd = d2;
        if (filter) { fv = filter(LO[i] / 1e5, LA[i] / 1e5); if (fv < 0) { if (fv === -2) skipped++; continue; } d2 = fv * fv; }
        n++; cap += k.cap[i]; if (d2 < nearest) nearest = d2;
        hits.push({ k: k, i: i, d: d2, s: sd });
      }
      var PL = k.pop.lon, PA = k.pop.lat, PP = k.pop.p, M = PL.length;
      for (i = 0; i < M; i++) {
        dx = PL[i] - L1; if (dx > dLon || dx < -dLon) continue;
        dy = PA[i] - A1; if (dy > dLat || dy < -dLat) continue;
        dx *= kx; dy *= ky;
        if (dx * dx + dy * dy <= r2 && (!filter || filter(PL[i] / 1e5, PA[i] / 1e5) >= 0)) pop += PP[i];
      }
    }
    hits.sort(function (a, b) { return a.d - b.d; });
    hits.forEach(function (h) { h.d = Math.sqrt(h.d); h.s = Math.sqrt(h.s); });
    var list = hits.slice(0, maxList == null ? 20 : maxList);
    return { all: hits, n: n, cap: cap, pop: pop, skipped: skipped, nearest: n ? Math.sqrt(nearest) : null, list: list };
  }
  function pointInRing(ring, x, y) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function pointInGeom(g, x, y) {
    var polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    for (var k = 0; k < polys.length; k++) {
      var p = polys[k]; if (!pointInRing(p[0], x, y)) continue;
      var hole = false; for (var h = 1; h < p.length; h++) if (pointInRing(p[h], x, y)) { hole = true; break; }
      if (!hole) return true;
    }
    return false;
  }
  // 點到縣市界的最短距離（公尺，局部平面近似）
  function distToGeomM(g, lon, lat) {
    var sc = scales(lat), polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates, best = Infinity;
    for (var k = 0; k < polys.length; k++) for (var h = 0; h < polys[k].length; h++) {
      var ring = polys[k][h];
      for (var i = 1; i < ring.length; i++) {
        var ax = (ring[i - 1][0] - lon) * sc.mlon, ay = (ring[i - 1][1] - lat) * sc.mlat, bx = (ring[i][0] - lon) * sc.mlon, by = (ring[i][1] - lat) * sc.mlat;
        var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
        var px = ax + t * dx, py = ay + t * dy, d = px * px + py * py; if (d < best) best = d;
      }
    }
    return Math.sqrt(best);
  }
  // ---------- 座標與地址解析（無 DOM 相依） ----------
  // TWD97 二度分帶（EPSG:3826，中央經線 121 度）轉經緯度。TWD97 與 WGS84 相差不到 1 公尺，此處視為相同。
  function twd97ToLonLat(x, y) {
    var a = 6378137, f = 1 / 298.257222101, k0 = 0.9999, lon0 = 121 * RAD, x0 = 250000;
    var e2 = 2 * f - f * f, ep2 = e2 / (1 - e2), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    var mu = (y / k0) / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 * e2 * e2 / 256));
    var p1 = mu + (3 * e1 / 2 - 27 * Math.pow(e1, 3) / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * Math.pow(e1, 4) / 32) * Math.sin(4 * mu)
      + (151 * Math.pow(e1, 3) / 96) * Math.sin(6 * mu) + (1097 * Math.pow(e1, 4) / 512) * Math.sin(8 * mu);
    var s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1), C1 = ep2 * c * c, T1 = t * t;
    var N1 = a / Math.sqrt(1 - e2 * s * s), R1 = a * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5), D = (x - x0) / (N1 * k0);
    var lat = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4) / 24
      + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Math.pow(D, 6) / 720);
    var lon = lon0 + (D - (1 + 2 * T1 + C1) * Math.pow(D, 3) / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Math.pow(D, 5) / 120) / c;
    return { lon: lon / RAD, lat: lat / RAD };
  }
  function inTW(lon, lat) { return lon >= 117.5 && lon <= 123.5 && lat >= 21 && lat <= 27; }
  function coordPair(a, b, kind) {
    if (a >= 140000 && a <= 360000 && b >= 2400000 && b <= 2800000) { var p = twd97ToLonLat(a, b); return { lon: p.lon, lat: p.lat, kind: 'twd97' }; }
    if (b >= 140000 && b <= 360000 && a >= 2400000 && a <= 2800000) { var q = twd97ToLonLat(b, a); return { lon: q.lon, lat: q.lat, kind: 'twd97' }; }
    if (inTW(b, a)) return { lat: a, lon: b, kind: kind };
    if (inTW(a, b)) return { lat: b, lon: a, kind: kind };
    if (Math.abs(a) <= 180 && Math.abs(b) <= 180) return { outside: true };
    return null;
  }
  // 文字轉座標。回傳 null（不是座標）、{ lon, lat, kind }，或 { outside: true }（是座標但不在臺灣範圍）。
  // 可接受：十進位經緯度（緯度、經度順序不拘）、度分秒、TWD97 二度分帶 X Y、含座標的地圖網址。
  function parseCoord(text) {
    var t = String(text || '').normalize('NFKC').trim(), m, v = [];
    if (!t) return null;
    if (/^https?:/i.test(t)) {
      m = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(t) || /[?&](?:q|ll|query|center|destination)=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/i.exec(t);
      return m ? coordPair(+m[1], +m[2], 'url') : null;
    }
    if (/[°度]/.test(t)) {
      var re = /(\d+(?:\.\d+)?)\s*[°度]\s*(?:(\d+(?:\.\d+)?)\s*['′’分]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:′′|''|["″”秒])\s*)?/g;
      while ((m = re.exec(t)) && v.length < 3) v.push(+m[1] + (m[2] ? +m[2] / 60 : 0) + (m[3] ? +m[3] / 3600 : 0));
      return v.length === 2 ? coordPair(v[0], v[1], 'dms') : null;
    }
    var rest = t.replace(/北緯|東經|緯度|經度|latitude|longitude|lat|lon|lng|[NEXY:=,、;()\s]/gi, ' ');
    if (/[^\d.\s+-]/.test(rest)) return null;
    var nums = rest.match(/[+-]?\d+(?:\.\d+)?/g);
    return nums && nums.length === 2 ? coordPair(+nums[0], +nums[1], 'deg') : null;
  }

  // 地址正規化：全形轉半形、臺轉台、去郵遞區號與「里、鄰」、段的國字轉數字、「之」轉連字號，並截到「號」為止。
  // county 有給時，去掉開頭的縣市名。查詢文字與設施清單的地址都經過同一個函式，才能互相比對。
  var CN = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  function cnNum(s) {
    var i = s.indexOf('十'); if (i < 0) return s.length === 1 ? CN[s] : null;
    var hi = i === 0 ? 1 : CN[s.slice(0, i)], lo = i === s.length - 1 ? 0 : CN[s.slice(i + 1)];
    return hi == null || lo == null ? null : hi * 10 + lo;
  }
  function normAddr(s, county) {
    var t = String(s || '').normalize('NFKC').replace(/\s+/g, '').replace(/臺/g, '台').replace(/^\d{3,6}(?=\D)/, '').replace(/^台灣省?/, '');
    t = t.replace(/(\d+)號之(\d+)/, '$1-$2號').replace(/(\d+)之(\d+)/g, '$1-$2');
    var k = t.indexOf('號'); if (k >= 0) t = t.slice(0, k + 1);
    t = t.replace(/([一二三四五六七八九十]{1,3})段/g, function (m0, c) { var n = cnNum(c); return n ? n + '段' : m0; });
    t = t.replace(/\d+鄰/g, '');
    t = t.replace(/([區鄉鎮市])([^區鄉鎮市路街道段巷弄號\d]{1,4}[里村])(?![區鄉鎮市])(?=.*[路街道])/, '$1');
    if (county) { var c = county.replace(/臺/g, '台'); if (t.indexOf(c) === 0) t = t.slice(c.length); }
    return t;
  }
  function splitAddr(t) { var m = /^(.*?)(\d+)(?:-(\d+))?號$/.exec(t); return m && m[1] ? { head: m[1], no: +m[2], sub: m[3] ? +m[3] : 0 } : null; }

  // 以設施清單的門牌當參考點的本機地址比對。head 是門牌號之前的部分（鄉鎮市區、路名、巷弄）。
  function AddrIndex(pack, county) {
    var heads = {}, list = [];
    for (var i = 0; i < pack.n; i++) {
      var p = splitAddr(normAddr(pack.addr[i], county)); if (!p) continue;
      var h = heads[p.head]; if (!h) { h = heads[p.head] = []; list.push(p.head); }
      h.push({ no: p.no, sub: p.sub, i: i });
    }
    this.heads = heads; this.list = list; this.pack = pack; this.county = county;
  }
  // 完全相同，或清單多了前面的鄉鎮市區（查詢時省略行政區）
  AddrIndex.prototype.matchHeads = function (qh) {
    var out = [], L = qh.length; if (L < 2) return out;
    for (var j = 0; j < this.list.length; j++) {
      var h = this.list[j], d = h.length - L;
      if (d === 0 ? h === qh : (d > 0 && d <= 5 && h.slice(d) === qh && /[區鄉鎮市]$/.test(h.slice(0, d)))) out.push(h);
    }
    return out;
  };
  AddrIndex.prototype._pt = function (e) { return [this.pack.lon[e.i] / 1e5, this.pack.lat[e.i] / 1e5]; };
  // kind：exact（清單有這個門牌）、interp（前後兩個門牌之間內插）、near（最接近的門牌）、road（只有路名，取中間的門牌）
  AddrIndex.prototype.resolve = function (head, no, sub) {
    var ents = this.heads[head], self = this, i, e, a, b, pa, pb;
    if (no == null) {
      var srt = ents.slice().sort(function (x, y) { return x.no - y.no; }); e = srt[Math.floor(srt.length / 2)]; pa = self._pt(e);
      return { kind: 'road', head: head, lon: pa[0], lat: pa[1], ref: [e.no] };
    }
    var ex = null, wide = false; for (i = 0; i < ents.length; i++) { e = ents[i]; if (e.no === no && (!ex || e.sub === (sub || 0))) ex = e; }
    if (ex) {
      pa = self._pt(ex); var s0 = scales(pa[1]);
      for (i = 0; i < ents.length; i++) { e = ents[i]; if (e.no !== no) continue; pb = self._pt(e); if (Math.pow((pb[0] - pa[0]) * s0.mlon, 2) + Math.pow((pb[1] - pa[1]) * s0.mlat, 2) > 10000) wide = true; }
      return { kind: 'exact', head: head, lon: pa[0], lat: pa[1], ref: [ex.no], name: this.pack.name[ex.i], wide: wide };
    }
    var same = ents.filter(function (x) { return x.no % 2 === no % 2; }); if (!same.length) same = ents;
    a = b = null; same.forEach(function (x) { if (x.no < no && (!a || x.no > a.no)) a = x; if (x.no > no && (!b || x.no < b.no)) b = x; });
    if (a && b) {
      pa = self._pt(a); pb = self._pt(b); var sc = scales(pa[1]), gap = Math.sqrt(Math.pow((pb[0] - pa[0]) * sc.mlon, 2) + Math.pow((pb[1] - pa[1]) * sc.mlat, 2));
      if (gap <= 1500) { var t = (no - a.no) / (b.no - a.no); return { kind: 'interp', head: head, lon: pa[0] + (pb[0] - pa[0]) * t, lat: pa[1] + (pb[1] - pa[1]) * t, ref: [a.no, b.no], gapM: gap }; }
      e = (no - a.no <= b.no - no) ? a : b;
    } else e = a || b;
    pa = self._pt(e); return { kind: 'near', head: head, lon: pa[0], lat: pa[1], ref: [e.no] };
  };
  // qn：已用 normAddr(文字, 縣市名) 處理過。回傳 [{ kind, head, lon, lat, ref, lane, qno }]；找不到為空陣列。
  // 巷弄內找不到門牌時，退一層用巷、弄的號碼在上一層路段上定位（lane 為 true，位置約在巷口）。
  AddrIndex.prototype.find = function (qn) {
    var p = splitAddr(qn), tries = [], m, m2, base, self = this;
    if (p) {
      tries.push({ head: p.head, no: p.no, sub: p.sub, lane: false });
      m = /^(.*巷)(\d+)弄$/.exec(p.head); if (m) tries.push({ head: m[1], no: +m[2], sub: 0, lane: true });
      base = m ? m[1] : p.head; m2 = /^(.*\D)(\d+)巷$/.exec(base); if (m2) tries.push({ head: m2[1], no: +m2[2], sub: 0, lane: true });
    } else {
      if (/號/.test(qn)) return [];
      tries.push({ head: qn, no: null, lane: false });
      m = /^(.*\D)(\d+)[巷弄]$/.exec(qn); if (m) tries.push({ head: m[1], no: +m[2], sub: 0, lane: true });
    }
    for (var k = 0; k < tries.length; k++) {
      var t = tries[k], hs = this.matchHeads(t.head); if (!hs.length) continue;
      return hs.map(function (h) { var r = self.resolve(h, t.no, t.sub); r.lane = t.lane; r.qno = t.no; return r; });
    }
    return [];
  };
  root.GeoTools = { distToGeomM: distToGeomM, scales: scales, Pack: Pack, query: query, sizeClass: sizeClass, pointInGeom: pointInGeom,
    twd97ToLonLat: twd97ToLonLat, parseCoord: parseCoord, normAddr: normAddr, splitAddr: splitAddr, AddrIndex: AddrIndex };
  if (typeof module !== 'undefined') module.exports = root.GeoTools;
})(typeof window !== 'undefined' ? window : globalThis);
