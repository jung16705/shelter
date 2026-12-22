/* 互動檢查掛鉤：網址帶 #test 時自動模擬點選、拖動滑桿、切縣市、鍵盤微調與清除，結果寫進 document.title 與 #testout。 */
(function () {
  'use strict';
  var A = window.__app, map = A.map, out = [], fails = 0;
  window.__instant = true; var realSNet = window.SNet; window.SNet = undefined;   // 測試期間先隔離真正的路網模組 flush0();
  function flush0() { var p = document.createElement('pre'); p.id = 'testout'; document.body.appendChild(p); p.textContent = 'started'; }
  function $(id) { return document.getElementById(id); }
  async function setMode(m) { A.net.pref = m; A.syncModeUI(); await new Promise(function (r) { setTimeout(r, 80); }); }
  function T(id) { return $(id).textContent.replace(/\u00A0/g, ' ').replace(/\u2060/g, ''); }
  function flush() { var p = $('testout'); if (!p) { p = document.createElement('pre'); p.id = 'testout'; document.body.appendChild(p); } p.textContent = out.join('\n'); }
  function ok(name, cond, extra) { if (!cond) fails++; out.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); flush(); }
  function until(cond, ms) { return new Promise(function (res) { var t0 = Date.now(), iv = setInterval(function () { if (cond() || Date.now() - t0 > (ms || 4000)) { clearInterval(iv); res(cond()); } }, 30); }); }
  function raf() { return new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(function () { setTimeout(r, 5); }); }); setTimeout(r, 120); }); }
  function vis(id) { return !$(id).hidden; }
  (async function () {
    if (/demobld|demoreal/.test(location.hash)) {
      if (/demoreal/.test(location.hash)) window.SNet = realSNet;
      if (/demobld/.test(location.hash)) await new Promise(function (res) { var sc3 = document.createElement('script'); sc3.src = 'test/fake_sbld.js'; sc3.onload = res; document.head.appendChild(sc3); });
      var m0 = /q=([\d.]+),([\d.]+)/.exec(location.hash); map.setZoom(17, { animate: false }); await A.setPin(L.latLng(+m0[1], +m0[2]), { instant: true });
      await until(function () { return A.bld.state.data.length > 0; }, 3000); A.bld.redraw();
      if (/scrollsrc/.test(location.hash)) { await new Promise(function (r) { setTimeout(r, 600); }); document.getElementById('panel').dataset.sheet = 'full'; $('more').open = true; await new Promise(function (r) { setTimeout(r, 200); }); $('source').scrollIntoView({ block: 'center' }); }
      return;
    }
    try {
      // 0. 全臺檢視直接點臺北市（有資料）→ 載入資料、放大到該點並產生結果
      map.setView([23.7, 121], 8, { animate: false }); await raf();
      var before = Object.keys(A.packs).length;
      map.fire('click', { latlng: L.latLng(25.06, 121.55), containerPoint: L.point(10, 10) });
      ok('全臺檢視點地圖：載入該縣市資料包', await until(function () { return A.packs['63000']; }), 'packs=' + Object.keys(A.packs).join(','));
      ok('全臺檢視點地圖：放大到該點（縮放 >= 16）並設定查詢位置', await until(function () { return map.getZoom() >= 16 && A.pinNow(); }) && Math.abs(A.pinNow().lat - 25.06) < 1e-6 && Math.abs(A.pinNow().lng - 121.55) < 1e-6, 'zoom=' + map.getZoom());
      ok('全臺檢視點地圖：直接顯示結果面板', await until(function () { return vis('stResult') && !vis('stEmpty') && /設施|容量|人口/.test(T('statusTag')); }), T('statusTag'));
      // 1. 點選
      await A.setPin(L.latLng(25.0478, 121.5170), { fly: true, instant: true });
      await raf();
      ok('點選：顯示結果面板', vis('stResult') && !vis('stEmpty'));
      var tag1 = T('statusTag'), s1 = T('sentence'), n1 = $('flist').children.length;
      ok('點選：有狀態標示與完整句子', /容量|設施/.test(tag1) && /公尺內/.test(s1), tag1 + '｜' + s1);
      ok('點選：清單有項目', n1 > 0, 'n=' + n1);
      // 2. 改半徑
      var rad = $('radius'), cap1 = $('rCap').textContent;
      rad.value = 400; rad.dispatchEvent(new Event('input', { bubbles: true })); rad.dispatchEvent(new Event('change', { bubbles: true })); await raf();
      ok('改半徑：句子改為 400 公尺', /^400 公尺內/.test(T('sentence')) || /400 公尺內/.test(T('sentence')), T('sentence'));
      ok('改半徑：容量變大', parseInt($('rCap').textContent.replace(/,/g, ''), 10) >= parseInt(cap1.replace(/,/g, ''), 10), cap1 + ' -> ' + $('rCap').textContent);
      // 滑桿效能：連續拖動
      A.stats.n = 0; A.stats.sum = 0; A.stats.max = 0; A.stats.qsum = 0; A.stats.qmax = 0;
      var pts = [[25.0478, 121.5170], [25.0330, 121.5654], [25.0850, 121.5250]];
      for (var p = 0; p < pts.length; p++) {
        await A.setPin(L.latLng(pts[p][0], pts[p][1]), { keep: true });
        A.stats.n = 0; A.stats.sum = 0; A.stats.max = 0; A.stats.qsum = 0; A.stats.qmax = 0;
        for (var rep = 0; rep < 3; rep++) for (var r = 100; r <= 400; r += 50) { rad.value = r; rad.dispatchEvent(new Event('input', { bubbles: true })); A.render(); }
        out.push('INFO 滑桿重算（查詢加更新畫面）' + (p === 0 ? '信義/中正' : p === 1 ? '信義101' : '士林') + '：平均 ' + (A.stats.sum / A.stats.n).toFixed(2) + ' 毫秒，最大 ' + A.stats.max.toFixed(2) + ' 毫秒，查詢本身平均 ' + (A.stats.qsum / A.stats.n).toFixed(2) + ' 毫秒（' + A.stats.n + ' 次）');
      }
      ok('效能：單次重算最大小於 16 毫秒', A.stats.max < 16, 'max=' + A.stats.max.toFixed(2));
      // 4. 回臺北、鍵盤微調與清除
      await A.setPin(L.latLng(25.0478, 121.5170), { keep: true }); await raf();
      var m = document.querySelector('.leaflet-marker-icon.pin-icon'), l0 = null;
      ok('圖釘可聚焦', !!m && m.tabIndex === 0);
      var s = GeoTools.scales(25.0478), lon0 = null;
      var pos0 = map.latLngToContainerPoint(A.setPin && L.latLng(25.0478, 121.5170));
      m.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); await raf();
      var ll = null; map.eachLayer(function (ly) { if (ly instanceof L.Marker) ll = ly.getLatLng(); });
      var dm = (ll.lng - 121.5170) * s.mlon;
      ok('方向鍵微調 10 公尺', Math.abs(dm - 10) < 0.5, 'dx=' + dm.toFixed(2) + ' m');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await raf();
      ok('Esc 清除選取', vis('stEmpty') && !vis('stResult'));
      // 5. 設施範圍與捲動、版面
      var ul = $('flist');
      await A.setPin(L.latLng(25.0330, 121.5654), { keep: true }); await raf();
      ok('清單不設固定高度（單層捲動）', getComputedStyle(ul).overflowY === 'visible' && getComputedStyle(ul).maxHeight === 'none');
      if (window.innerWidth >= 768) {
        var sc = $('scroll'), sb = sc.getBoundingClientRect().bottom, items = ul.children;
        var kr = $('rNear').getBoundingClientRect(), fifth = items[4] && items[4].getBoundingClientRect();
        ok('版面：摘要與計算結果完整可見、不必捲動（視窗 ' + window.innerWidth + '×' + window.innerHeight + '）', kr.bottom <= sb, '最後一列底部 ' + Math.round(kr.bottom) + ' / 面板底部 ' + Math.round(sb));
      }
      ok('設施範圍切換只在臺北市出現', !$('fsScope').hidden);
      // 6. 多縣市抽查
      var cities = [['新北市', 25.0136, 121.4627], ['高雄市', 22.6273, 120.3014], ['彰化縣', 24.0734, 120.5416], ['金門縣', 24.4493, 118.3767], ['花蓮縣', 23.9871, 121.6044], ['臺南市', 22.9971, 120.2270]];
      for (var c = 0; c < cities.length; c++) {
        var cc = cities[c]; await A.setPin(L.latLng(cc[1], cc[2]), { keep: true }); await raf();
        var okc = vis('stResult') && /公尺內/.test(T('sentence'));
        ok('縣市抽查：' + cc[0] + ' 可載入並查詢', okc, T('statusTag') + '｜' + T('sentence') + '｜' + $('source').textContent);
        if (cc[0] !== '高雄市' || true) ok(cc[0] + '：設施範圍切換不出現', $('fsScope').hidden);
      }
      await A.setPin(L.latLng(23.7092, 120.4313), { keep: true }); await raf();
      ok('雲林縣：顯示「尚未納入（資料需人工下載）」', vis('stNoData') && /尚未納入（資料需人工下載）/.test(T('noDataText')), T('noDataText'));
      // 7. 沿道路模式（先驗證模組不存在，再載入假模組）
      rad.value = 200; rad.dispatchEvent(new Event('input', { bubbles: true })); rad.dispatchEvent(new Event('change', { bubbles: true }));
      await A.setPin(L.latLng(25.0330, 121.5654), { keep: true }); await raf();
      var roadRadio = document.querySelector('#segMode input[value="road"]');
      ok('路網模組不存在：「沿道路」停用、以直線計算', roadRadio.disabled && /^直線/.test(T('sentence')) && /尚未提供/.test(T('netNote')), T('netNote'));
      await new Promise(function (res) { var sc2 = document.createElement('script'); sc2.src = 'test/fake_snet.js'; sc2.onload = res; document.head.appendChild(sc2); });
      var lineN = A.query(121.5654, 25.0330, 200, 'all').n;
      await A.setPin(L.latLng(25.0330, 121.5654), { keep: true }); await until(function () { return /^沿道路/.test(T('sentence')); }, 2000);
      ok('假路網：預設「沿道路」，句子與滑桿小字', /^沿道路步行 200 公尺內/.test(T('sentence')) && /沿道路的步行距離/.test(T('distNote')) && !roadRadio.disabled, T('sentence'));
      var m = /有 (\d+) 處/.exec(T('sentence')), roadN = m ? +m[1] : -1;
      ok('沿道路設施數不多於直線（' + roadN + ' ≤ ' + lineN + '）', roadN >= 0 && roadN <= lineN);
      ok('地圖畫出可達路段（墨黑 3px）', document.querySelectorAll('path[stroke-width="3"]').length > 0);
      ok('「更多」限制文字改為路網版', /OpenStreetMap/.test($('limDist').textContent));
      document.querySelector('#segMode input[value="line"]').click(); await until(function () { return /^直線/.test(T('sentence')); }, 2000);
      ok('切換為「直線」', /^直線 200 公尺內/.test(T('sentence')) && /以直線距離計/.test(T('distNote')) && A.query(121.5654, 25.0330, 200, 'all').n === lineN);
      document.querySelector('#segMode input[value="road"]').click(); await until(function () { return /^沿道路/.test(T('sentence')); }, 2000);
      // 過期 Promise 丟棄：連續改半徑，最後一次為 400
      rad.value = 100; rad.dispatchEvent(new Event('input', { bubbles: true })); A.render();
      rad.value = 300; rad.dispatchEvent(new Event('input', { bubbles: true })); A.render();
      rad.value = 400; rad.dispatchEvent(new Event('input', { bubbles: true })); A.render();
      await new Promise(function (r) { setTimeout(r, 200); });
      ok('過期結果不覆蓋新結果（最後為 400 公尺）', /^沿道路步行 400 公尺內/.test(T('sentence')) && $('radiusOut').textContent === '400 公尺', T('sentence'));
      rad.value = 200; rad.dispatchEvent(new Event('input', { bubbles: true })); A.render(); await new Promise(function (r) { setTimeout(r, 100); });
      await A.setPin(L.latLng(25.17, 121.55), { keep: true }); await new Promise(function (r) { setTimeout(r, 120); });
      ok('路網查詢失敗：改用直線並說明', /^直線/.test(T('sentence')) && /失敗/.test(T('netNote')), T('netNote'));
      await A.setPin(L.latLng(25.0330, 121.63), { keep: true }); await new Promise(function (r) { setTimeout(r, 120); });
      ok('離道路超過 80 公尺：改用直線並說明', /^直線/.test(T('sentence')) && /超過 80 公尺/.test(T('netNote')), T('netNote'));
      await A.setPin(L.latLng(24.0734, 120.5416), { keep: true }); await new Promise(function (r) { setTimeout(r, 120); });
      ok('沒有圖磚：改用直線並說明', /^直線/.test(T('sentence')) && /沒有路網資料/.test(T('netNote')) && document.querySelector('#segMode input[value="road"]').disabled, T('netNote'));
      out.push('INFO 置中前：zoom ' + map.getZoom() + '，模式 ' + window.__lastMode);
      // 7b. 置中（點選後圖釘在可見區域正中央；直線模式，路線模式會依路線調整視野）
      await setMode('line'); await until(function () { return /^直線/.test(T('sentence')); }, 2000);
      var mlog = []; var _inv = map.invalidateSize; map.invalidateSize = function (o) { var a = map.getSize(), c = map.getContainer(); mlog.push('INV ' + a.x + 'x' + a.y + ' -> ' + c.clientWidth + 'x' + c.clientHeight); return _inv.call(map, o); }; var _pb = map.panBy; map.panBy = function (o) { mlog.push('PANBY ' + o); return _pb.apply(map, arguments); }; var _sv = map.setView; map.setView = function (c, z, o) { mlog.push('SETVIEW z' + z + ' ' + new Error().stack.split('\n').slice(2, 6).map(function (x) { return x.replace(/.*\//, ''); }).join('<')); return _sv.apply(map, arguments); }; function ml() { mlog.push(map.getZoom() + '@' + map.getCenter().lat.toFixed(5) + ',' + map.getCenter().lng.toFixed(5) + ' ' + (new Error().stack.split('\n').slice(2, 5).map(function (x) { return x.replace(/.*\//, ''); }).join('<')) ); } map.on('moveend', ml);
      await A.setPin(L.latLng(25.0330, 121.5654), { instant: true }); await raf(); map.off('moveend', ml); out.push('INFO dbg ' + (window.__dbg || []).slice(-3).join(' ## ')); out.push('INFO moveend：' + mlog.join(' ‖ '));
      var pinEl = document.querySelector('.leaflet-marker-icon.pin-icon'), mr0 = map.getContainer().getBoundingClientRect(), pr0 = pinEl.getBoundingClientRect(), vr = A.visibleRect();
      var pdx = (pr0.left + pr0.width / 2 - mr0.left) - (vr.x0 + vr.x1) / 2, pdy = (pr0.top + pr0.height / 2 - mr0.top) - (vr.y0 + vr.y1) / 2;
      out.push('INFO scroll ' + map.getContainer().scrollLeft + ',' + map.getContainer().scrollTop + ' win ' + window.scrollX + ',' + window.scrollY + ' body ' + document.body.scrollTop + ' pane ' + map.getPane('mapPane').style.transform + ' mapPos ' + JSON.stringify(map._getMapPanePos()) + ' pinPt ' + JSON.stringify(map.latLngToContainerPoint(A.pinNow())));
      out.push('INFO 置中診斷：pin ' + JSON.stringify(A.pinNow()) + '，中心 ' + JSON.stringify(map.getCenter()) + '，zoom ' + map.getZoom() + '，size ' + JSON.stringify(map.getSize()) + '，容器 ' + Math.round(mr0.left) + ',' + Math.round(mr0.top) + '，marker ' + Math.round(pr0.left) + ',' + Math.round(pr0.top) + ' ' + Math.round(pr0.width) + '，面板 ' + JSON.stringify(document.getElementById('panel').getBoundingClientRect()));
      ok('點選後圖釘置於可見區域正中央（視窗 ' + window.innerWidth + '×' + window.innerHeight + '，可見區 x ' + Math.round(vr.x0) + '–' + Math.round(vr.x1) + '，y ' + Math.round(vr.y0) + '–' + Math.round(vr.y1) + '）', Math.hypot(pdx, pdy) < 8 && map.getZoom() >= 16, '差距 ' + Math.hypot(pdx, pdy).toFixed(1) + ' px（dx ' + pdx.toFixed(1) + '，dy ' + pdy.toFixed(1) + '），zoom ' + map.getZoom());
      // 7c. 立體建物（假資料）
      await new Promise(function (res) { var sc3 = document.createElement('script'); sc3.src = 'test/fake_sbld.js'; sc3.onload = res; document.head.appendChild(sc3); });
      map.setZoom(17, { animate: false }); await A.setPin(L.latLng(25.0330, 121.5654), { instant: true });
      await until(function () { return A.bld.state.data.length > 0; }, 3000); A.bld.redraw(); await raf();
      var B = A.bld.state.data, fb = B.filter(function (b) { return /^fac/.test(b.id); });
      ok('建物：假資料已載入（' + B.length + ' 棟，上限 1,500）', B.length > 50 && B.length <= 1500);
      var pj = A.bld.project(fb.filter(function (b) { return b.id === 'fac0'; })[0], 17), ddx = pj.roof[0][0] - pj.base[0][0], ddy = pj.roof[0][1] - pj.base[0][1], mag = Math.hypot(ddx, ddy);
      ok('建物：屋頂往上方偏右位移，30 公尺高在第 17 級約 14 像素', ddx > 0 && ddy < 0 && Math.abs(mag - 14) < 1, 'dx=' + ddx.toFixed(1) + ' dy=' + ddy.toFixed(1) + ' |d|=' + mag.toFixed(1));
      var pj2 = A.bld.project(fb.filter(function (b) { return b.id === 'fac1'; })[0], 17), mag2 = Math.hypot(pj2.roof[0][0] - pj2.base[0][0], pj2.roof[0][1] - pj2.base[0][1]);
      ok('建物：位移與高度成正比（20 公尺約 9.3 像素）', Math.abs(mag2 - 14 * 20 / 30) < 1, mag2.toFixed(2));
      var items = A.bld.order(B.slice(0, 80).map(function (b) { return A.bld.project(b, 17); })), sorted = true; for (var oi = 1; oi < items.length; oi++) if (items[oi].cy < items[oi - 1].cy) sorted = false;
      ok('建物：由遠到近排序（畫面上方先畫）', sorted);
      var amb = Object.keys(A.bld.state.amber).map(function (k) { return B[+k].id; });
      ok('建物：內含設施的建物為琥珀色屋頂、其餘不是', amb.indexOf('fac0') >= 0 && amb.indexOf('fac1') >= 0 && amb.indexOf('fac2') >= 0 && amb.length < B.length / 2 && B.some(function (b) { return !A.bld.state.amber[b._k]; }), amb.length + ' 棟（共 ' + B.length + ' 棟）：' + amb.slice(0, 6).join(','));
      var cv = A.bld.canvas(), dpr = window.devicePixelRatio || 1, rc = [0, 0];
      var pjs = fb.map(function (b) { return A.bld.project(b, map.getZoom()); }).sort(function (a, c) { return c.cy - a.cy; }), pjTop = pjs[0];
      pjTop.roof.slice(0, 4).forEach(function (p) { rc[0] += p[0] / 4; rc[1] += p[1] / 4; });
      var px = cv.getContext('2d').getImageData(Math.round(rc[0] * dpr), Math.round(rc[1] * dpr), 1, 1).data;
      ok('建物：畫布上琥珀屋頂的像素為 #F2B705', Math.abs(px[0] - 242) < 6 && Math.abs(px[1] - 183) < 6 && Math.abs(px[2] - 5) < 12, 'rgb(' + px[0] + ',' + px[1] + ',' + px[2] + ')');
      ok('「更多」出現「顯示立體建物」開關', !document.getElementById('bldBox').hidden);
      // 7d. 計算結果、路線、CSV、村里分析
      map.setZoom(17, { animate: false });
      function num(id) { return parseInt(T(id).replace(/[^\d]/g, ''), 10); }
      await setMode('road');
      rad.value = 300; rad.dispatchEvent(new Event('input', { bubbles: true })); rad.dispatchEvent(new Event('change', { bubbles: true }));
      await A.setPin(L.latLng(25.0330, 121.5654), { instant: true }); await until(function () { return /^沿道路/.test(T('sentence')) && A.route.state().hasRoute; }, 3000);
      var ci = A.calcInfo();
      ok('計算結果各列與內部狀態一致', num('rN') === ci.n && num('rCap') === ci.cap && num('rPop') === ci.pop && (ci.ratio == null ? T('rRatio') === '不計算' : T('rRatio').indexOf(fmtR(ci.ratio)) === 0), T('rN') + '｜' + T('rCap') + '｜' + T('rPop') + '｜' + T('rRatio'));
      function fmtR(v) { return v < 10 ? v.toFixed(2) : v.toFixed(1); }
      ok('容量缺額 = max(0, 人口 − 容量)，為 0 顯示「無」', ci.gap === Math.max(0, ci.pop - ci.cap) && (ci.gap === 0 ? T('rGap') === '無' : num('rGap') === ci.gap), T('rGap') + '（人口 ' + ci.pop + '，容量 ' + ci.cap + '）');
      ok('設施規模三級加總等於設施數', ci.sizes[0] + ci.sizes[1] + ci.sizes[2] === ci.n && T('rSize').indexOf('小型 ' + ci.sizes[0] + ' 處') === 0, T('rSize'));
      ok('最近設施列（沿道路）含公尺與分鐘', /^沿道路 [\d,]+ 公尺，(約 \d+ 分鐘|不到 1 分鐘)$/.test(T('rNear')), T('rNear'));
      var csv = A.csvText(), lines = csv.replace(/\r\n$/, '').split('\r\n');
      ok('CSV：UTF-8 BOM、列數等於設施數', csv.charCodeAt(0) === 0xFEFF && lines.length - 1 === ci.n && /步行分鐘/.test(lines[0]), (lines.length - 1) + ' 列 / 設施 ' + ci.n);
      var st0 = A.route.state();
      ok('路線：查詢後有且只有一條選取路線，並含起訖細虛線', st0.mode === 'road' && st0.hasRoute && st0.nDotted === 1 && st0.nLines >= 3, JSON.stringify(st0));
      ok('路線：圓點為藍色 #1F5FD0、底襯白色 9px', !!document.querySelector('path[stroke="#1F5FD0"][stroke-dasharray]') && !!document.querySelector('path[stroke="#FFFFFF"][stroke-width="9"]'));
      var btns = $('flist').querySelectorAll('li > button'), key0 = st0.sel;
      ok('路線：預設選取步行距離最短（清單第一列）', btns[0].dataset.key === key0 && btns[0].getAttribute('aria-current') === 'true');
      if (btns.length > 1) { btns[1].click(); await raf(); var st1 = A.route.state(); ok('切換清單項目後路線更新', st1.sel === btns[1].dataset.key && st1.sel !== key0 && st1.nDotted === 1, st1.sel); }
      var nav = $('navLink'); ok('外部導航連結格式正確', !!nav && /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=[\d.]+,[\d.]+&destination=[\d.]+,[\d.]+&travelmode=walking$/.test(nav.href) && nav.target === '_blank' && /noopener/.test(nav.rel), nav && nav.href);
      await setMode('line'); await until(function () { return /^直線/.test(T('sentence')); }, 2000); await raf();
      ok('切到直線模式路線消失', !A.route.state().hasRoute && A.route.state().nDotted === 0);
      await setMode('road'); await until(function () { return /^沿道路/.test(T('sentence')); }, 2000);
      // 人口少於 50 人
      await setMode('line'); await until(function () { return /^直線/.test(T('sentence')); }, 2000);
      rad.value = 100; rad.dispatchEvent(new Event('input', { bubbles: true })); rad.dispatchEvent(new Event('change', { bubbles: true }));
      var pk = A.packs['63000'], found = null;
      for (var pi = 0; pi < pk.pop.lon.length && !found; pi++) { if (pk.pop.p[pi] < 30) { var qq = A.query(pk.pop.lon[pi] / 1e5, pk.pop.lat[pi] / 1e5, 100, 'all'); if (qq.pop > 0 && qq.pop < 50 && qq.n > 0) found = [pk.pop.lat[pi] / 1e5, pk.pop.lon[pi] / 1e5, qq.pop]; } }
      if (found) { await A.setPin(L.latLng(found[0], found[1]), { keep: true }); await raf(); ok('人口少於 50：不顯示比值與「容量足夠」', T('statusTag') === '範圍內人口資料點過少' && T('rRatio') === '不計算' && /不計算容量與人口之比/.test(T('sentence')), T('statusTag') + '｜' + T('rRatio') + '｜人口 ' + found[2]); } else out.push('FAIL 找不到人口少於 50 的測試點');
      // 村里分析結果對照 gpkg
      var vc = [['中坡里', '3.181'], ['關渡里', '0.448'], ['富洲里', '0.110']], vf = A.vill();
      for (var vi = 0; vi < vc.length; vi++) {
        var f = vf.filter(function (x) { return x.properties.n === vc[vi][0]; })[0], bb = f._bb, pt = null;
        for (var gx = 1; gx < 30 && !pt; gx++) for (var gy = 1; gy < 30 && !pt; gy++) { var lo = bb[0] + (bb[2] - bb[0]) * gx / 30, la = bb[1] + (bb[3] - bb[1]) * gy / 30; if (GeoTools.pointInGeom(f.geometry, lo, la)) pt = [la, lo]; }
        if (vc[vi][0] === '富洲里') pt = [25.10783, 121.47347];
        await A.setPin(L.latLng(pt[0], pt[1]), { keep: true }); await raf();
        ok('村里分析：' + vc[vi][0] + ' 容量與人口之比 ' + vc[vi][1] + ' 倍', T('vName').indexOf(vc[vi][0]) >= 0 && T('vRatio').indexOf(vc[vi][1]) === 0, T('vName') + '｜' + T('vRatio') + '｜' + T('vPop') + '｜' + T('vFac') + '｜' + T('vGap'));
      }
      await A.setPin(L.latLng(24.0734, 120.5416), { keep: true }); await raf(); ok('其他縣市不出現村里分析區塊', $('villBox').hidden);
      await A.setPin(L.latLng(25.0330, 121.5654), { keep: true }); await raf();
      // 7e. 點選設施：路線、半徑外設施、未指定位置
      await setMode('road');
      rad.value = 200; rad.dispatchEvent(new Event('input', { bubbles: true })); rad.dispatchEvent(new Event('change', { bubbles: true }));
      await A.setPin(L.latLng(25.0330, 121.5654), { instant: true }); await until(function () { return /^沿道路/.test(T('sentence')) && A.route.state().hasRoute; }, 3000);
      var its = A.route.items(), ks = Object.keys(its), kk = ks[Math.min(2, ks.length - 1)];
      A.handleFacility(its[kk].k, its[kk].i); await raf();
      ok('點半徑內設施：清單選取同步、路線更新', A.route.state().sel === kk && document.querySelector('#flist button[aria-current="true"]').dataset.key === kk && A.route.state().nDotted === 1, kk);
      var before = [T('rN'), T('rCap'), T('rPop'), T('rRatio')].join('|'), pp = A.pinNow(), sc = GeoTools.scales(pp.lat);
      var far = A.query(pp.lng, pp.lat, 600, 'all').all.filter(function (h) { var key = h.k.code + ':' + h.i; if (its[key]) return false; var dx = Math.abs(h.k.lon[h.i] / 1e5 - pp.lng) * sc.mlon, dy = Math.abs(h.k.lat[h.i] / 1e5 - pp.lat) * sc.mlat; return h.s > 330 && h.s < 460 && Math.min(dx, dy) < 60; })[0];
      var farRoad = far; if (!far) farRoad = A.query(pp.lng, pp.lat, 600, 'all').all.filter(function (h) { return h.s > 330 && h.s < 460 && !its[h.k.code + ':' + h.i]; })[0];
      A.handleFacility(farRoad.k, farRoad.i); await until(function () { var r = A.routeSel(); return r && r.ext && !r.pending; }, 3000); await raf();
      var rs = A.routeSel(), extRow = document.querySelector('#flist .ext-row');
      ok('點半徑外設施：清單頂端出現「所選設施」列且計算結果不變', !!extRow && /所選設施（超出 200 公尺步行範圍）/.test(extRow.textContent.replace(/[\u00A0\u2060]/g, ' ')) && /不計入上方的計算結果/.test(extRow.textContent) && before === [T('rN'), T('rCap'), T('rPop'), T('rRatio')].join('|'), extRow && extRow.textContent.slice(0, 80));
      var nr2 = await SNet.query(pp.lng, pp.lat, Math.min(3000, Math.max(200, rs.s * 2.5))), p2 = nr2.pathTo(farRoad.k.lon[farRoad.i] / 1e5, farRoad.k.lat[farRoad.i] / 1e5, 100);
      if (p2 && p2.ok) ok('路線長度等於 pathTo 的 d（' + Math.round(p2.d) + ' 公尺，直線 ' + Math.round(rs.s) + ' 公尺，繞行係數 ' + (p2.d / rs.s).toFixed(1) + '）', rs.found && Math.abs(rs.d - p2.d) < 0.01 && T('rbLen').indexOf(String(Math.round(p2.d)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')) === 0 && T('rbFactor') === (p2.d / rs.s).toFixed(1), T('rbLen') + '｜' + T('rbFactor'));
      else ok('找不到路線時顯示說明並退為直線', !rs.found && /找不到沿道路到達這處設施的路線/.test(T('rbMsg')) && A.route.state().nDotted === 0, T('rbMsg'));
      A.clear(); await raf();
      A.handleFacility(its[kk].k, its[kk].i); await raf();
      var fLat = its[kk].k.lat[its[kk].i] / 1e5, fLon = its[kk].k.lon[its[kk].i] / 1e5;
      ok('未指定位置時點設施：以該設施為查詢位置並顯示結果', await until(function () { var q = A.pinNow(); return q && Math.abs(q.lat - fLat) < 1e-6 && Math.abs(q.lng - fLon) < 1e-6 && vis('stResult') && !vis('stEmpty'); }, 3000), T('statusTag') + '｜' + T('rN'));
      // 7e2. 目的地標籤錨定在目的地設施上
      function tipDist() { var t = A.destTip(); if (!t || !t.el) return 1e9; var mr = map.getContainer().getBoundingClientRect(), r = t.el.getBoundingClientRect(), x = t.pt.x + mr.left, y = t.pt.y + mr.top; return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)); }
      await setMode('road'); rad.value = 200; rad.dispatchEvent(new Event('input', { bubbles: true })); rad.dispatchEvent(new Event('change', { bubbles: true }));
      await A.setPin(L.latLng(25.0330, 121.5654), { instant: true }); await until(function () { return A.route.state().hasRoute; }, 3000); await raf();
      var tb = $('flist').querySelectorAll('li > button'), tds = [];
      for (var ti = 0; ti < Math.min(3, tb.length); ti++) { tb[tb.length - 1 - ti].click(); await raf(); tds.push(tipDist()); }
      ok('目的地標籤：連續切換三個清單項目，標籤與目的地距離 < 24 像素', tds.length >= 1 && tds.every(function (d) { return d < 24; }), tds.map(Math.round).join(','));
      map.panBy([160, 90], { animate: false }); await raf();
      ok('目的地標籤：拖動地圖後仍錨定', tipDist() < 24, Math.round(tipDist()));
      // 7f. 設施點位標示可達與否（琥珀色）
      rad.value = 200; rad.dispatchEvent(new Event('input', { bubbles: true })); rad.dispatchEvent(new Event('change', { bubbles: true }));
      for (var pm = 0; pm < 2; pm++) {
        var pmode = pm ? 'line' : 'road'; await setMode(pmode); await A.setPin(L.latLng(25.0330, 121.5654), { instant: true });
        await until(function () { return new RegExp('^' + (pmode === 'road' ? '沿道路' : '直線')).test(T('sentence')); }, 3000); await raf();
        var psn = A.ptStats(), rN = num('rN'), lN = A.query(121.5654, 25.0330, 200, 'all').n;
        ok('點位（' + (pm ? '直線' : '沿道路') + '）：琥珀色點位數 = 範圍內設施 ' + rN + ' 處', psn[1] === rN, '琥珀 ' + psn[1]);
        ok('點位（' + (pm ? '直線' : '沿道路') + '）：範圍內不可到達 = 直線範圍內 ' + lN + ' − 可到達 ' + rN, psn[2] === lN - rN, '黑色 ' + psn[2]);
        ok('點位（' + (pm ? '直線' : '沿道路') + '）：直線模式沒有走不到的點', pm ? psn[2] === 0 : true);
        ok('圖例：只列出畫面上有的項目', document.querySelectorAll('#legendList .sw.dot-r').length === (psn[1] ? 1 : 0) && document.querySelectorAll('#legendList .sw.dot-x').length === (psn[2] ? 1 : 0) && document.querySelectorAll('#legendList .sw.sz-s,#legendList .sw.sz-m,#legendList .sw.sz-l').length === 3, T('legendList').slice(0, 120));
      }
      A.clear(); await raf();
      ok('未指定位置：沒有任何琥珀色或淡色點位', !A.ptOn() && A.ptStats()[1] === 0 && A.ptStats()[2] === 0 && A.ptStats()[3] === 0);
      // 8. 真正的路網模組（若存在）
      if (realSNet) {
        window.SNet = realSNet; var t0r = Date.now();
        await A.setPin(L.latLng(25.0330, 121.5654), { keep: true });
        var okr = await until(function () { return /^沿道路/.test(T('sentence')); }, 20000);
        out.push('INFO 真路網（file://）：' + (okr ? '成功 ' : '未進入沿道路 ') + T('sentence') + ' ' + (Date.now() - t0r) + ' 毫秒；' + T('netNote'));
      }
      // 8b. 真路網實機比對：同一點、同一半徑（300 公尺）下直線與沿道路的結果
      if (realSNet) {
        var real = [['大安區仁愛里', 25.03883, 121.54627], ['士林區富洲里（社子島）', 25.10783, 121.47347], ['淡水河邊（大稻埕碼頭）', 25.0555, 121.5078], ['高雄市（高雄車站）', 22.6393, 120.3025], ['花蓮縣（花蓮火車站）', 23.9927, 121.6013], ['山區無圖磚（合歡山）', 24.1405, 121.2720]];
        for (var RR = 200; RR <= 300; RR += 100) {
        rad.value = RR; rad.dispatchEvent(new Event('input', { bubbles: true })); rad.dispatchEvent(new Event('change', { bubbles: true }));
        for (var q = 0; q < real.length; q++) {
          var pt = real[q]; await A.setPin(L.latLng(pt[1], pt[2]), { keep: true });
          function snap(prefix) { return until(function () { return T('sentence').indexOf(prefix) === 0 && !/載入中/.test(T('netNote')); }, 20000); }
          function sum() { var t = T('sentence'), mm = /有 (\d+) 處設施，可容納 ([\d,]+) 人/.exec(t), pp = /人口 ([\d,]+) 人的 ([\d.]+) 倍/.exec(t); return mm ? mm[1] + ' 處／' + mm[2] + ' 人／人口 ' + (pp ? pp[1] + '／比 ' + pp[2] : T('rRatio')) : t; }
          var rr = document.querySelector('#segMode input[value="road"]'), ll = document.querySelector('#segMode input[value="line"]');
          if (!rr.checked && !rr.disabled) rr.click(); await snap(rr.disabled ? '直線' : '沿道路'); var tRoad = (/^沿道路/.test(T('sentence')) ? '沿道路 ' : '（退回直線）') + sum(), note = T('netNote');
          ll.click(); await snap('直線'); var tLine = '直線 ' + sum();
          out.push('INFO 實機 ' + RR + 'm ' + pt[0] + '：' + tLine + '｜' + tRoad + (note ? '｜說明：' + note : '')); flush();
        }
        }
      }
      // 9. 主控台錯誤
      ok('頁面無執行錯誤', A.errors.length === 0, A.errors.join(' | '));
    } catch (e) { fails++; out.push('FAIL 例外 ' + e.message + ' ' + (e.stack || '').split('\n')[1]); }
    flush();
    document.title = (fails ? 'FAIL ' + fails : 'PASS') + ' ' + out.length;
    if (window.parent !== window) window.parent.postMessage({ title: document.title, out: out.join('\n') }, '*');
  })();
})();
