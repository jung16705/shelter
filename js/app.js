(function () {
  'use strict';
  var GT = window.GeoTools;
  var IDX = window.DATA_INDEX, PUBCATS = IDX.public_cats;
  var mq = window.matchMedia('(max-width: 767.98px)');
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var POINT_MIN_ZOOM = 15, CTY_CLICK_ZOOM = 11;

  // ---------- 小工具 ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function fmt(n) { return Math.round(n).toLocaleString('en-US'); }
  function fmtRatio(v) { return v < 10 ? v.toFixed(2) : v.toFixed(1); }
  var errors = [];
  window.addEventListener('error', function (e) { errors.push(String(e.message)); });
  window.addEventListener('unhandledrejection', function (e) { errors.push('rejection: ' + (e.reason && e.reason.message || e.reason)); });

  var META = {}; IDX.counties.forEach(function (m) { META[m.code] = m; });
  var MISSING = {}; IDX.missing.forEach(function (m) { MISSING[m.name] = m; });
  var MANUAL_TXT = '尚未納入（資料需人工下載）', NODATA_TXT = '尚無公開點位資料';
  var NB = '\u00A0';
  var WJ = '\u2060', GLUE = ['直線距離', '沿道路', '路網資料', '容量與人口之比', '人口資料點', '人口資料', '步行距離', '設施'];
  function nb(t) {
    t = String(t).replace(/([\d,.]+) (公尺|人|倍|處|年|月)/g, '$1' + NB + '$2');
    GLUE.forEach(function (w) { t = t.split(w).join(w.split('').join(WJ)); });          // 常用詞不從中間拆開
    return t;
  }          // 數字與單位不拆開
  function fmtYM(t) { return String(t || '').replace(/(\d+)\s*年\s*(?=\d)/g, '$1' + NB + '年 ').replace(/(\d+)\s*(年|月)/g, '$1' + NB + '$2'); }
  function yearTxt(m) { return !m.year || m.year === '未註明' ? '資料年度未註明' : '資料年度 ' + m.year; }

  // ---------- 地圖 ----------
  var TW_BOUNDS = L.latLngBounds([[21.85, 119.3], [25.35, 122.05]]);
  var map = L.map('map', { zoomControl: false, minZoom: 6, maxZoom: 19, attributionControl: true, zoomSnap: 0.5, keyboard: true });
  L.control.zoom({ position: 'topright', zoomInTitle: '放大', zoomOutTitle: '縮小' }).addTo(map);
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('底圖：內政部國土測繪中心');
  L.tileLayer('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 19 }).addTo(map);
  map.setView([23.7, 121], 7, { animate: false });
  map.createPane('counties'); map.getPane('counties').style.zIndex = 300;
  map.createPane('units'); map.getPane('units').style.zIndex = 350;
  map.createPane('bld'); map.getPane('bld').style.zIndex = 400; map.getPane('bld').style.pointerEvents = 'none';
  map.createPane('points'); map.getPane('points').style.zIndex = 450;
  map.createPane('mark'); map.getPane('mark').style.zIndex = 620;
  map.getPane('mark').style.pointerEvents = 'none';
  
  function addHatch(renderer, id, bg) {
    var svg = renderer._container, ns = 'http://www.w3.org/2000/svg';
    var defs = document.createElementNS(ns, 'defs'), pat = document.createElementNS(ns, 'pattern');
    pat.setAttribute('id', id); pat.setAttribute('patternUnits', 'userSpaceOnUse'); pat.setAttribute('width', '6'); pat.setAttribute('height', '6'); pat.setAttribute('patternTransform', 'rotate(45)');
    var r = document.createElementNS(ns, 'rect'); r.setAttribute('width', '6'); r.setAttribute('height', '6'); r.setAttribute('fill', bg);
    var ln = document.createElementNS(ns, 'line'); ln.setAttribute('x1', '0'); ln.setAttribute('y1', '0'); ln.setAttribute('x2', '0'); ln.setAttribute('y2', '6'); ln.setAttribute('stroke', '#8a867b'); ln.setAttribute('stroke-width', '1.5');
    pat.appendChild(r); pat.appendChild(ln); defs.appendChild(pat); svg.insertBefore(defs, svg.firstChild);
  }
  var svgC = L.svg({ pane: 'counties' }).addTo(map); addHatch(svgC, 'hatch-c', '#f1eee6');
  var svgM = L.svg({ pane: 'mark', padding: 0.8 }).addTo(map);
  map.on('moveend zoomend resize', function () { if (circle) circle.redraw(); if (netLine) netLine.redraw(); });
  var svgU = L.svg({ pane: 'units' }).addTo(map); addHatch(svgU, 'hatch-u', '#f4f2ec');

  // ---------- 縣市界 ----------
  var cFeatures = COUNTIES_GEO.features.map(function (f) {
    var xs = [], ys = [], g = f.geometry, polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    polys.forEach(function (p) { p[0].forEach(function (c) { xs.push(c[0]); ys.push(c[1]); }); });
    return { f: f, code: f.properties.c, name: f.properties.n, bb: [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)] };
  });
  function countyAt(lon, lat) {
    for (var i = 0; i < cFeatures.length; i++) {
      var c = cFeatures[i]; if (lon < c.bb[0] || lon > c.bb[2] || lat < c.bb[1] || lat > c.bb[3]) continue;
      if (GT.pointInGeom(c.f.geometry, lon, lat)) return c;
    }
    return null;
  }
  function cStyle(f) {
    var has = !!META[f.properties.c], hi = map.getZoom() >= 12;
    if (has) return { color: '#C99700', weight: 1.5, opacity: 1, fillColor: '#F2B705', fillOpacity: hi ? 0 : 0.12 };
    if (MISSING[f.properties.n] && MISSING[f.properties.n].kind === 'manual') return { color: '#8a867b', weight: 1.2, opacity: 1, dashArray: '5 4', fillColor: '#d9d5ca', fillOpacity: hi ? 0.2 : 0.55 };
    return { color: '#8a867b', weight: 1, opacity: 0.9, fillColor: 'url(#hatch-c)', fillOpacity: hi ? 0.3 : 0.6 };
  }
  var cLayer = L.geoJSON(COUNTIES_GEO, { renderer: svgC, pane: 'counties', interactive: false, style: cStyle }).addTo(map);
  cLayer.eachLayer(function (l) {
    var p = l.feature.properties; if (META[p.c]) return;
    l.bindTooltip(MISSING[p.n] && MISSING[p.n].kind === 'manual' ? MANUAL_TXT : NODATA_TXT, { permanent: true, direction: 'center', className: 'cty-label', interactive: false });
  });
  function onZoomStyle() {
    cLayer.setStyle(cStyle);
    var z = map.getZoom(), cl = map.getContainer().classList; cl.toggle('zoom-hi', z >= 10); cl.toggle('zoom-lo', z < 8.5); if (window.__ready) renderLegend();
  }
  map.on('zoomend', onZoomStyle); onZoomStyle();

  // ---------- 資料包載入（依縣市延遲載入） ----------
  var packs = {}, loading = {};
  window.__register = function (code, d) { packs[code] = new GT.Pack(code, d, PUBCATS); };
  var gapData = {}, rankData = {};
  window.__registerGap = function (code, g) { gapData[code] = g; };
  window.__registerRank = function (code, g) { rankData[code] = g; };
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.onload = function () { res(); }; s.onerror = function () { s.remove(); rej(new Error('load ' + src)); };
      document.head.appendChild(s);
    });
  }
  var loadMsg = $('loadMsg');
  function showLoad(txt, retry) {
    loadMsg.hidden = !txt; loadMsg.textContent = ''; loadMsg.className = 'msg' + (retry ? ' err' : '');
    if (!txt) return;
    loadMsg.appendChild(document.createTextNode(txt));
    if (retry) { loadMsg.appendChild(document.createTextNode(' ')); var b = el('button', 'btn btn-sm', '重試'); b.type = 'button'; b.addEventListener('click', retry); loadMsg.appendChild(b); }
  }
  function loadCounty(code) {
    if (packs[code]) return Promise.resolve(packs[code]);
    if (loading[code]) return loading[code];
    var m = META[code];
    showLoad('載入' + m.name + '資料中…');
    loading[code] = loadScript('data/c_' + code + '.js').then(function () {
      delete loading[code]; showLoad(''); pointsLayer && pointsLayer._redraw(); return packs[code];
    }, function (err) {
      delete loading[code];
      showLoad(m.name + '資料載入失敗。', function () { loadCounty(code).then(function () { if (pin) refresh(true); }); });
      throw err;
    });
    return loading[code];
  }
  // 需要載入的資料縣市：邊界框（外擴約 500 公尺）包含該點者，確保縣市交界處的查詢完整
  var cByCode = {}; cFeatures.forEach(function (c) { cByCode[c.code] = c; });
  function neededCodes(lon, lat, own) {
    var pad = 0.006, out = own ? [own] : [];
    IDX.counties.forEach(function (m) {
      if (m.code === own) return; var b = m.bbox;
      if (lon >= b[0] - pad && lon <= b[2] + pad && lat >= b[1] - pad && lat <= b[3] + pad && cByCode[m.code] && GT.distToGeomM(cByCode[m.code].f.geometry, lon, lat) <= 600) out.push(m.code);
    });
    return out;
  }

  // ---------- 設施點位（Canvas 自繪） ----------
  var state = { points: true, scope: 'all', radius: 200 };
  // 點位的可達狀態：0 尚未指定位置（原樣式）、1 可到達（琥珀色）、2 直線範圍內但走不到、3 範圍外（淡色）
  var PT_AMBER = '#F2B705', PT = { on: false, reach: {}, R2: 0, scope: 'all', L1: 0, A1: 0, kx: 0, ky: 0 };
  function setPtState(res, lon, lat, R, scope) {
    var s = GT.scales(lat); PT.on = true; PT.reach = {}; PT.R2 = R * R; PT.scope = scope; PT.L1 = Math.round(lon * 1e5); PT.A1 = Math.round(lat * 1e5); PT.kx = s.mlon / 1e5; PT.ky = s.mlat / 1e5;
    res.all.forEach(function (h) { (PT.reach[h.k.code] || (PT.reach[h.k.code] = {}))[h.i] = 1; });
  }
  function ptCls(k, i) {
    if (!PT.on || !pin) return 0;
    var r = PT.reach[k.code]; if (r && r[i]) return 1;
    var dx = (k.lon[i] - PT.L1) * PT.kx, dy = (k.lat[i] - PT.A1) * PT.ky;
    return dx * dx + dy * dy <= PT.R2 && (PT.scope !== 'pub' || k.isPub[i]) ? 2 : 3;
  }
  function ptStats() {
    var n = [0, 0, 0, 0];
    Object.keys(packs).forEach(function (c) { var k = packs[c]; for (var i = 0; i < k.n; i++) n[ptCls(k, i)]++; });
    return n;
  }
  var PointsLayer = L.Layer.extend({
    onAdd: function (m) {
      this._canvas = L.DomUtil.create('canvas', 'leaflet-zoom-hide'); this._canvas.setAttribute('aria-hidden', 'true');
      m.getPane('points').appendChild(this._canvas); m.on('moveend zoomend resize', this._redraw, this); this._redraw();
    },
    onRemove: function (m) { m.off('moveend zoomend resize', this._redraw, this); L.DomUtil.remove(this._canvas); },
    _redraw: function () {
      var m = this._map; if (!m) return;
      var c = this._canvas, size = m.getSize(), dpr = window.devicePixelRatio || 1;
      L.DomUtil.setPosition(c, m.containerPointToLayerPoint([0, 0]));
      c.width = size.x * dpr; c.height = size.y * dpr; c.style.width = size.x + 'px'; c.style.height = size.y + 'px';
      var g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, size.x, size.y);
      var z = m.getZoom(); if (z < POINT_MIN_ZOOM) return;
      var b = m.getBounds().pad(0.03), w = Math.floor(b.getWest() * 1e5), e = Math.ceil(b.getEast() * 1e5), s0 = Math.floor(b.getSouth() * 1e5), n0 = Math.ceil(b.getNorth() * 1e5);
      var bump = z >= 17 ? 1.5 : 0, R = [3 + bump, 4.5 + bump, 6.5 + bump], FILL = ['rgba(250,248,243,0.9)', 'rgba(28,27,25,0.5)', '#1C1B19'], top = [];
      function dot(x, y, sc, cls) {
        g.globalAlpha = cls === 3 ? 0.45 : 1;
        g.beginPath(); g.arc(x, y, R[sc], 0, 6.2832);
        g.lineWidth = 3.5; g.strokeStyle = 'rgba(250,248,243,0.95)'; g.stroke(); g.fillStyle = cls === 1 ? PT_AMBER : FILL[sc]; g.fill();
        g.lineWidth = 1.5; g.strokeStyle = '#1C1B19'; g.stroke();
      }
      Object.keys(packs).forEach(function (code) {
        var k = packs[code], LO = k.lon, LA = k.lat;
        for (var i = 0; i < k.n; i++) {
          var lo = LO[i], la = LA[i]; if (lo < w || lo > e || la < s0 || la > n0) continue;
          var p = m.latLngToContainerPoint([la / 1e5, lo / 1e5]), sc = GT.sizeClass(k.cap[i]), cls = ptCls(k, i);
          if (cls === 1) { top.push([p.x, p.y, sc]); continue; }                  // 可到達的點最後畫，不被其他點蓋住
          dot(p.x, p.y, sc, cls);
        }
      });
      top.forEach(function (t) { dot(t[0], t[1], t[2], 1); });
      g.globalAlpha = 1;
    }
  });
  var pointsLayer = new PointsLayer().addTo(map);
  function applyPoints() {
    if (state.points) { if (!map.hasLayer(pointsLayer)) pointsLayer.addTo(map); } else if (map.hasLayer(pointsLayer)) map.removeLayer(pointsLayer);
    $('pointNote').textContent = state.points ? (map.getZoom() >= POINT_MIN_ZOOM ? '點選地圖上的設施符號可查看名稱、地址與可容納人數。' : '放大到第 ' + POINT_MIN_ZOOM + ' 級以上才會顯示設施點位。') : '';
    renderLegend();
  }
  map.on('zoomend', applyPoints);

  // ---------- 缺口圖層（臺北市，延遲載入） ----------
  var GAP = { on: false, r: 200, scope: 'all', layer: null };
  var COLOR = { z: '#7f0000', a: '#d7301f', b: '#fc8d59', c: '#d1e5f0', d: '#67a9cf', e: '#2166ac', n: '#e0e0e0' };
  var CLASSES = [['z', '0（無設施）'], ['a', '0 – 0.5'], ['b', '0.5 – 1'], ['c', '1 – 2'], ['d', '2 – 5'], ['e', '5 以上']];
  function klass(r, sparse) { if (sparse) return 's'; if (r == null) return 'n'; if (r === 0) return 'z'; return r < 0.5 ? 'a' : r < 1 ? 'b' : r < 2 ? 'c' : r < 5 ? 'd' : 'e'; }
  function gapKey() { return GAP.scope === 'pub' ? 'e' : ({ 150: 'a', 200: 'b', 300: 'd' })[GAP.r]; }
  function gapStyle(f) { var p = f.properties, k = klass(p[gapKey()], p.s === 1); return { stroke: false, fillColor: k === 's' ? 'url(#hatch-u)' : COLOR[k], fillOpacity: k === 's' ? 0.9 : 0.72 }; }
  function applyGap() {
    var code = '63000';
    if (!GAP.on) { if (GAP.layer && map.hasLayer(GAP.layer)) map.removeLayer(GAP.layer); renderLegend(); return Promise.resolve(); }
    var p = gapData[code] ? Promise.resolve() : (showLoad('載入缺口圖層中…'), loadScript('data/taipei_gap.js').then(function () { showLoad(''); }, function () {
      showLoad('缺口圖層載入失敗。', function () { applyGap(); }); GAP.on = false; $('chkGap').checked = false; $('gapOpts').hidden = true; throw new Error('gap'); }));
    return p.then(function () {
      if (!GAP.layer) GAP.layer = L.geoJSON(gapData[code], { renderer: svgU, pane: 'units', interactive: false, style: gapStyle });
      GAP.layer.eachLayer(function (l) { l.setStyle(gapStyle(l.feature)); });
      if (!map.hasLayer(GAP.layer)) GAP.layer.addTo(map);
      cLayer.bringToFront(); renderLegend();
    });
  }

  // ---------- 圖例 ----------
  var legendInit = false;
  function renderLegend() {
    var ul = $('legendList'); ul.textContent = '';
    function item(cls, color, text) { var li = el('li'), s = el('span', 'sw ' + cls); if (color) s.style.background = color; li.appendChild(s); li.appendChild(el('span', null, text)); ul.appendChild(li); }
    function head(t) { ul.appendChild(el('li', 'lg-h', t)); }
    var showGap = GAP.on, showPts = state.points && map.getZoom() >= POINT_MIN_ZOOM;
    var showCty = map.getZoom() < 10 && !showGap;
    $('legend').hidden = !(showGap || showPts || showCty || (!!pin && !$('stResult').hidden));
    $('legendTitle').textContent = showGap ? '容量與人口之比（倍）' : (showCty ? '縣市資料狀態' : '圖例');
    if (showCty) { var li = el('li'), sw = el('span', 'sw'); sw.style.background = 'rgba(242,183,5,0.3)'; sw.style.borderColor = '#C99700'; li.appendChild(sw); li.appendChild(el('span', null, '已納入的縣市')); ul.appendChild(li); item('hatch', null, NODATA_TXT); if (IDX.missing.some(function (m) { return m.kind === 'manual'; })) { var l2 = el('li'), s2 = el('span', 'sw'); s2.style.background = '#d9d5ca'; l2.appendChild(s2); l2.appendChild(el('span', null, MANUAL_TXT)); ul.appendChild(l2); } }
    if (showGap) {
      head('臺北市最小統計區，' + (GAP.scope === 'pub' ? '200 公尺，僅公有及供公眾使用' : GAP.r + ' 公尺，全部設施'));
      CLASSES.forEach(function (c) { item('', COLOR[c[0]], c[1]); });
      item('', COLOR.n, '無人口'); item('hatch', null, '人口稀少，每公頃未滿 10 人');
    }
    if (!$('legend').hidden && !legendInit) { legendInit = true; $('legend').open = !mq.matches; }
    var showPin = !!pin && !$('stResult').hidden;
    if (showPin) {
      var rd = route.mode === 'road';
      if (rd && route.group) { var lr = el('li'); lr.appendChild(el('span', 'sw sw-line sw-route')); lr.appendChild(el('span', null, '步行路線')); ul.appendChild(lr); }
      if (rd && route.segsOn && netLine) { var l2 = el('li'); l2.appendChild(el('span', 'sw sw-line sw-seg')); l2.appendChild(el('span', null, '可步行到達的路段')); ul.appendChild(l2); }
      var l3 = el('li'); l3.appendChild(el('span', 'sw ' + (rd ? 'sw-circ-d' : 'sw-circ-s'))); l3.appendChild(el('span', null, nb('直線 ' + state.radius + ' 公尺範圍'))); ul.appendChild(l3);
      if (bld.on && bld.data && bld.data.length && map.getZoom() >= 16 && Object.keys(bld.amber).length) { var l4 = el('li'); l4.appendChild(el('span', 'sw sw-amber')); l4.appendChild(el('span', null, '內有可到達設施的建物')); ul.appendChild(l4); }
    }
    if (showPts) {
      var pc = showPin && PT.on ? ptStats() : null;
      if (pc) {
        head('設施點位（所選步行範圍）');
        if (pc[1]) item('dot-r', null, '可到達的設施（琥珀色）');
        if (pc[2]) item('dot-x', null, '範圍內但沿道路走不到（黑色）');
        item('dot-f', null, '範圍外（淡色）');
        head('規模（可容納人數）');
        item('sz-s', null, '小型，未滿 150 人'); item('sz-m', null, '中型，150 至 1,000 人'); item('sz-l', null, '大型，超過 1,000 人');
      } else {
        head('設施點位（可容納人數）');
        item('dot-s', null, '小型，未滿 150 人'); item('dot-m', null, '中型，150 至 1,000 人'); item('dot-l', null, '大型，超過 1,000 人');
      }
    }
  }

  // ---------- 分段控制項 ----------
  function buildSeg(box, name, opts, onChange) {
    box.textContent = '';
    opts.forEach(function (o, i) {
      var id = name + '-' + i, inp = el('input'); inp.type = 'radio'; inp.name = name; inp.id = id; inp.value = o.value;
      var lab = el('label', null, o.label); lab.setAttribute('for', id); box.appendChild(inp); box.appendChild(lab);
      inp.addEventListener('change', function () { if (inp.checked) onChange(o.value); });
    });
  }
  function setSeg(box, value, disabled) {
    Array.prototype.forEach.call(box.querySelectorAll('input'), function (i) { i.checked = String(i.value) === String(value); i.disabled = !!(disabled && disabled.indexOf(i.value) >= 0); });
  }
  buildSeg($('segScope'), 'scope', [{ value: 'all', label: '全部設施' }, { value: 'pub', label: '僅公有及供公眾使用' }], function (v) { state.scope = v; refresh(true); });
  buildSeg($('segGapR'), 'gapr', ['150', '200', '300'].map(function (v) { return { value: v, label: v }; }), function (v) { GAP.r = +v; syncGapUI(); applyGap(); });
  buildSeg($('segGapScope'), 'gaps', [{ value: 'all', label: '全部設施' }, { value: 'pub', label: '僅公有及供公眾使用' }], function (v) { GAP.scope = v; if (v === 'pub') GAP.r = 200; syncGapUI(); applyGap(); });
  function syncGapUI() { setSeg($('segGapR'), GAP.r, GAP.scope === 'pub' ? ['150', '300'] : []); setSeg($('segGapScope'), GAP.scope, GAP.r !== 200 ? ['pub'] : []); }
  syncGapUI(); setSeg($('segScope'), 'all');
  $('chkGap').addEventListener('change', function (e) { GAP.on = e.target.checked; $('gapOpts').hidden = !GAP.on; applyGap(); });
  $('chkSegs').addEventListener('change', function (e) { route.segsOn = e.target.checked; if (netLine) { if (route.segsOn) netLine.addTo(map); else map.removeLayer(netLine); } renderLegend(); });
  $('chkPoints').addEventListener('change', function (e) { state.points = e.target.checked; applyPoints(); });

  // ---------- 面板（手機三段高度，可拖曳） ----------
  var panel = $('panel'), SHEETS = ['peek', 'mid', 'full'];
  function sheetH() { return mq.matches ? panel.getBoundingClientRect().height : 0; }
  function setSheet(s) {
    panel.dataset.sheet = s; panel.style.height = ''; panel.classList.remove('dragging');
    document.documentElement.style.setProperty('--sheet-h', mq.matches ? ({ peek: '76px', mid: '64vh', full: '88vh' })[s] : '0px');
    $('grab').setAttribute('aria-expanded', String(s !== 'peek'));
  }
  (function sheetDrag() {
    var head = $('sheetHead'), startY, startH, moved, id = null;
    head.addEventListener('pointerdown', function (e) { if (!mq.matches) return; id = e.pointerId; head.setPointerCapture(id); startY = e.clientY; startH = panel.getBoundingClientRect().height; moved = false; panel.classList.add('dragging'); });
    head.addEventListener('pointermove', function (e) {
      if (id !== e.pointerId) return; var dy = e.clientY - startY; if (Math.abs(dy) > 4) moved = true;
      if (moved) { var h = Math.max(76, Math.min(window.innerHeight * 0.92, startH - dy)); panel.style.height = h + 'px'; }
    });
    function end(e) {
      if (id !== e.pointerId) return; id = null; panel.classList.remove('dragging');
      if (!moved) { cycle(); return; }
      var h = panel.getBoundingClientRect().height, vh = window.innerHeight, t = [76, vh * 0.64, vh * 0.88], best = 0;
      t.forEach(function (x, i) { if (Math.abs(x - h) < Math.abs(t[best] - h)) best = i; });
      setSheet(SHEETS[best]);
    }
    head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
    function cycle() { setSheet(SHEETS[(SHEETS.indexOf(panel.dataset.sheet) + 1) % 3]); }
    $('grab').addEventListener('keydown', function (e) {
      var i = SHEETS.indexOf(panel.dataset.sheet);
      if (e.key === 'ArrowUp') { setSheet(SHEETS[Math.min(2, i + 1)]); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { setSheet(SHEETS[Math.max(0, i - 1)]); e.preventDefault(); }
      else if (e.key === 'Enter' || e.key === ' ') { cycle(); e.preventDefault(); }
    });
  })();
  function onMq() { setSheet(pin ? 'mid' : (mq.matches ? 'mid' : 'mid')); map.invalidateSize(); }
  if (mq.addEventListener) mq.addEventListener('change', onMq);
  setSheet('mid');
  if (window.ResizeObserver) {
    var lastW = 0, lastH = 0;
    var roFn = function () {
      if (mq.matches) document.documentElement.style.setProperty('--sheet-h', panel.getBoundingClientRect().height + 'px');
      var c = map.getContainer(), w = c.clientWidth, h = c.clientHeight, changed = w !== lastW || h !== lastH; lastW = w; lastH = h;
      map.invalidateSize({ pan: false });
      if (pin && !move.user && !pinDragging && (mq.matches || changed)) centerPin(changed);
    };
    var ro = new ResizeObserver(roFn); ro.observe(panel); ro.observe(map.getContainer());
  }

  // ---------- 圖釘與圓 ----------
  var pin = null, marker = null, circle = null, hiMark = null, current = null, lastFacilities = [];
  var pinIcon = L.divIcon({ className: 'pin-icon', html: '<div class="pin"></div>', iconSize: [28, 28], iconAnchor: [14, 14] });
  function flyPad() { return { paddingTopLeft: [mq.matches ? 16 : 392, 16], paddingBottomRight: [16, (mq.matches ? sheetH() : 0) + 16] }; }
  function moveTo(bounds, maxZoom, instant) {
    var o = flyPad(); o.maxZoom = maxZoom;
    if (instant || reduceMotion || window.__instant) { o.animate = false; map.fitBounds(bounds, o); } else { o.duration = 0.8; map.flyToBounds(bounds, o); }
  }
  function ensureMarker() {
    if (marker) return;
    marker = L.marker(pin, { icon: pinIcon, draggable: true, keyboard: true, title: '查詢位置。可拖曳，或用方向鍵微調 10 公尺，Esc 清除。', alt: '查詢位置圖釘', zIndexOffset: 1000 }).addTo(map);
    circle = L.circle(pin, { radius: state.radius, color: '#1C1B19', weight: 2, opacity: 1, fillColor: '#F2B705', fillOpacity: 0.08, interactive: false, renderer: svgM }).addTo(map);
    marker.on('drag', function () { pin = marker.getLatLng(); circle.setLatLng(pin); scheduleRender(); });
    marker.on('dragstart', function () { pinDragging = true; sMsg(''); clearCands(); });
    marker.on('dragend', function () { pinDragging = false; pin = marker.getLatLng(); route.sel = null; route.ext = null; route.extToken++; refresh(true); centerPin(false); afterPlace(); });
    var elx = marker.getElement(); elx.setAttribute('role', 'button');
    L.DomEvent.on(elx, 'keydown', function (e) {
      var d = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (!d) return; L.DomEvent.stop(e);
      var s = GT.scales(pin.lat); setPin(L.latLng(pin.lat + d[1] * 10 / s.mlat, pin.lng + d[0] * 10 / s.mlon), { keep: true });
    });
  }
  function clearPin() {
    pin = null; current = null; PT.on = false; pointsLayer._redraw(); net.token++; clearSegs(); net.last = null; route.sel = null; route.ext = null; route.extToken++; route.items = {}; clearRouteLayers(); $('routeBox').hidden = true; bld.token++; bld.data = []; bld.amber = {}; bld.tolN = 0; if (bld.layer) bld.layer.schedule();
    [marker, circle, hiMark].forEach(function (l) { if (l) map.removeLayer(l); }); marker = circle = hiMark = null; map.closePopup();
    $('stResult').hidden = true; $('stNoData').hidden = true; $('stEmpty').hidden = false; panel.classList.add('is-empty'); $('peek').textContent = '點一下地圖，或按「使用目前位置」。';
    $('btnCopy').disabled = true; $('copyMsg').textContent = '選取位置後才能複製。'; $('locMsg').textContent = ''; $('locMsg2').textContent = ''; clearCands(); sMsg('');
  }

  // 設定位置：opts.fly（移動地圖）、opts.instant、opts.keep（不移動）
  var seq = 0;
  function setPin(ll, opts) {
    opts = opts || {}; if (!srch.own) { sMsg(''); clearCands(); } srch.own = false; pin = ll; if (!opts.keep) { route.sel = null; route.ext = null; route.extToken++; listAll = false; } ensureMarker(); marker.setLatLng(ll); circle.setLatLng(ll); circle.setRadius(state.radius);
    var mine = ++seq, cty = countyAt(ll.lng, ll.lat);
    $('btnCopy').disabled = false; $('copyMsg').textContent = '';
    if (!cty || !META[cty.code]) { renderNoData(cty); if (!opts.keep) centerPin(opts.instant); return Promise.resolve(); }
    var codes = neededCodes(ll.lng, ll.lat, cty.code);
    return Promise.all(codes.map(loadCounty)).then(function () {
      if (mine !== seq) return; current = { cty: cty, codes: codes }; refresh(false, opts.fly);
      if (!opts.keep) centerPin(opts.instant);
      afterPlace();
    }, function () { /* 已顯示可重試訊息 */ });
  }
  // 沒被面板蓋住的區域（容器座標）：桌機為面板右側，手機為底部面板上方
  function visibleRect() {
    var W = map.getSize().x, H = map.getSize().y, pr = panel.getBoundingClientRect(), mr = map.getContainer().getBoundingClientRect();
    if (mq.matches) return { x0: 0, y0: 0, x1: W, y1: Math.max(120, pr.top - mr.top) };
    return { x0: Math.min(W - 200, pr.right - mr.left), y0: 0, x1: W, y1: H };
  }
  var move = { self: false, user: false };
  map.on('dragstart', function () { move.user = true; });
  map.on('zoomstart', function () { if (!move.self) move.user = true; });
  map.on('moveend', function () { move.self = false; });
  // 把圖釘移到可見區域正中央；縮放小於 16 時拉到 16，否則維持目前層級
  function centerPin(instant) {
    if (!pin) return;
    var z = Math.max(map.getZoom(), 16), v = visibleRect(), size = map.getSize();
    var target = L.point((v.x0 + v.x1) / 2, (v.y0 + v.y1) / 2), pp = map.project(pin, z);
    var c = map.unproject(pp.subtract(target.subtract(size.divideBy(2))), z);
    move.self = true; move.user = false;
    if (instant || reduceMotion || window.__instant) map.setView(c, z, { animate: false }); else map.flyTo(c, z, { duration: 0.35 });
  }
  function refresh(keepPin, fly) {
    if (!pin) return;
    var cty = countyAt(pin.lng, pin.lat);
    if (!cty || !META[cty.code]) { renderNoData(cty); return; }
    var codes = neededCodes(pin.lng, pin.lat, cty.code);
    var missing = codes.filter(function (c) { return !packs[c]; });
    if (missing.length) { Promise.all(missing.map(loadCounty)).then(function () { refresh(keepPin, fly); }, function () {}); return; }
    current = { cty: cty, codes: codes }; doRender();
  }

  // ---------- 渲染（rAF 節流） ----------
  var rafId = 0, sliding = false;
  function scheduleRender() { if (rafId) return; rafId = requestAnimationFrame(function () { rafId = 0; if (current) doRender(); }); }
  var statsT = { n: 0, sum: 0, max: 0, qsum: 0, qmax: 0 };
  // ---------- 沿道路（路網模組 SNet，功能偵測；沒有模組或圖磚時退回直線） ----------
  var net = { last: null, pref: 'road', token: 0, notified: false, loading: false, waiting: false, done: {} };
  var netLine = null, NET_TOL = 25;
  function snet() { var n = window.SNet; return n && typeof n.query === 'function' && typeof n.coverage === 'function' ? n : null; }
  // 回傳 true／false；路網索引尚未載入時 coverage 為 null，等 SNet.ready() 後重算
  function netCovered(ll) {
    var n = snet(); if (!n || !ll) return false;
    var c; try { c = n.coverage(ll.lng, ll.lat); } catch (e) { return false; }
    if (c == null) { net.loading = true; if (typeof n.ready === 'function' && !net.waiting) { net.waiting = true; Promise.resolve(n.ready()).then(function () { net.waiting = false; net.loading = false; if (current) doRender(); }, function () { net.waiting = false; net.loading = false; }); } return false; }
    return !!c;
  }
  var NET_REASON = { far: '所選位置離道路超過 80 公尺，改以直線距離計算。', no_tiles: '此處沒有路網資料，改以直線距離計算。', load_failed: '路網資料載入失敗，改以直線距離計算。', no_index: '路網索引載入失敗，改以直線距離計算。' };
  function osmText() {
    var n = snet(), inf = null; try { inf = n && n.info && n.info(); } catch (e) {}
    var lic = '© OpenStreetMap contributors，ODbL 1.0', d = inf && (inf.osm_date || inf.osmDate);
    return lic + (d ? '，資料日期 ' + d : '') + '。';
  }
  function clearSegs() { if (netLine) { if (map.hasLayer(netLine)) map.removeLayer(netLine); netLine = null; } }
  function drawSegs(segs) {
    var ll = (segs || []).map(function (sg) { return sg.map(function (c) { return [c[1], c[0]]; }); });
    if (!netLine) { netLine = L.polyline(ll, { color: ROUTE_BLUE, weight: 1.5, opacity: 0.22, lineCap: 'round', lineJoin: 'round', interactive: false, renderer: svgM }); if (route.segsOn) netLine.addTo(map); } else netLine.setLatLngs(ll);
  }
  function styleCircle(road) {
    if (!circle) return;
    circle.setStyle(road ? { weight: 1, dashArray: '5 5', fillOpacity: 0 } : { weight: 2, dashArray: null, fillOpacity: 0.08 });
  }
  buildSeg($('segMode'), 'mode', [{ value: 'road', label: '沿道路' }, { value: 'line', label: '直線' }], function (v) { net.pref = v; if (current) doRender(); });
  function syncModeUI(covered, effective) {
    var has = !!snet();
    if (has && !net.notified) { net.notified = true; map.attributionControl.addAttribution('© OpenStreetMap contributors，ODbL 1.0'); syncMore(META[(current && current.cty.code) || IDX.counties[0].code]); }
    setSeg($('segMode'), effective, has && covered ? [] : ['road']);
    var reason = !has ? '「沿道路」暫時無法使用：路網資料尚未提供，目前以直線距離計算。' : (net.loading ? '路網資料載入中，先以直線距離計算。' : (!covered ? '此處沒有路網資料，改以直線距離計算。' : ''));
    return reason;
  }
  function setDistText(mode, reason) {
    $('distNote').textContent = mode === 'road' ? '以沿道路的步行距離計。' : '以直線距離計。';
    $('netNote').textContent = nb(reason || '');
    $('limDist').textContent = mode === 'road' ? '步行距離依 OpenStreetMap 道路資料計算，未考慮管制、高低差與出入口位置；設施與人口點先接到 100 公尺內最近的道路，再計算沿道路的距離。' : '距離為直線距離，未考慮道路、河流與地形造成的繞行。';
  }

  function doRender() {
    if (!pin || !current) return;
    var token = ++net.token, t0 = performance.now(), lon = pin.lng, lat = pin.lat, R = state.radius;
    var cty = current.cty, meta = META[cty.code], ps = current.codes.map(function (c) { return packs[c]; });
    var hasCat = ps.some(function (k) { return k.cats.length > 0; });
    var scope = hasCat && meta.has_cat ? state.scope : 'all';
    var covered = netCovered(pin), wantRoad = net.pref === 'road' && covered && !!snet();
    var reason = syncModeUI(covered, wantRoad ? 'road' : 'line');
    function finish(res, mode, why) {
      if (mode === 'line') { clearSegs(); net.last = null; } styleCircle(mode === 'road');
      var qms = performance.now() - t0;
      setDistText(mode, why); renderResult(res, meta, scope, mode); lastRes = res; setPtState(res, lon, lat, R, scope); pointsLayer._redraw(); if (bld.data.length) { computeAmber(); bld.layer.schedule(); }
      var ms = performance.now() - t0;
      statsT.n++; statsT.sum += ms; statsT.max = Math.max(statsT.max, ms); statsT.qsum += qms; statsT.qmax = Math.max(statsT.qmax, qms);
      window.__lastQueryMs = ms; window.__lastMode = mode; renderLegend();
    }
    function lineRes() { return GT.query(ps, lon, lat, R, scope, 100000); }
    if (!wantRoad) { finish(lineRes(), 'line', reason); return; }
    var n = snet(), pr;
    setTimeout(function () { if (token === net.token && !net.done[token]) { $('netNote').textContent = '路網載入中…'; } }, 150);
    try { pr = Promise.resolve(n.query(lon, lat, R)); } catch (e) { pr = Promise.reject(e); }
    pr.then(function (nr) {
      net.done[token] = 1; if (token !== net.token) return;                     // 丟棄過期的結果
      if (!nr || !nr.ok) {
        var why = nr && nr.snap && (nr.snap.dist || nr.snap.distM) > 80 ? NET_REASON.far : (nr && NET_REASON[nr.reason]) || '沿道路計算失敗，改以直線距離計算' + (nr && nr.reason ? '（' + nr.reason + '）' : '') + '。';
        finish(lineRes(), 'line', why); return;
      }
      drawSegs(nr.segs); net.last = nr;
      var useDist = typeof nr.distTo === 'function';
      var fn = function (lo, la) {
        if (useDist) { var r = nr.distTo(lo, la, 100); if (!r || !r.ok) return -2; return r.d <= R ? r.d : -1; }
        var q = nr.reach(lo, la, NET_TOL); return q && (q.ok || q.within) ? 0 : -1;       // 舊版模組備援
      };
      var rr = GT.query(ps, lon, lat, R, scope, 100000, fn);
      finish(rr, 'road', rr.skipped > 0 ? '另有 ' + fmt(rr.skipped) + ' 處設施離道路超過 100 公尺，未納入。' : '');
    }, function () { net.done[token] = 1; if (token === net.token) finish(lineRes(), 'line', '沿道路計算失敗，改以直線距離計算。'); });
  }
  var lastRes = null;
  function setText(id, txt, fade) { var e = $(id); if (e.textContent !== txt) { e.textContent = txt; if (fade && !sliding && !reduceMotion) { e.classList.remove('fade'); void e.offsetWidth; e.classList.add('fade'); } } }
  function renderNoData(cty) {
    current = null; lastRes = null; PT.on = false; if (pointsLayer) pointsLayer._redraw(); panel.classList.remove('is-empty');
    $('stEmpty').hidden = true; $('stResult').hidden = true; $('stNoData').hidden = false;
    var nm = cty ? cty.name : null;
    clearSegs(); $('villBox').hidden = true; $('routeBox').hidden = true;
    $('noDataText').textContent = nm ? (MISSING[nm] && MISSING[nm].kind === 'manual' ? nm + MANUAL_TXT + '。' : nm + NODATA_TXT + '。') : '此位置不在縣市範圍內，沒有可用的點位資料。';
    $('peek').textContent = '此處尚無資料';
    if (mq.matches) setSheet('mid');
    if (!$('more').open) { /* 保持收合 */ }
  }
  var SIZE_TXT = ['小型', '中型', '大型'];
  function setVal(id, txt, unit) { var e = $(id), t = txt + (unit ? '\u0001' + unit : ''); if (e.dataset.v === t) return; e.dataset.v = t; e.textContent = ''; e.appendChild(document.createTextNode(txt)); if (unit) e.appendChild(el('span', 'u', unit)); }
  function calcInfo(res, scope, mode) {
    var r = state.radius, pop = res.pop, cap = res.cap, sizes = [0, 0, 0];
    res.all.forEach(function (h) { sizes[GT.sizeClass(h.k.cap[h.i])]++; });
    return { n: res.n, cap: cap, pop: pop, ratio: pop >= 50 ? cap / pop : null, gap: Math.max(0, pop - cap), sizes: sizes, nearest: res.nearest, mode: mode, r: r, scope: scope };
  }
  function renderCalc(ci) {
    $('calcCfg').textContent = nb((ci.mode === 'road' ? '沿道路 ' : '直線 ') + ci.r + ' 公尺' + (ci.scope === 'pub' ? '，僅公有及供公眾使用' : ''));
    setVal('rN', fmt(ci.n), NB + '處'); setVal('rCap', fmt(ci.cap), NB + '人'); setVal('rPop', fmt(ci.pop), NB + '人');
    if (ci.ratio == null) setVal('rRatio', '不計算'); else setVal('rRatio', fmtRatio(ci.ratio), NB + '倍');
    if (ci.gap > 0) setVal('rGap', fmt(ci.gap), NB + '人'); else setVal('rGap', '無');
    setVal('rSize', '小型 ' + ci.sizes[0] + NB + '處、中型 ' + ci.sizes[1] + NB + '處、大型 ' + ci.sizes[2] + NB + '處');
    setVal('rNear', ci.nearest == null ? '無' : (ci.mode === 'road' ? '沿道路 ' + fmt(ci.nearest) + NB + '公尺，' + walkTxt(ci.nearest) : '直線 ' + fmt(ci.nearest) + NB + '公尺'));
    $('rSize').title = '依指引：小型未滿 150 人、中型 150 至 1,000 人、大型超過 1,000 人';
  }
  // ---------- 所在村里的分析結果（臺北市，取自書面報告） ----------
  var vill = { fc: null, loading: false };
  window.__registerVill = function (code, fc) { vill.fc = fc.features.map(function (f) { var xs = [], ys = [], g = f.geometry, ps = g.type === 'Polygon' ? [g.coordinates] : g.coordinates; ps.forEach(function (p) { p[0].forEach(function (c) { xs.push(c[0]); ys.push(c[1]); }); }); f._bb = [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)]; return f; }); };
  function villAt(lon, lat) {
    if (!vill.fc) return null;
    for (var i = 0; i < vill.fc.length; i++) { var f = vill.fc[i], b = f._bb; if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue; if (GT.pointInGeom(f.geometry, lon, lat)) return f.properties; }
    return null;
  }
  function renderVill(meta) {
    var box = $('villBox');
    if (!meta.has_gap) { box.hidden = true; return; }
    if (!vill.fc) {
      if (!vill.loading) { vill.loading = true; loadScript('data/taipei_vill.js').then(function () { vill.loading = false; if (pin && current) renderVill(META[current.cty.code]); }, function () { vill.loading = false; }); }
      box.hidden = true; return;
    }
    var v = pin && villAt(pin.lng, pin.lat);
    if (!v) { box.hidden = true; return; }
    box.hidden = false;
    setVal('vName', v.t + v.n); setVal('vRatio', v.r == null ? '無資料' : v.r.toFixed(3), v.r == null ? '' : NB + '倍'); setVal('vPop', fmt(v.p), NB + '人');
    setVal('vFac', fmt(v.N) + NB + '處，可容納 ' + fmt(v.c) + NB + '人'); setVal('vGap', fmt(v.g), NB + '人');
  }
  function renderResult(res, meta, scope, mode) {
    panel.classList.remove('is-empty');
    $('stEmpty').hidden = true; $('stNoData').hidden = true; $('stResult').hidden = false;
    var r = state.radius, n = res.n, cap = res.cap, pop = res.pop, ratio = pop > 0 ? cap / pop : null, few = pop < 50;
    var cls, tag, sent, lead = mode === 'road' ? '沿道路步行 ' + r + ' 公尺內' : '直線 ' + r + ' 公尺內';
    var capOnly = lead + '有 ' + fmt(n) + ' 處設施，可容納 ' + fmt(cap) + ' 人';
    if (n === 0) { cls = 'bad'; tag = '範圍內沒有設施'; sent = lead + '沒有登記的防空避難設施，' + (pop === 0 ? '範圍內也沒有人口資料點。' : '範圍內人口約 ' + fmt(pop) + ' 人。'); }
    else if (pop === 0) { cls = 'na'; tag = '此處無人口資料'; sent = capOnly + '；範圍內沒有人口資料點，無法計算容量與人口之比。'; }
    else if (few) { cls = 'na'; tag = '範圍內人口資料點過少'; sent = capOnly + '；範圍內的人口資料點過少（約 ' + fmt(pop) + ' 人），不計算容量與人口之比。'; }
    else if (ratio >= 1) { cls = 'ok'; tag = '容量足夠'; sent = capOnly + '，約為範圍內人口 ' + fmt(pop) + ' 人的 ' + fmtRatio(ratio) + ' 倍。'; }
    else { cls = 'bad'; tag = '容量不足'; sent = capOnly + '，僅為範圍內人口 ' + fmt(pop) + ' 人的 ' + fmtRatio(ratio) + ' 倍，缺口約 ' + fmt(pop - cap) + ' 人。'; }
    if (scope === 'pub') sent = '（僅計公有及供公眾使用建築物）' + sent;
    var st = $('status'); st.className = 'status ' + cls; setText('statusTag', tag, true);
    setText('sentence', nb(sent), true);
    renderCalc(calcInfo(res, scope, mode));
    $('radiusOut').textContent = r + ' 公尺'; $('radius').setAttribute('aria-valuetext', r + ' 公尺');
    $('peek').textContent = tag + '｜' + r + ' 公尺內 ' + fmt(n) + ' 處，可容納 ' + fmt(cap) + ' 人';
    $('listHead').textContent = n === 0 ? '' : mode === 'road' ? '可步行到達的設施（' + fmt(n) + ' 處），依步行時間排序' : '範圍內設施（' + fmt(n) + ' 處），依直線距離排序';
    renderList(res, mode);
    renderVill(meta);
    srcMeta = meta; srcMode = mode; renderSource();
    $('sub').textContent = meta.name + '｜' + (!meta.year || meta.year === '未註明' ? '資料年度未註明' : meta.year + '公告點位清單');
    syncMore(meta); syncBldUI();
  }

  // ---------- 路線規劃式呈現 ----------
  var route = { sel: null, items: {}, cache: {}, group: null, mode: 'line', segsOn: true, ext: null, extToken: 0 };
  var pinDragging = false;
  function keyOf(k, i) { return k.code + ':' + i; }
  function walkTxt(d) { var sec = d / 1.2; return sec < 60 ? '不到 1 分鐘' : '約 ' + Math.ceil(sec / 60) + ' 分鐘'; }
  function clearRouteLayers() { if (route.group) { map.removeLayer(route.group); route.group = null; } route.dest = null; }
  // 目的地標籤：錨定在設施座標，預設放右側；右側放不下（超出可見區或被面板遮住）改左、上、下
  function placeDestTip() {
    var d = route.dest, tt = d && d.getTooltip(); if (!tt || !map.hasLayer(d)) return;
    var el0 = tt.getElement(), w = el0 ? el0.offsetWidth : 200, h = el0 ? el0.offsetHeight : 24, pt = map.latLngToContainerPoint(d.getLatLng()), v = visibleRect(), m = 8, r = 12;
    var dir = 'right', off = [r, 0];
    if (pt.x + r + w > v.x1 - m) {
      if (pt.x - r - w >= v.x0 + m) { dir = 'left'; off = [-r, 0]; }
      else if (pt.y - r - h >= v.y0 + m) { dir = 'top'; off = [0, -r]; }
      else { dir = 'bottom'; off = [0, r]; }
    }
    tt.options.direction = dir; tt.options.offset = L.point(off[0], off[1]);
    tt.setLatLng(d.getLatLng()); if (tt.update) tt.update();
  }
  map.on('move zoom zoomend moveend resize', function () { placeDestTip(); });
  window.addEventListener('resize', function () { placeDestTip(); });
  if (window.ResizeObserver) new ResizeObserver(function () { placeDestTip(); }).observe(panel);
  function llOf(a) { return a.map(function (c) { return [c[1], c[0]]; }); }
  function getH(key) { if (route.ext && route.ext.key === key) return { k: route.ext.k, i: route.ext.i, d: route.ext.found ? route.ext.d : route.ext.s, s: route.ext.s, ext: true }; return route.items[key]; }
  function labelTxt(h, roadFound) { return roadFound ? '步行' + walkTxt(h.d) + '｜沿道路 ' + fmt(h.d) + NB + '公尺' : '直線估算 ' + walkTxt(h.d) + '｜直線 ' + fmt(h.d) + NB + '公尺'; }
  var ROUTE_BLUE = '#1F5FD0';   // 步行路線專用藍色（介面色彩唯一例外）；對白色底襯對比約 5.8:1
  function drawRoute(key, preview) {
    clearRouteLayers(); var h = getH(key); if (!h || !pin) return;
    var k = h.k, i = h.i, fla = k.lat[i] / 1e5, flo = k.lon[i] / 1e5, g = L.layerGroup(), opt = { interactive: false, renderer: svgM };
    var pth = null, roadOk = false;
    if (h.ext) { pth = route.ext.found ? route.ext.path : null; roadOk = !!pth; }
    else if (route.mode === 'road' && net.last && typeof net.last.pathTo === 'function') { pth = route.cache[key] || (route.cache[key] = net.last.pathTo(flo, fla, 100)); if (!pth || !pth.ok) return; roadOk = true; }
    if (roadOk) {
      var w = preview ? 4 : 5;
      g.addLayer(L.polyline(llOf(pth.line), L.extend({ color: '#FFFFFF', weight: preview ? 7 : 9, opacity: 1, lineCap: 'round', lineJoin: 'round' }, opt)));
      g.addLayer(L.polyline(llOf(pth.line), L.extend({ color: ROUTE_BLUE, weight: w, opacity: preview ? 0.6 : 1, lineCap: 'round', lineJoin: 'round', dashArray: '0.1 ' + (w * 2.2) }, opt)));
      [pth.from, pth.to].forEach(function (sg) { if (sg && sg.length > 1) g.addLayer(L.polyline(llOf(sg), L.extend({ color: ROUTE_BLUE, weight: 2, opacity: 1, dashArray: '4 4' }, opt))); });
    } else {
      g.addLayer(L.polyline([pin, [fla, flo]], L.extend({ color: '#1C1B19', weight: 1.5, opacity: 1 }, opt)));
    }
    var dest = L.circleMarker([fla, flo], L.extend({ radius: 9, color: '#1C1B19', weight: 3, fillColor: '#F2B705', fillOpacity: 1 }, opt));
    var tip = el('span'), nm = k.name[i] || k.addr[i] || '設施';
    tip.appendChild(el('span', 'dt-name', nm.length > 14 ? nm.slice(0, 14) + '…' : nm)); tip.appendChild(el('span', 'dt-time', nb(labelTxt(h, roadOk))));
    dest.bindTooltip(tip, { permanent: true, direction: 'right', offset: [12, 0], className: 'dest-tip', interactive: false });
    g.addLayer(dest); g.addTo(map); route.group = g; route.dest = dest; placeDestTip();
  }
  function straightM(k, i) { var sc = GT.scales(pin.lat); return Math.hypot((k.lon[i] / 1e5 - pin.lng) * sc.mlon, (k.lat[i] / 1e5 - pin.lat) * sc.mlat); }
  function selectExternal(k, i) {
    var key = keyOf(k, i), s0 = straightM(k, i), tok = ++route.extToken;
    route.ext = { key: key, k: k, i: i, s: s0, mode: route.mode, found: false, d: null, path: null, pending: route.mode === 'road' };
    route.sel = key;
    function done() { if (tok !== route.extToken || !route.ext) return; route.ext.pending = false; renderList(lastRes, route.mode); selectRoute(key, true); }
    var n = snet();
    if (route.mode !== 'road' || !n || !netCovered(pin)) { route.ext.pending = false; route.ext.mode = 'line'; renderList(lastRes, route.mode); selectRoute(key, true); return; }
    renderList(lastRes, route.mode); selectRoute(key, false);
    if (s0 > 3000) { done(); return; }
    var R2 = Math.min(3000, Math.max(state.radius, s0 * 2.5)), pr;
    try { pr = Promise.resolve(n.query(pin.lng, pin.lat, R2)); } catch (e) { pr = Promise.reject(e); }
    pr.then(function (nr) {
      if (tok !== route.extToken || !route.ext) return;
      if (nr && nr.ok && typeof nr.pathTo === 'function') { var p = nr.pathTo(k.lon[i] / 1e5, k.lat[i] / 1e5, 100); if (p && p.ok) { route.ext.found = true; route.ext.d = p.d; route.ext.path = p; } }
      done();
    }, function () { done(); });
  }
  // 點選設施（地圖或鍵盤）：已指定位置時規劃路線；未指定位置時顯示資訊卡
  function handleFacility(k, i) {
    var key = keyOf(k, i);
    if (!pin || !current) { showFacilityCard(k, i); return; }
    map.closePopup();
    if (route.items[key]) {
      route.ext = null; route.extToken++;
      if (!itemBtn.has(key)) { listAll = true; renderList(lastRes, route.mode); }
      selectRoute(key, true); var b = itemBtn.get(key); if (b) b.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
      return;
    }
    selectExternal(k, i);
  }
  var pendingDest = null;
  // 鍵盤可聚焦的設施點（只含目前半徑內最近的 40 處；Tab 走訪、Enter 選取）
  var proxyBox = el('div', 'fac-proxies'); proxyBox.setAttribute('role', 'group'); proxyBox.setAttribute('aria-label', '目前半徑內的設施（按 Enter 規劃路線）'); map.getContainer().appendChild(proxyBox);
  var proxyRaf = 0;
  function updateProxies() {
    if (proxyRaf) return;
    proxyRaf = requestAnimationFrame(function () {
      proxyRaf = 0; proxyBox.textContent = '';
      if (!pin || !current || !state.points || map.getZoom() < POINT_MIN_ZOOM) return;
      var n = 0;
      Object.keys(route.items).forEach(function (key) {
        if (n >= 40) return; var h = route.items[key], p = map.latLngToContainerPoint([h.k.lat[h.i] / 1e5, h.k.lon[h.i] / 1e5]), sz = map.getSize();
        if (p.x < 0 || p.y < 0 || p.x > sz.x || p.y > sz.y) return; n++;
        var b = el('button', 'fac-proxy'); b.type = 'button'; b.style.left = p.x + 'px'; b.style.top = p.y + 'px'; b.setAttribute('aria-label', (h.k.name[h.i] || h.k.addr[h.i] || '設施') + '，可容納 ' + fmt(h.k.cap[h.i]) + ' 人');
        b.addEventListener('click', function () { handleFacility(h.k, h.i); }); b.addEventListener('focus', function () { highlight(h.k, h.i); }); b.addEventListener('blur', clearHi);
        proxyBox.appendChild(b);
      });
    });
  }
  map.on('moveend zoomend', updateProxies);
  function showFacilityCard(k, i) {
    var ll = L.latLng(k.lat[i] / 1e5, k.lon[i] / 1e5), d = el('div', 'fac-card'); d.appendChild(el('div', 'p-name', k.name[i] || '（未提供名稱）')); var dl = el('dl');
    var rows = [['地址', k.addr[i] || '未提供']]; if (META[k.code].show_cat) rows.push(['類別', catText(k, i) || '未分類']);
    rows.push(['規模', SIZE_TXT[GT.sizeClass(k.cap[i])]], ['地下樓層', k.fl[i] || '未提供'], ['可容納人數', fmt(k.cap[i]) + NB + '人']);
    rows.forEach(function (p) { dl.appendChild(el('dt', null, p[0])); dl.appendChild(el('dd', null, p[1])); }); d.appendChild(dl);
    var b = el('button', 'btn btn-primary', '從我的位置規劃路線'); b.type = 'button'; b.addEventListener('click', function () { pendingDest = [k, i]; map.closePopup(); locate(); }); d.appendChild(b);
    d.appendChild(el('p', 'note', '或先在地圖上點選出發位置'));
    highlight(k, i); L.popup({ offset: [0, -8], autoPanPadding: [16, 16], closeOnClick: true, className: 'fac-pop' }).setLatLng(ll).setContent(d).openOn(map);
  }
  function fitRoute() {
    var h = getH(route.sel); if (!pin || !h) return;
    var k = h.k, i = h.i, pts = [pin, L.latLng(k.lat[i] / 1e5, k.lon[i] / 1e5)], pth = h.ext ? (route.ext.found ? route.ext.path : null) : route.cache[route.sel];
    if ((h.ext || route.mode === 'road') && pth && pth.ok) pth.line.forEach(function (c) { pts.push(L.latLng(c[1], c[0])); });
    var v = visibleRect(), size = map.getSize(), o = { paddingTopLeft: [v.x0 + 28, 28], paddingBottomRight: [28, size.y - v.y1 + 28], maxZoom: 18 };
    move.self = true; move.user = false;
    if (reduceMotion || window.__instant) { o.animate = false; map.fitBounds(L.latLngBounds(pts), o); } else { o.duration = 0.35; map.flyToBounds(L.latLngBounds(pts), o); }
  }
  function renderDetail(key) {
    Array.prototype.forEach.call(document.querySelectorAll('.route-detail'), function (d) { d.remove(); });
    var h = getH(key), b = itemBtn.get(key); if (!h || !b) return;
    var k = h.k, i = h.i, d = el('div', 'route-detail');
    if (k.addr[i]) d.appendChild(el('p', null, '地址：' + k.addr[i]));
    if (k.fl[i]) d.appendChild(el('p', null, '地下樓層：' + k.fl[i]));
    var a = el('a', 'btn btn-sm', '在外部地圖開啟步行導航');
    a.href = 'https://www.google.com/maps/dir/?api=1&origin=' + pin.lat.toFixed(6) + ',' + pin.lng.toFixed(6) + '&destination=' + (k.lat[i] / 1e5).toFixed(5) + ',' + (k.lon[i] / 1e5).toFixed(5) + '&travelmode=walking';
    a.target = '_blank'; a.rel = 'noopener noreferrer'; a.id = 'navLink'; d.appendChild(a);
    d.appendChild(el('p', 'note', '將把所選位置與設施座標傳送給外部地圖服務。'));
    b.parentNode.appendChild(d);
  }
  function renderRouteBox() {
    var box = $('routeBox'), h = route.sel && getH(route.sel);
    if (!h || !pin) { box.hidden = true; return; }
    box.hidden = false;
    var k = h.k, i = h.i, ext = h.ext, found = ext ? route.ext.found : route.mode === 'road', pend = ext && route.ext.pending;
    var s = h.s, d = h.d;
    function row(id, show, txt) { $(id).hidden = !show; $(id).previousElementSibling.hidden = !show; if (show) setVal(id, txt); }
    setVal('rbName', k.name[i] || k.addr[i] || '（未提供名稱）');
    if (pend) { row('rbTime', true, '路線計算中…'); row('rbLen', false); row('rbLine', true, fmt(s) + NB + '公尺'); row('rbFactor', false); $('rbMsg').hidden = true; return; }
    if (ext && route.mode === 'road' && !found) { row('rbTime', true, '直線估算 ' + walkTxt(s)); row('rbLen', false); row('rbLine', true, fmt(s) + NB + '公尺'); row('rbFactor', false); $('rbMsg').hidden = false; $('rbMsg').textContent = '找不到沿道路到達這處設施的路線'; return; }
    $('rbMsg').hidden = true;
    if (found) { row('rbTime', true, walkTxt(d)); row('rbLen', true, fmt(d) + NB + '公尺'); row('rbLine', true, fmt(s) + NB + '公尺'); row('rbFactor', true, s > 0 ? (d / s).toFixed(1) : '—'); }
    else { row('rbTime', true, '直線估算 ' + walkTxt(s)); row('rbLen', false); row('rbLine', true, fmt(s) + NB + '公尺'); row('rbFactor', false); }
  }
  function selectRoute(key, user) {
    if (!getH(key)) return; route.sel = key;
    itemBtn.forEach(function (b, k2) { b.parentNode.classList.toggle('sel', k2 === key); if (k2 === key) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    renderDetail(key); drawRoute(key, false); renderRouteBox(); if (bld.layer) bld.layer.schedule();
    if (user) fitRoute();
  }
  function syncRoute(res, mode) {
    var prev = route.sel, prevMode = route.mode; route.items = {}; route.cache = {}; route.mode = mode;
    if (mode !== prevMode) { if (route.ext && route.ext.mode !== mode) route.ext = null; if (mode === 'line' && !(route.ext && route.sel === route.ext.key)) route.sel = prev = null; }
    res.list.forEach(function (h) { route.items[keyOf(h.k, h.i)] = h; });
    if (route.ext && route.items[route.ext.key]) { if (route.sel === route.ext.key) prev = route.sel; route.ext = null; }
    var keys = res.list.map(function (h) { return keyOf(h.k, h.i); });
    var extSel = route.ext && route.sel === route.ext.key;
    if (mode === 'road') { if (!extSel && (!route.sel || !route.items[route.sel])) route.sel = keys[0] || null; }
    else if (!extSel && route.sel && !route.items[route.sel]) route.sel = null;
    if (route.sel) { selectRoute(route.sel, false); if (mode === 'road' && route.sel !== prev && !move.user && !pinDragging) fitRoute(); }
    else { clearRouteLayers(); renderRouteBox(); if (bld.layer) bld.layer.schedule(); }
  }

  // ---------- 立體建物（SBld，功能偵測；沒有模組或該處沒有資料就維持平面） ----------
  var bld = { on: !(reduceMotion || (navigator.deviceMemory && navigator.deviceMemory <= 2)), data: [], amber: {}, token: 0, layer: null };
  var BLD_MAX = 1500, BLD_PX17 = 14 / 30, BLD_DIR = [0.45, -0.893];   // 30 公尺高在第 17 級約位移 14 像素，往畫面上方偏右
  var BLD_COL = { wall: '#CFC9BC', shade: '#BDB6A8', roof: '#EFEBE2', line: '#8F897C', amber: '#F2B705' };
  function sbld() { var m = window.SBld; return m && typeof m.load === 'function' ? m : null; }
  function bldProject(b, z) {
    var f = (b.h || 0) * BLD_PX17 * Math.pow(2, z - 17), dx = BLD_DIR[0] * f, dy = BLD_DIR[1] * f, base = [], roof = [], cy = 0, i;
    for (i = 0; i < b.ring.length; i++) { var p = map.latLngToContainerPoint([b.ring[i][1], b.ring[i][0]]); base.push([p.x, p.y]); roof.push([p.x + dx, p.y + dy]); cy += p.y; }
    return { b: b, base: base, roof: roof, cy: cy / b.ring.length };
  }
  function bldOrder(items) { return items.slice().sort(function (a, c) { return a.cy - c.cy; }); }      // 由遠（畫面上方）到近
  var BldLayer = L.Layer.extend({
    onAdd: function (m) {
      this._c = L.DomUtil.create('canvas', 'leaflet-zoom-hide'); this._c.style.opacity = '0.9'; this._c.setAttribute('aria-hidden', 'true');
      m.getPane('bld').appendChild(this._c); m.on('move zoomend resize', this.schedule, this); this.schedule();
    },
    onRemove: function (m) { m.off('move zoomend resize', this.schedule, this); L.DomUtil.remove(this._c); },
    schedule: function () { var self = this; if (self._raf) return; self._raf = requestAnimationFrame(function () { self._raf = 0; self.draw(); }); },
    draw: function () {
      var m = this._map; if (!m) return;
      var c = this._c, size = m.getSize(), dpr = window.devicePixelRatio || 1;
      L.DomUtil.setPosition(c, m.containerPointToLayerPoint([0, 0]));
      c.width = size.x * dpr; c.height = size.y * dpr; c.style.width = size.x + 'px'; c.style.height = size.y + 'px';
      var g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, size.x, size.y);
      var z = m.getZoom(); if (!bld.on || !pin || z < 16 || !bld.data.length) return;
      var items = [], i, pad = 160;
      for (i = 0; i < bld.data.length; i++) {
        var it = bldProject(bld.data[i], z), minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
        for (var k = 0; k < it.base.length; k++) { var q = it.base[k], r = it.roof[k]; minx = Math.min(minx, q[0]); maxx = Math.max(maxx, r[0]); miny = Math.min(miny, r[1]); maxy = Math.max(maxy, q[1]); }
        if (maxx < -pad || minx > size.x + pad || maxy < -pad || miny > size.y + pad) continue;
        items.push(it);
      }
      items = bldOrder(items); g.lineJoin = 'round'; g.lineWidth = 0.5; g.strokeStyle = BLD_COL.line;
      items.forEach(function (it) {
        var n = it.base.length, A = 0, j;
        for (j = 0; j < n; j++) { var a = it.base[j], b2 = it.base[(j + 1) % n]; A += a[0] * b2[1] - b2[0] * a[1]; }
        for (j = 0; j < n; j++) {
          var p0 = it.base[j], p1 = it.base[(j + 1) % n], ex = p1[0] - p0[0], ey = p1[1] - p0[1], len = Math.hypot(ex, ey); if (!len) continue;
          var nx = A > 0 ? ey / len : -ey / len, ny = A > 0 ? -ex / len : ex / len;
          if (nx * -BLD_DIR[0] + ny * -BLD_DIR[1] <= 0) continue;            // 只畫朝向觀看方向的牆面
          g.beginPath(); g.moveTo(p0[0], p0[1]); g.lineTo(p1[0], p1[1]); g.lineTo(it.roof[(j + 1) % n][0], it.roof[(j + 1) % n][1]); g.lineTo(it.roof[j][0], it.roof[j][1]); g.closePath();
          g.fillStyle = (nx * 0.2 + ny * 0.98) > 0.3 ? BLD_COL.wall : BLD_COL.shade; g.fill(); g.stroke();
        }
        g.beginPath(); g.moveTo(it.roof[0][0], it.roof[0][1]); for (j = 1; j < n; j++) g.lineTo(it.roof[j][0], it.roof[j][1]); g.closePath();
        g.fillStyle = bld.amber[it.b._k] ? BLD_COL.amber : BLD_COL.roof; g.fill(); g.stroke();
        if (route.sel && bld.facB && bld.facB[route.sel] === it.b._k) { g.lineWidth = 2; g.strokeStyle = '#1C1B19'; g.stroke(); g.lineWidth = 0.5; g.strokeStyle = BLD_COL.line; }
      });
    }
  });
  bld.layer = new BldLayer().addTo(map);
  // 內含可達設施的建物：設施點落在輪廓內；沒有落在任何輪廓內時，歸入 8 公尺內輪廓邊緣最近的一棟
  var BLD_TOL = 8;
  function segDistM(px, py, ax, ay, bx, by) { var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0; return Math.hypot(px - ax - t * dx, py - ay - t * dy); }
  function computeAmber() {
    bld.amber = {}; bld.facB = {}; bld.tolN = 0; var hits = lastRes && lastRes.all; if (!hits || !bld.data.length) return;
    var inside = {}, viaTol = {};
    for (var h = 0; h < hits.length; h++) {
      var k = hits[h].k, i = hits[h].i, lo = k.lon[i] / 1e5, la = k.lat[i] / 1e5, hit = false, b, d, bb;
      for (b = 0; b < bld.data.length; b++) {
        d = bld.data[b]; bb = d._bb; if (lo < bb[0] || lo > bb[2] || la < bb[1] || la > bb[3]) continue;
        if (GT.pointInGeom({ type: 'Polygon', coordinates: [d.ring] }, lo, la)) { inside[d._k] = true; bld.facB[keyOf(k, i)] = d._k; hit = true; break; }
      }
      if (hit) continue;
      var sc = GT.scales(la), best = BLD_TOL, bk = null, pad = 1.2 * BLD_TOL;
      for (b = 0; b < bld.data.length; b++) {
        d = bld.data[b]; bb = d._bb;
        if (lo < bb[0] - pad / sc.mlon || lo > bb[2] + pad / sc.mlon || la < bb[1] - pad / sc.mlat || la > bb[3] + pad / sc.mlat) continue;
        for (var j = 0, n = d.ring.length; j < n; j++) {
          var a = d.ring[j], c = d.ring[(j + 1) % n];
          var dm = segDistM(0, 0, (a[0] - lo) * sc.mlon, (a[1] - la) * sc.mlat, (c[0] - lo) * sc.mlon, (c[1] - la) * sc.mlat);
          if (dm < best) { best = dm; bk = d._k; }
        }
      }
      if (bk != null) { viaTol[bk] = true; bld.facB[keyOf(k, i)] = bk; }
    }
    Object.keys(inside).forEach(function (x) { bld.amber[x] = true; });
    Object.keys(viaTol).forEach(function (x) { if (!bld.amber[x]) { bld.amber[x] = true; bld.tolN++; } });
  }
  function loadBuildings() {
    var m = sbld(); if (!m || !bld.on || !pin || map.getZoom() < 16) { return; }
    var t = ++bld.token, lon = pin.lng, lat = pin.lat, R = state.radius + 150;
    var pr; try { pr = Promise.resolve(m.load(lon, lat, R)); } catch (e) { pr = Promise.reject(e); }
    pr.then(function (res) {
      if (t !== bld.token) return;
      var arr = Array.isArray(res) ? res : (res && res.buildings) || [];
      if (res && res.covered === false) arr = [];
      var sc = GT.scales(lat);
      arr = arr.filter(function (b) { return b && b.ring && b.ring.length >= 3; }).map(function (b) {
        var xs = b.ring.map(function (p) { return p[0]; }), ys = b.ring.map(function (p) { return p[1]; });
        b._bb = [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
        b._d = Math.hypot(((b._bb[0] + b._bb[2]) / 2 - lon) * sc.mlon, ((b._bb[1] + b._bb[3]) / 2 - lat) * sc.mlat); return b;
      }).sort(function (a, c) { return a._d - c._d; }).slice(0, BLD_MAX);
      arr.forEach(function (b, i) { b._k = i; });
      bld.data = arr; computeAmber(); bld.layer.schedule(); renderSource();
    }, function () { if (t === bld.token) { bld.data = []; bld.layer.schedule(); } });
  }
  function afterPlace() { loadBuildings(); }
  function syncBldUI() {
    var m = sbld(); $('bldBox').hidden = !m; if (!m) return; $('chkBld').checked = bld.on;
    if (!bld.noted) { bld.noted = true; var inf = null; try { inf = m.info && m.info(); } catch (e) {} if (inf) { var bi = $('bldInfo'); bi.textContent = ' '; [inf.license, (inf.osm_date || inf.date) && '資料日期\u00A0' + (inf.osm_date || inf.date)].filter(Boolean).forEach(function (t, i) { if (i) bi.appendChild(document.createTextNode('，')); var sp = el('span', 'nw', t); bi.appendChild(sp); }); } }
  }
  $('chkBld').addEventListener('change', function (e) { bld.on = e.target.checked; if (bld.on) loadBuildings(); else { bld.token++; bld.data = []; } bld.layer.schedule(); renderSource(); });
  map.on('zoomend', function () { if (map.getZoom() >= 16 && !bld.data.length) loadBuildings(); });

  // ---------- 清單與地圖連動 ----------
  var itemBtn = new Map();
  var srcMeta = null, srcMode = 'line';
  var OSM_URL = 'https://www.openstreetmap.org/copyright';
  function renderSource() {
    var dl = $('source'); if (!srcMeta) return; dl.textContent = '';
    function row(label, build, plain) {
      var dd = el('dd'); build(dd); dd.title = plain; dl.appendChild(el('dt', null, label)); dl.appendChild(dd);
    }
    function link(txt, href) { var a = el('a', null, txt); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
    function tag(dd, t) { dd.appendChild(el('span', 'tag-s', t)); }
    var m = srcMeta, unk = !m.year || m.year === '未註明';
    row('設施資料', function (dd) {
      dd.appendChild(m.url ? link(m.name, m.url) : document.createTextNode(m.name));
      dd.appendChild(document.createTextNode(unk ? '' : '，' + fmtYM(m.year)));
      if (unk) tag(dd, '資料年度未註明'); if (m.old) tag(dd, '資料較舊');
    }, m.name + (unk ? '，資料年度未註明' : '，' + m.year) + (m.old ? '，資料較舊' : ''));
    if (m.updated) row('平臺更新', function (dd) { dd.textContent = m.updated; }, m.updated);
    if (m.pop_year) row('人口資料', function (dd) { dd.textContent = fmtYM(m.pop_year); }, m.pop_year);
    var d = osmDate();
    if (srcMode === 'road') row('道路資料', function (dd) { dd.appendChild(link('OpenStreetMap', OSM_URL)); dd.appendChild(document.createTextNode(d ? '，' + d : '')); }, 'OpenStreetMap' + (d ? '，' + d : ''));
    if (bld.on && bld.data.length) row('建物資料', function (dd) { dd.appendChild(link('OpenStreetMap', OSM_URL)); }, 'OpenStreetMap');
  }
  function osmDate() { var n = snet(), inf = null; try { inf = n && n.info && n.info(); } catch (e) {} return inf && (inf.osm_date || inf.osmDate) || ''; }
  var listAll = false;
  function renderList(res, mode) {
    var ul = $('flist'); ul.textContent = ''; itemBtn.clear(); lastFacilities = res.list;
    if (route.ext) { var xe = route.ext, xk = xe.k, xi = xe.i, xli = el('li', 'ext-row'), xb = el('button'); xb.type = 'button'; xb.dataset.key = xe.key;
      var xh = el('span', 'ext-head', '所選設施（超出 ' + state.radius + NB + '公尺步行範圍）'); var xl1 = el('span', 'fl-1'); xl1.appendChild(el('span', 'fl-name', xk.name[xi] || xk.addr[xi] || '（未提供名稱）'));
      var xtime = xe.pending ? '計算中…' : (xe.found ? walkTxt(xe.d) : '直線估算 ' + walkTxt(xe.s)); xl1.appendChild(el('span', 'fl-time', nb(xtime)));
      var xd = xe.pending ? '直線 ' + fmt(xe.s) + NB + '公尺' : (xe.found ? '沿道路 ' + fmt(xe.d) + NB + '公尺' : (xe.mode === 'road' ? '找不到沿道路到達這處設施的路線｜直線 ' : '直線 ') + fmt(xe.s) + NB + '公尺');
      var xl2 = el('span', 'fl-2', xd + '｜可容納 ' + fmt(xk.cap[xi]) + NB + '人｜' + SIZE_TXT[GT.sizeClass(xk.cap[xi])]); var xtag = el('span', 'tag-s', '不計入上方的計算結果');
      xb.appendChild(xh); xb.appendChild(xl1); xb.appendChild(xl2); xb.appendChild(xtag); xb.addEventListener('click', function () { selectRoute(xe.key, true); });
      xli.appendChild(xb); ul.appendChild(xli); itemBtn.set(xe.key, xb); }
    var cut = listAll && !sliding ? res.list.length : Math.min(10, res.list.length);
    var shown = res.list.slice(0, sliding && listAll ? 10 : cut);
    var allBtn = $('btnAll'); allBtn.hidden = res.list.length <= 10; allBtn.textContent = listAll ? '只顯示前 10 處' : '顯示全部 ' + fmt(res.list.length) + ' 處';
    shown.forEach(function (h) {
      var k = h.k, i = h.i, key = keyOf(k, i), li = el('li'), b = el('button'); b.type = 'button'; b.dataset.key = key;
      var nm = k.name[i] || k.addr[i] || '（未提供名稱）', catTxt = catText(k, i), capTxt = '可容納 ' + fmt(k.cap[i]) + NB + '人｜' + SIZE_TXT[GT.sizeClass(k.cap[i])];
      var l1 = el('span', 'fl-1'), l2;
      l1.appendChild(el('span', 'fl-name', nm));
      if (mode === 'road') { l1.appendChild(el('span', 'fl-time', nb(walkTxt(h.d)))); l2 = el('span', 'fl-2', '沿道路 ' + fmt(h.d) + NB + '公尺｜' + capTxt + (catTxt ? '｜' + catTxt : '')); }
      else { l1.appendChild(el('span', 'fl-dist', '直線 ' + fmt(h.d) + NB + '公尺')); l2 = el('span', 'fl-2', capTxt + (catTxt ? '｜' + catTxt : '')); }
      b.appendChild(l1); b.appendChild(l2); b.title = nm + (k.addr[i] ? '，' + k.addr[i] : '');
      function back() { if (route.sel) drawRoute(route.sel, false); else clearRouteLayers(); }
      b.addEventListener('mouseenter', function () { drawRoute(key, true); }); b.addEventListener('focus', function () { drawRoute(key, true); });
      b.addEventListener('mouseleave', back); b.addEventListener('blur', back);
      b.addEventListener('click', function () { selectRoute(key, true); });
      li.appendChild(b); ul.appendChild(li); itemBtn.set(key, b);
    });
    syncRoute(res, mode); updateProxies();
  }
  $('btnAll').addEventListener('click', function () { listAll = !listAll; if (current) doRender(); });
  // 下載清單（CSV）：純前端產生
  function csvText() {
    if (!lastRes || !current) return '';
    var meta = META[current.cty.code], road = route.mode === 'road', q = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var rows = [['名稱', '地址', '類別', '規模', '可容納人數', '直線距離（公尺）', '沿道路距離（公尺）', '步行分鐘']];
    lastRes.all.forEach(function (h) { var k = h.k, i = h.i; rows.push([k.name[i], k.addr[i], catText(k, i), SIZE_TXT[GT.sizeClass(k.cap[i])], k.cap[i], Math.round(h.s), road ? Math.round(h.d) : '', road ? Math.ceil(h.d / 1.2 / 60) : '']); });
    return '\ufeff' + rows.map(function (r) { return r.map(q).join(','); }).join('\r\n') + '\r\n';
  }
  $('btnCsv').addEventListener('click', function () {
    var t = csvText(); if (!t) return; var meta = META[current.cty.code];
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv;charset=utf-8' })); a.download = meta.name + '_' + (route.mode === 'road' ? '沿道路' : '直線') + state.radius + '公尺_避難設施.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });
  $('flist').addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var bs = Array.prototype.slice.call($('flist').querySelectorAll('li > button')), i = bs.indexOf(document.activeElement); if (i < 0) return;
    var n = bs[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) { e.preventDefault(); n.focus(); n.click(); }
  });
  function catText(k, i) { return META[k.code].show_cat && k.cat[i] >= 0 ? k.cats[k.cat[i]] : ''; }
  function markItem(k, i) {
    var key = keyOf(k, i); if (!route.items[key]) return; selectRoute(key, false);
    var b = itemBtn.get(key); if (b) b.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  function clearHi() { if (hiMark) { map.removeLayer(hiMark); hiMark = null; } }
  function highlight(k, i) {
    clearHi();
    hiMark = L.circleMarker([k.lat[i] / 1e5, k.lon[i] / 1e5], { radius: 11, color: '#1C1B19', weight: 4, fillColor: '#F2B705', fillOpacity: 0.9, renderer: svgM, interactive: false }).addTo(map);
  }
  function popupFor(k, i) {
    var d = el('div'); d.appendChild(el('div', 'p-name', k.name[i] || '（未提供名稱）')); var dl = el('dl');
    var rows = [['地址', k.addr[i] || '未提供']]; if (META[k.code].show_cat) rows.push(['類別', catText(k, i) || '未分類']); rows.push(['地下樓層', k.fl[i] || '未提供'], ['可容納人數', fmt(k.cap[i]) + ' 人']);
    rows.forEach(function (p) { dl.appendChild(el('dt', null, p[0])); dl.appendChild(el('dd', null, p[1])); }); d.appendChild(dl); return d;
  }
  function openFacility(k, i, pan) {
    var ll = L.latLng(k.lat[i] / 1e5, k.lon[i] / 1e5); highlight(k, i);
    if (pan) { var o = flyPad(); if (!map.getBounds().contains(ll)) { if (reduceMotion) map.setView(ll, Math.max(map.getZoom(), 16), { animate: false }); else map.flyTo(ll, Math.max(map.getZoom(), 16), { duration: 0.6 }); } }
    L.popup({ offset: [0, -8], autoPanPadding: [16, 16], closeOnClick: true }).setLatLng(ll).setContent(popupFor(k, i)).openOn(map);
  }
  map.on('popupclose', clearHi);

  // ---------- 地圖互動 ----------
  // 找出離點選位置最近的設施（可點擊範圍：桌機半徑 11 px、手機 14 px，即直徑至少 22／28 px）
  function facNear(ll, z) {
    var mpp = 156543.03 * Math.cos(ll.lat * Math.PI / 180) / Math.pow(2, z), th = (mq.matches ? 14 : 11) * mpp, sc = GT.scales(ll.lat), best = null, bd = Infinity;
    Object.keys(packs).forEach(function (code) {
      var k = packs[code], L1 = Math.round(ll.lng * 1e5), A1 = Math.round(ll.lat * 1e5), dl = Math.ceil(th / sc.mlon * 1e5), da = Math.ceil(th / sc.mlat * 1e5);
      for (var i = 0; i < k.n; i++) {
        var dx = k.lon[i] - L1; if (dx > dl || dx < -dl) continue; var dy = k.lat[i] - A1; if (dy > da || dy < -da) continue;
        var d = Math.pow(dx * sc.mlon / 1e5, 2) + Math.pow(dy * sc.mlat / 1e5, 2); if (d < th * th && d < bd) { bd = d; best = [k, i]; }
      }
    });
    return best;
  }
  var hoverRaf = 0;
  map.on('mousemove', function (e) {
    if (hoverRaf) return; var ll = e.latlng;
    hoverRaf = requestAnimationFrame(function () { hoverRaf = 0; var z = map.getZoom(); map.getContainer().style.cursor = state.points && z >= POINT_MIN_ZOOM && facNear(ll, z) ? 'pointer' : ''; });
  });
  map.on('click', function (e) {
    var z = map.getZoom();
    if (state.points && z >= POINT_MIN_ZOOM) { var best = facNear(e.latlng, z); if (best) { handleFacility(best[0], best[1]); return; } }
    var cty = countyAt(e.latlng.lng, e.latlng.lat);
    if (z < CTY_CLICK_ZOOM && cty && META[cty.code]) { flyCounty(cty.code); return; }
    setPin(e.latlng, { fly: z < 13 });
  });
  function flyCounty(code) {
    var b = META[code].bbox; loadCounty(code).catch(function () {});
    moveTo(L.latLngBounds([[b[1], b[0]], [b[3], b[2]]]), 14, false);
  }
  map.getContainer().addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target === map.getContainer()) setPin(map.getCenter(), { keep: true }); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (map._popup) { map.closePopup(); return; }
    if (pin) clearPin();
  });

  // ---------- 半徑滑桿 ----------
  var rad = $('radius');
  rad.addEventListener('input', function () {
    state.radius = +rad.value; sliding = true; if (circle) circle.setRadius(state.radius);
    $('radiusOut').textContent = state.radius + ' 公尺'; scheduleRender();
  });
  rad.addEventListener('change', function () { sliding = false; doRender(); loadBuildings(); });
  rad.addEventListener('pointerup', function () { sliding = false; });

  // ---------- 定位 ----------
  function locate() {
    var out = pin ? $('locMsg2') : $('locMsg'); [$('locMsg'), $('locMsg2')].forEach(function (m) { m.className = 'msg'; m.textContent = ''; });
    function fail(t) { out.textContent = t; out.className = 'msg err'; }
    if (!navigator.geolocation) { fail('這個瀏覽器不支援定位。請改在地圖上點一下。'); return; }
    out.textContent = '定位中…';
    navigator.geolocation.getCurrentPosition(function (p) {
      out.textContent = ''; setPin(L.latLng(p.coords.latitude, p.coords.longitude), { fly: true }).then(function () { if (pendingDest) { var pd = pendingDest; pendingDest = null; handleFacility(pd[0], pd[1]); } });
    }, function (err) {
      if (err.code === 1) fail('沒有取得定位權限。請在瀏覽器的網站設定中允許定位，或改在地圖上點一下。');
      else if (err.code === 3) fail('定位逾時。請確認裝置的定位功能已開啟，或改在地圖上點一下。');
      else fail('目前無法取得位置。若以本機檔案開啟網頁，部分瀏覽器不提供定位，請改在地圖上點一下。');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  }
  $('btnLocate').addEventListener('click', locate); $('btnLocate2').addEventListener('click', locate);
  $('btnClear').addEventListener('click', clearPin);

  // ---------- 輸入座標或地址 ----------
  // 座標在本機解析；地址先用已載入縣市的設施門牌比對（本機），比不到才送 OpenStreetMap Nominatim 查詢。
  // 已有查詢結果時輸入框預設收起（維持摘要與計算結果一屏可見），用過輸入查詢或按「輸入座標或地址」後才常駐
  var srch = { token: 0, idx: {}, own: false };
  function openSearch(focus) { panel.classList.add('srch-open'); if (focus) { $('scroll').scrollTop = 0; $('q').focus(); } }
  function sMsg(t, err) { var m = $('searchMsg'); m.textContent = t || ''; m.className = 'msg' + (err ? ' err' : ''); }
  function clearCands() { var ul = $('cands'); ul.textContent = ''; ul.hidden = true; }
  function goTo(lat, lon, msg) { clearCands(); sMsg(msg); srch.own = true; return setPin(L.latLng(lat, lon), { fly: true }); }
  function showCands(items, msg) {
    var ul = $('cands'); ul.textContent = '';
    items.forEach(function (it) {
      var li = el('li'), b = el('button', 'cand'); b.type = 'button'; b.appendChild(el('span', null, it.title)); if (it.sub) b.appendChild(el('small', null, it.sub));
      b.addEventListener('click', function () { goTo(it.lat, it.lon, it.msg); }); li.appendChild(b); ul.appendChild(li);
    });
    ul.hidden = false; sMsg(msg);
  }
  function coordMsg(c) {
    var pos = '緯度 ' + c.lat.toFixed(5) + '、經度 ' + c.lon.toFixed(5);
    return c.kind === 'twd97' ? '已把 TWD97 二度分帶座標（中央經線 121 度）換算成' + pos + '。' : '已定位到' + pos + '。';
  }
  var DRAG_TXT = '可拖曳圖釘修正。';
  function localMsg(r) {
    if (r.lane) return '設施清單裡沒有這條巷弄的門牌，先定位到巷口附近（' + r.head + ' ' + r.ref.join('、') + ' 號一帶），' + DRAG_TXT;
    if (r.kind === 'exact') return '這個門牌在設施清單裡' + (r.name ? '（' + r.name + '）' : '') + '，採用清單的座標。' + (r.wide ? '同一門牌的範圍較大，位置可能有落差，' + DRAG_TXT : '');
    if (r.kind === 'interp') return '設施清單裡沒有這個門牌，依' + r.head + ' ' + r.ref[0] + ' 號與 ' + r.ref[1] + ' 號的位置估計，可能有數十公尺誤差，' + DRAG_TXT;
    if (r.kind === 'road') return '只輸入了路名，先定位到' + r.head + ' ' + r.ref[0] + ' 號，' + DRAG_TXT;
    return '設施清單裡沒有這個門牌，先定位到' + r.head + ' ' + r.ref[0] + ' 號，位置可能有落差，' + DRAG_TXT;
  }
  function localSub(r) { return r.lane ? '巷口附近' : r.kind === 'exact' ? '設施清單有這個門牌' : r.kind === 'road' ? '路段上的一處' : '依鄰近門牌估計'; }
  // 地址要比對哪些縣市：文字開頭有縣市名就用它；沒有時用目前查詢位置的縣市，或地圖中心所在縣市
  function addrCounties(qn) {
    var hit = null; IDX.counties.forEach(function (m) { if (qn.indexOf(m.name.replace(/臺/g, '台')) === 0) hit = m; });
    if (hit) return [hit];
    var codes = current ? current.codes.slice() : [];
    if (!codes.length && map.getZoom() >= 11) { var ct = map.getCenter(), c = countyAt(ct.lng, ct.lat); if (c && META[c.code]) codes.push(c.code); }
    return codes.map(function (c) { return META[c]; });
  }
  function localFind(raw) {
    var ms = addrCounties(GT.normAddr(raw)); if (!ms.length) return Promise.resolve([]);
    return Promise.all(ms.map(function (m) {
      return loadCounty(m.code).then(function () {
        var ix = srch.idx[m.code] || (srch.idx[m.code] = new GT.AddrIndex(packs[m.code], m.name));
        return ix.find(GT.normAddr(raw, m.name)).map(function (r) { r.cname = m.name; return r; });
      }, function () { return []; });
    })).then(function (a) {
      var out = []; a.forEach(function (x) { out = out.concat(x); });
      var ex = out.filter(function (r) { return r.kind === 'exact' && !r.lane; }); return ex.length ? ex : out;
    });
  }
  function osmFetch(q) {
    var ctl = window.AbortController ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 9000);
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=tw&accept-language=zh-TW&limit=5&q=' + encodeURIComponent(q);
    return fetch(url, ctl ? { signal: ctl.signal } : undefined).then(function (r) { clearTimeout(to); if (!r.ok) throw new Error('http ' + r.status); return r.json(); }, function (e) { clearTimeout(to); throw e; });
  }
  function osmItems(list) {
    var seen = {}, out = [];
    (Array.isArray(list) ? list : []).forEach(function (r) {
      var lat = +r.lat, lon = +r.lon; if (!(lon >= 117.5 && lon <= 123.5 && lat >= 21 && lat <= 27)) return;
      var parts = String(r.display_name || '').split(/,\s*/), title = String(r.name || parts[0] || ''), cty = '', dist = '', road = '';
      parts.forEach(function (p) { if (/[市縣]$/.test(p)) cty = p; });
      parts.forEach(function (p) { if (!dist && p !== cty && /[區鄉鎮市]$/.test(p)) dist = p; if (!road && p !== title && /(路|街|大道)([一二三四五六七八九十]+段)?$/.test(p)) road = p; });
      var sub = cty + dist + road, key = title + '|' + sub; if (!title || seen[key]) return; seen[key] = 1;
      var sc = GT.scales(lat); if (out.some(function (o) { return o.title === title && Math.pow((o.lon - lon) * sc.mlon, 2) + Math.pow((o.lat - lat) * sc.mlat, 2) < 90000; })) return;   // 同名且相距不到 300 公尺視為同一處
      out.push({ title: title, sub: sub, lat: lat, lon: lon });
    });
    return out;
  }
  // 查不到門牌時，依序退到路段（去掉門牌號，再去掉巷弄）；每次查詢間隔 1.1 秒，符合 Nominatim 每秒至多一次的使用規範
  function osmSearch(raw, isAddr) {
    var t = raw.normalize('NFKC').replace(/\s+/g, ' ').trim(), vs = [t], i = 0;
    if (isAddr) {
      var a = t.replace(/\s*\d+(?:\s*[之-]\s*\d+)?\s*號.*$/, ''), b = a.replace(/\s*\d+\s*巷.*$/, '');
      [a, b].forEach(function (x) { if (x && vs.indexOf(x) < 0) vs.push(x); });
    }
    function step() {
      return osmFetch(vs[i]).then(function (list) {
        var items = osmItems(list);
        if (items.length || i >= vs.length - 1) return { items: items, level: i };
        i++; return new Promise(function (res) { setTimeout(res, 1100); }).then(step);
      });
    }
    return step();
  }
  function runSearch() {
    var raw = $('q').value.trim(), mine = ++srch.token; clearCands(); openSearch(false);
    if (!raw) { sMsg('請輸入座標或地址。', true); $('q').focus(); return; }
    var c = GT.parseCoord(raw);
    if (c) { if (c.outside) sMsg('這組座標不在臺灣範圍內，請確認緯度與經度。', true); else goTo(c.lat, c.lon, coordMsg(c)); return; }
    var isAddr = /\d\s*號|[路街]|大道|\d\s*[巷弄]/.test(raw.normalize('NFKC'));
    sMsg('查詢中…'); $('btnSearch').disabled = true;
    (isAddr ? localFind(raw) : Promise.resolve([])).then(function (found) {
      if (mine !== srch.token) return;
      if (found.length === 1) { goTo(found[0].lat, found[0].lon, localMsg(found[0])); return; }
      if (found.length > 1) {
        showCands(found.map(function (r) { return { title: r.cname + r.head + (r.kind === 'road' ? '' : ' ' + r.ref.join('、') + ' 號'), sub: localSub(r), lat: r.lat, lon: r.lon, msg: localMsg(r) }; }), '有幾個可能的位置，請選一個。');
        return;
      }
      return osmSearch(raw, isAddr).then(function (o) {
        if (mine !== srch.token) return;
        if (!o.items.length) { sMsg(isAddr ? '查不到這個地址。請加上縣市與行政區再試一次，或改在地圖上點選。' : '查不到這個地點。請換個寫法，或改在地圖上點選。', true); return; }
        var tail = o.level > 0 ? '查不到門牌，這是路段的位置，' + DRAG_TXT : '';
        o.items.forEach(function (it) { it.msg = '已定位到「' + it.title + '」' + (it.sub ? '（' + it.sub + '）' : '') + '，位置取自 OpenStreetMap。' + tail; });
        if (o.items.length === 1) goTo(o.items[0].lat, o.items[0].lon, o.items[0].msg);
        else showCands(o.items, (o.level > 0 ? '查不到門牌，以下是路段的位置。' : '') + '有幾個可能的位置，請選一個。');
      });
    }).catch(function () {
      if (mine === srch.token) sMsg('目前連不上 OpenStreetMap 的地點查詢服務。可以改輸入座標，或在地圖上點選。', true);
    }).then(function () { if (mine === srch.token) $('btnSearch').disabled = false; });
  }
  $('searchForm').addEventListener('submit', function (e) { e.preventDefault(); runSearch(); });
  $('btnSearchOpen').addEventListener('click', function () { openSearch(true); });
  $('q').addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); srch.token++; $('btnSearch').disabled = false; clearCands(); sMsg(''); } });

  // ---------- 更多 ----------
  function syncMore(meta) {
    $('fsScope').hidden = !meta.has_cat;
    $('gapBox').hidden = !IDX.counties.some(function (m) { return m.has_gap; });
    var ul = $('srcList'); ul.textContent = '';
    IDX.counties.forEach(function (m) {
      var li = el('li'); li.appendChild(document.createTextNode(m.name + '：' + (m.source || '') + '，' + yearTxt(m) + (m.updated ? '，平臺更新 ' + m.updated : '') + (m.old ? '（資料較舊）' : '') + (m.pop_year ? '，人口 ' + m.pop_year : '') + '。'));
      if (m.url) { li.appendChild(document.createTextNode(' ')); var a = el('a', null, '資料集網址'); a.href = m.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; li.appendChild(a); }
      ul.appendChild(li);
    });
    if (snet()) ul.appendChild(el('li', null, osmText()));
  }
  (function initMoreStatic() {
    var m = IDX.counties[0]; syncMore(m); $('fsScope').hidden = true;
    var any = IDX.counties.some(function (c) { return c.has_cat; }); void any;
  })();
  var rankBuilt = false;
  function buildRank() {
    if (rankBuilt) return; rankBuilt = true;
    var p = rankData['63000'] ? Promise.resolve() : loadScript('data/taipei_rank.js');
    p.then(function () {
      var tb = document.querySelector('#rank tbody'), hiV = null;
      rankData['63000'].features.forEach(function (f) {
        var pr = f.properties, tr = el('tr');
        [[pr.t, 0], [pr.n, 0], [fmt(pr.g), 1], [pr.r == null ? '無資料' : fmtRatio(pr.r), 1]].forEach(function (c) {
          var td = el('td'), b = el('button', 'rowbtn' + (c[1] ? ' num' : ''), c[0]); b.type = 'button'; b.title = pr.t + pr.n; td.appendChild(b); tr.appendChild(td);
          b.addEventListener('click', function () {
            Array.prototype.forEach.call(tb.children, function (x) { x.classList.remove('sel'); }); tr.classList.add('sel');
            if (hiV) map.removeLayer(hiV);
            hiV = L.geoJSON(f, { interactive: false, renderer: svgM, style: { color: '#1C1B19', weight: 3, fillColor: '#F2B705', fillOpacity: 0.12 } }).addTo(map);
            if (mq.matches) setSheet('peek');
            moveTo(hiV.getBounds(), 16, false);
          });
        });
        tb.appendChild(tr);
      });
    }, function () { rankBuilt = false; });
  }
  $('rankBox').hidden = !IDX.counties.some(function (m) { return m.has_gap; });
  $('more').addEventListener('toggle', function () { if ($('more').open) buildRank(); });

  $('btnCopy').addEventListener('click', function () {
    if (!pin) return;
    var h = '#q=' + pin.lat.toFixed(5) + ',' + pin.lng.toFixed(5) + ',' + state.radius; location.hash = h;
    var url = location.href.split('#')[0] + h, msg = $('copyMsg');
    function done(ok) { msg.textContent = ok ? '已複製連結。' : '已將位置寫入網址列，請自行複製網址。'; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(false); }); else done(false);
  });

  // ---------- 網址還原與測試掛鉤 ----------
  function fromHash() {
    var m = /q=([\d.]+),([\d.]+)(?:,(\d+))?(?:,z(\d+))?/.exec(location.hash); if (!m) return;
    var r = m[3] ? +m[3] : 200; if (r >= 100 && r <= 400 && r % 50 === 0) { state.radius = r; rad.value = r; }
    var pr = setPin(L.latLng(+m[1], +m[2]), { fly: true, instant: true });
    if (m[4]) pr.then(function () { map.setView([+m[1], +m[2]], +m[4], { animate: false }); });
  }
  window.__app = { placeDestTip: placeDestTip, destTip: function () { var d = route.dest; return d && d.getTooltip() ? { el: d.getTooltip().getElement(), pt: map.latLngToContainerPoint(d.getLatLng()) } : null; }, handleFacility: handleFacility, pinNow: function () { return pin; }, routeSel: function () { var h = route.sel && getH(route.sel); return h ? { key: route.sel, d: h.d, s: h.s, ext: !!h.ext, found: route.ext ? route.ext.found : null, pending: route.ext ? route.ext.pending : null } : null; }, csvText: csvText, route: { state: function () { return { sel: route.sel, mode: route.mode, hasRoute: !!route.group, nLines: route.group ? route.group.getLayers().filter(function (l) { return l instanceof L.Polyline; }).length : 0, nDotted: route.group ? route.group.getLayers().filter(function (l) { return l instanceof L.Polyline && l.options.dashArray && /^0\.1/.test(l.options.dashArray); }).length : 0 }; }, items: function () { return route.items; } }, vill: function () { return vill.fc; }, ptStats: ptStats, ptOn: function () { return PT.on; }, calcInfo: function () { return lastRes ? calcInfo(lastRes, 'all', route.mode) : null; }, bld: { state: bld, project: bldProject, order: bldOrder, load: loadBuildings, canvas: function () { return bld.layer._c; }, redraw: function () { bld.layer.draw(); } }, centerPin: centerPin, visibleRect: visibleRect, syncModeUI: function () { if (current) doRender(); }, net: net, map: map, setPin: setPin, state: state, packs: packs, query: function (lon, lat, r, scope) { return GT.query(Object.keys(packs).map(function (c) { return packs[c]; }), lon, lat, r, scope, 20); }, errors: errors, stats: statsT, clear: clearPin, render: function () { if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } doRender(); } };
  window.__ready = true; moveTo(TW_BOUNDS, 9, true); renderLegend(); applyPoints(); $('peek').textContent = '點一下地圖，或按「使用目前位置」。';
  fromHash();
  if (/(^|[#&])test/.test(location.hash)) { var s = document.createElement('script'); s.src = 'js/test_hook.js'; document.head.appendChild(s); }
})();
