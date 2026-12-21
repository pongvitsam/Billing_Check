// ตารางประเมินค่าจัดการพลังงานรายปี (20/25 ปี) — กรอกเอง / วางข้อความตาราง / เติมด้วยสูตรเสื่อมสภาพ
// ฟิลด์ที่ส่ง: fy_kwh_N, fy_savings_N, fy_fee_N, fy_agency_N
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var COLS = ['kwh', 'savings', 'fee', 'agency'];

  function num(s) { var t = String(s == null ? '' : s).replace(/,/g, '').trim(); if (!t) return null; var v = Number(t); return isFinite(v) ? v : null; }
  function f(v, dp) { return v == null ? '' : v.toLocaleString('en-US', { minimumFractionDigits: dp || 0, maximumFractionDigits: dp || 0 }); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  // ---------------------------------------------------------------- แปลงข้อความตาราง (พอร์ตจาก src/lib/ocr/forecastTable.ts)
  var NUM = /\d{1,3}(?:[,.]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
  function toNumber(tok) { // "2,866,319" → "2866319" · "797.297" → "797297" · ทศนิยมจริง 1–2 หรือ ≥4 หลัก
    var m = /^(.*?)(?:\.(\d{1,2}|\d{4,}))?$/.exec(tok);
    var ip = m[1].replace(/[,.]/g, '');
    return m[2] ? ip + '.' + m[2] : ip;
  }
  function parseTable(text, life) {
    var lines = text.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    var cands = [];
    lines.forEach(function (raw) {
      var nums = (raw.match(NUM) || []).map(toNumber);
      if (nums.length >= 3) cands.push({ nums: nums, raw: raw });
    });
    var freq = {};
    cands.forEach(function (c) { freq[c.nums.length] = (freq[c.nums.length] || 0) + 1; });
    var colCount = 0, best = -1;
    Object.keys(freq).forEach(function (k) { var n = +k; if (freq[k] > best || (freq[k] === best && n > colCount)) { best = freq[k]; colCount = n; } });
    var isYear = function (s) { var v = Number(s); return Number.isInteger(v) && v >= 1 && v <= life; };
    var full = cands.filter(function (c) { return c.nums.length === colCount; });
    var hasYearCol = full.length > 0 && full.filter(function (c) { return isYear(c.nums[0]); }).length >= full.length / 2;
    var rows = [], totals = null, usedYear = {};
    cands.forEach(function (c) {
      if (rows.length < life && c.nums.length === colCount) {
        // มีคอลัมน์ปีที่: ใช้เลขปีจริงในแถว (กรณี OCR ตกบางแถว ปีที่เหลือจะไม่เลื่อนผิดตำแหน่ง)
        var yn = hasYearCol && isYear(c.nums[0]) && !usedYear[Number(c.nums[0])] ? Number(c.nums[0]) : null;
        if (hasYearCol && yn == null) return;
        if (yn == null) yn = rows.length + 1;
        usedYear[yn] = true;
        rows.push({ yearNo: yn, cols: hasYearCol ? c.nums.slice(1) : c.nums });
      }
      else if (rows.length >= life - 1 && !totals && c.nums.length >= 2 && c.nums.length < colCount + (hasYearCol ? 0 : 1)) totals = c.nums;
    });
    return { rows: rows, totals: totals, colCount: Math.max(0, hasYearCol ? colCount - 1 : colCount) };
  }
  function defaultMap(n) {
    if (n >= 6) return { kwh: 0, savings: 1, feeMonth: 2, feeYear: 3, feeCum: 4, agency: 5 };
    if (n === 5) return { kwh: 0, savings: 1, feeMonth: null, feeYear: 2, feeCum: 3, agency: 4 };
    return { kwh: 0, savings: n >= 2 ? 1 : null, feeMonth: null, feeYear: n >= 3 ? 2 : null, feeCum: null, agency: n >= 4 ? 3 : null };
  }
  function checkTable(t, map, life) { // → {yearNo: message|''}
    var out = {}, summary = [];
    var col = function (r, i) { return i == null ? null : num(r.cols[i]); };
    if (t.rows.length !== life) {
      var have = {}, miss = [];
      t.rows.forEach(function (r) { have[r.yearNo] = true; });
      for (var y = 1; y <= life; y++) if (!have[y]) miss.push(y);
      summary.push('อ่านได้ ' + t.rows.length + ' ปี จาก ' + life + ' ปี' + (miss.length ? ' — ยังขาดปีที่ ' + miss.join(', ') + ' (กรอกเองในตาราง)' : ''));
    }
    var cum = 0, ratio = null;
    t.rows.forEach(function (r) {
      var kwh = col(r, map.kwh), baht = col(r, map.savings), fy = col(r, map.feeYear), fm = col(r, map.feeMonth), fc = col(r, map.feeCum), ag = col(r, map.agency), msgs = [];
      if (!kwh) msgs.push('ไม่มีหน่วย/ปี');
      if (!baht && !fy) msgs.push('ไม่มีทั้งค่าผลประหยัดและค่าจัดการ');
      if (fy && fm && Math.abs(fm * 12 - fy) > 12) msgs.push('ต่อเดือน×12 ≠ ต่อปี');
      if (fy) { cum += fy; if (fc && Math.abs(fc - cum) > 1) msgs.push('ชำระสะสม ≠ ผลรวมต่อปี'); if (fc) cum = fc; }
      if (fy && baht && ag && Math.abs(baht - fy - ag) > 1) msgs.push('ผลประหยัด − ค่าจัดการ ≠ ผลประหยัดหน่วยงาน');
      if (fy && baht) { var r2 = fy / baht; if (ratio != null && Math.abs(r2 - ratio) > 0.002) msgs.push('สัดส่วนค่าจัดการ/ผลประหยัด ผิดจากแถวอื่น'); if (ratio == null) ratio = r2; }
      out[r.yearNo] = msgs.join(' · ');
    });
    if (t.totals && t.rows.length) {
      var sum = function (i) { return i == null ? null : t.rows.reduce(function (a, r) { return a + (num(r.cols[i]) || 0); }, 0); };
      var sk = sum(map.kwh), sb = sum(map.savings), tot = t.totals.map(num);
      if (sk && tot[0] && Math.abs(sk - tot[0]) > life) summary.push('รวมหน่วย ' + f(sk) + ' ≠ แถวรวม ' + f(tot[0]));
      if (sb && tot[1] && Math.abs(sb - tot[1]) > life) summary.push('รวมผลประหยัด ' + f(sb) + ' ≠ แถวรวม ' + f(tot[1]));
    }
    return { rows: out, summary: summary };
  }

  // ---------------------------------------------------------------- ตัวแก้ไข
  function init(root) {
    if (root.__fc) return;
    var initEl = root.getAttribute('data-init') && document.getElementById(root.getAttribute('data-init'));
    var init = initEl ? JSON.parse(initEl.textContent) : { rows: [], labels: [], degradation: '0' };
    var st = {
      life: +root.getAttribute('data-life') || 20,
      basis: root.getAttribute('data-basis') || 'fee',
      locked: root.getAttribute('data-locked') === '1',
      readonly: root.getAttribute('data-readonly') === '1',
      editing: root.getAttribute('data-locked') !== '1' && root.getAttribute('data-readonly') !== '1',
      fillUrl: root.getAttribute('data-fill-url') || '',
      labels: init.labels || [],
      flagged: {}
    };
    var rows = (init.rows || []).slice();
    var inputs = {}; // 'kwh_1' → input
    root.__fc = {
      rebuild: function (life, basis, clear) { rows = clear ? [] : read(); st.life = life; st.basis = basis; st.flagged = {}; build(); },
      read: read
    };

    function read() {
      var out = [];
      for (var i = 1; i <= st.life; i++) {
        var r = {}; COLS.forEach(function (c) { var inp = inputs[c + '_' + i]; r[c] = inp ? inp.value : ((rows[i - 1] || {})[c] || ''); });
        out.push(r);
      }
      return out;
    }
    function setRows(newRows) { rows = newRows; build(); }

    function build() {
      root.innerHTML = ''; inputs = {};
      var life = st.life, basis = st.basis, dis = !st.editing;
      // แถบเครื่องมือ
      if (st.locked) {
        var bar = el('div', 'flex justify-end mb-2');
        var eb = el('button', 'btn', st.editing ? '✕ ยกเลิก' : '✏️ แก้ไข'); eb.type = 'button';
        if (st.editing) eb.classList.add('btn-danger');
        eb.addEventListener('click', function () { if (st.editing) { location.reload(); return; } rows = read(); st.editing = true; build(); var a = $('[data-forecast-actions]', root.parentNode); if (a) a.classList.remove('hidden'); });
        bar.appendChild(eb); root.appendChild(bar);
      }
      if (st.editing) root.appendChild(tools());
      // ตาราง
      var wrap = el('div', 'overflow-x-auto'); var tb = el('table', 'tbl fc-table');
      var th = '<thead><tr><th rowspan="2">ปีที่</th><th>พลังงานไฟฟ้าที่ผลิตได้ต่อปี *</th>' +
        '<th' + (basis === 'savings' ? ' class="bg-violet-50"' : '') + '>ค่าผลประหยัด' + (basis === 'savings' ? ' *' : '') + '</th>' +
        '<th colspan="3">ค่าจัดการพลังงาน (บาท)</th><th>ผลประหยัดที่หน่วยงานได้รับ</th><th colspan="2" class="bg-violet-50">คำนวณอัตโนมัติ (ใช้เทียบรายเดือน)</th></tr>' +
        '<tr><th>(หน่วย/ปี)</th><th>(บาท/ปี)</th><th>ต่อเดือน</th><th' + (basis === 'fee' ? ' class="bg-violet-50"' : '') + '>ต่อปี' + (basis === 'fee' ? ' *' : '') + '</th><th>ชำระสะสม</th><th>(บาท/ปี)</th>' +
        '<th class="bg-violet-50">หน่วย/เดือน</th><th class="bg-violet-50">บาท/เดือน (' + (basis === 'fee' ? 'ค่าจัดการ' : 'ผลประหยัด') + ' ÷ 12)</th></tr></thead>';
      tb.innerHTML = th;
      var body = el('tbody'); tb.appendChild(body);
      var calcCells = [];
      for (var i = 1; i <= life; i++) {
        var r = rows[i - 1] || {};
        var tr = el('tr'); var yc = el('td', 'text-center whitespace-nowrap'); var ycTxt = el('span'); ycTxt.textContent = String(i); yc.appendChild(ycTxt);
        if (st.labels[i - 1]) { var lb = el('div', 'fc-yr', st.labels[i - 1]); yc.appendChild(lb); }
        tr.appendChild(yc);
        var mk = function (c, idx) {
          var td = el('td'); var inp = el('input', 'inp num'); inp.name = 'fy_' + c + '_' + idx; inp.value = r[c] || ''; inp.inputMode = 'decimal'; inp.disabled = dis; inp.autocomplete = 'off';
          inp.addEventListener('input', function () { delete st.flagged[idx]; recalc(); });
          inputs[c + '_' + idx] = inp; td.appendChild(inp); return td;
        };
        tr.appendChild(mk('kwh', i)); tr.appendChild(mk('savings', i));
        var feeM = el('td', 'num text-muted'); tr.appendChild(feeM);
        tr.appendChild(mk('fee', i));
        var cum = el('td', 'num text-muted'); tr.appendChild(cum);
        tr.appendChild(mk('agency', i));
        var kM = el('td', 'calc'), bM = el('td', 'calc'); tr.appendChild(kM); tr.appendChild(bM);
        calcCells.push({ tr: tr, yc: ycTxt, feeM: feeM, cum: cum, kM: kM, bM: bM });
        body.appendChild(tr);
      }
      var tot = el('tr', 'total');
      tot.innerHTML = '<td class="text-center">รวม</td><td class="num" data-t="kwh"></td><td class="num" data-t="savings"></td><td></td><td class="num" data-t="fee"></td><td></td><td class="num" data-t="agency"></td><td colspan="2" class="text-center text-xs" data-t="info"></td>';
      body.appendChild(tot);
      wrap.appendChild(tb); root.appendChild(wrap);
      var note = el('p', 'text-xs text-muted mt-2', '* ใช้คำนวณ: ประมาณการรายเดือน = หน่วย/ปี ÷ 12 และ ' + (basis === 'fee' ? 'ค่าจัดการพลังงาน/ปี' : 'ค่าผลประหยัด/ปี') + ' ÷ 12 (ตั้งค่าที่โครงการ) · คอลัมน์อื่นเก็บไว้อ้างอิงและใช้ตรวจความถูกต้อง');
      root.appendChild(note);

      function recalc() {
        var vals = [], fees = [];
        for (var i = 1; i <= life; i++) vals.push({ kwh: num(inputs['kwh_' + i].value), sv: num(inputs['savings_' + i].value), fee: num(inputs['fee_' + i].value), ag: num(inputs['agency_' + i].value) });
        var run = 0, ratios = [];
        vals.forEach(function (v) { if (v.fee != null) run += v.fee; v.cum = v.fee != null ? run : null; if (v.fee && v.sv) ratios.push(v.fee / v.sv); });
        ratios.sort(function (a, b) { return a - b; });
        var med = ratios.length ? ratios[Math.floor(ratios.length / 2)] : null;
        var totals = { kwh: 0, savings: 0, fee: 0, agency: 0 }, filled = 0;
        vals.forEach(function (v, i) {
          var used = basis === 'fee' ? v.fee : v.sv, issues = [];
          if ((v.kwh === null) !== (used === null)) issues.push('กรอกให้ครบทั้งหน่วย/ปี และ' + (basis === 'fee' ? 'ค่าจัดการ/ปี' : 'ค่าผลประหยัด/ปี'));
          if (v.sv && v.fee && v.ag && Math.abs(v.sv - v.fee - v.ag) > 1) issues.push('ผลประหยัด − ค่าจัดการ ≠ ผลประหยัดหน่วยงาน (ต่าง ' + f(v.sv - v.fee - v.ag) + ')');
          if (med && v.fee && v.sv && Math.abs(v.fee / v.sv - med) > 0.002) issues.push('สัดส่วนค่าจัดการ/ผลประหยัด ผิดจากปีอื่น');
          var c = calcCells[i], warn = issues.length > 0 || st.flagged[i + 1];
          c.tr.classList.toggle('warn-row', !!warn);
          c.yc.textContent = (warn ? '⚠ ' : '') + (i + 1);
          c.tr.title = issues.concat(st.flagged[i + 1] ? ['ข้อมูลที่วางอาจผิดในแถวนี้ — เทียบกับต้นฉบับ'] : []).join(' · ');
          c.feeM.textContent = v.fee != null ? f(v.fee / 12, 0) : '';
          c.cum.textContent = v.fee ? f(v.cum, 0) : '';
          c.kM.textContent = v.kwh ? f(v.kwh / 12, 4) : '';
          c.bM.textContent = used ? f(used / 12, 2) : '';
          if (v.kwh != null) totals.kwh += v.kwh; if (v.sv != null) totals.savings += v.sv; if (v.fee != null) totals.fee += v.fee; if (v.ag != null) totals.agency += v.ag;
          if (v.kwh && used) filled++;
        });
        ['kwh', 'savings', 'fee', 'agency'].forEach(function (k) { $('[data-t=' + k + ']', tot).textContent = f(totals[k], 0); });
        $('[data-t=info]', tot).textContent = 'กรอกแล้ว ' + filled + '/' + life + ' ปี' + (med ? ' · ค่าจัดการ = ' + (med * 100).toFixed(2) + '% ของผลประหยัด' : '');
      }
      root.__recalc = recalc;
      recalc();
    }

    // ---- แถบเครื่องมือ: วางข้อความตาราง + เติมด้วยสูตรเสื่อมสภาพ
    function tools() {
      var box = el('div', 'dashed mb-2 space-y-2');
      var line = el('div', 'flex flex-wrap items-end gap-3');
      var pb = el('button', 'btn', 'วางข้อความตาราง (คัดลอกจาก Excel / PDF)'); pb.type = 'button';
      line.appendChild(pb);
      if (st.fillUrl) {
        var lab = el('div'); lab.appendChild(el('label', 'lbl', 'อัตราเสื่อม (%/ปี)'));
        var deg = el('input', 'inp num'); deg.style.width = '6rem'; deg.value = init.degradation && init.degradation !== '0' ? init.degradation : ''; deg.placeholder = 'เช่น 0.5'; deg.autocomplete = 'off';
        lab.appendChild(deg);
        var fb = el('button', 'btn', 'เติมปีที่ 2–' + st.life + ' ด้วยสูตรเสื่อมสภาพ'); fb.type = 'button';
        var hp = el('span'); hp.setAttribute('data-help-key', 'degradation');
        line.appendChild(lab); line.appendChild(fb); line.appendChild(hp);
        fb.addEventListener('click', function () {
          var r1 = {}; COLS.forEach(function (c) { r1[c] = inputs[c + '_1'].value; });
          if (!r1.kwh && !r1.savings && !r1.fee && !r1.agency) { alert('กรอกค่าปีที่ 1 ก่อน แล้วจึงเติมปีถัดไปด้วยสูตรเสื่อมสภาพ'); return; }
          var hasOther = false;
          for (var i = 2; i <= st.life; i++) COLS.forEach(function (c) { if (inputs[c + '_' + i].value.trim()) hasOther = true; });
          if (hasOther && !confirm('ปีที่ 2–' + st.life + ' มีค่าอยู่แล้ว — ต้องการเขียนทับด้วยค่าจากสูตรเสื่อมสภาพหรือไม่?')) return;
          var fd = new FormData(); fd.append('deg', deg.value.trim() || '0'); fd.append('life', st.life);
          COLS.forEach(function (c) { fd.append(c, r1[c]); });
          fb.disabled = true;
          fetch(st.fillUrl, { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
            .then(function (r) { return r.json(); })
            .then(function (j) {
              fb.disabled = false;
              if (!j.ok) { alert((j.errors || ['เติมไม่สำเร็จ']).join('\n')); return; }
              j.rows.forEach(function (r) { if (r.year < 2) return; COLS.forEach(function (c) { if (r[c] !== '') inputs[c + '_' + r.year].value = r[c]; }); });
              st.flagged = {}; root.__recalc();
            })
            .catch(function (e) { fb.disabled = false; alert('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ' + e); });
        });
      }
      box.appendChild(line);
      var panel = el('div', 'hidden space-y-2');
      var ta = el('textarea', 'inp'); ta.rows = 6; ta.placeholder = 'วางตารางที่คัดลอกมา — แถวละ 1 ปี คอลัมน์: ปีที่ | หน่วย/ปี | ค่าผลประหยัด/ปี | ค่าจัดการ/เดือน | ค่าจัดการ/ปี | ชำระสะสม | ผลประหยัดหน่วยงาน';
      var rb = el('button', 'btn btn-primary', 'อ่านตาราง'); rb.type = 'button';
      var res = el('div');
      panel.appendChild(ta); panel.appendChild(rb); panel.appendChild(res); box.appendChild(panel);
      box.appendChild(el('div', 'text-xs text-muted', 'ไม่ส่งข้อมูลออกนอกเครื่อง — ระบบอ่านข้อความที่วางในเบราว์เซอร์ แล้วให้เลือกว่าคอลัมน์ไหนคืออะไร ก่อนเติมตาราง'));
      pb.addEventListener('click', function () { panel.classList.toggle('hidden'); });
      // ---- วางรูป / เลือกไฟล์รูปตาราง → ครอปเฉพาะส่วนตาราง → OCR อ่านตัวเลข (ในเครื่อง ไม่ส่งออกนอกเครื่อง)
      var ib = el('button', 'btn', 'วางรูป / เลือกไฟล์รูปตาราง (ครอปได้)'); ib.type = 'button';
      line.insertBefore(ib, pb.nextSibling);
      var ipanel = el('div', 'hidden space-y-2'); box.insertBefore(ipanel, panel);
      var drop = el('div', 'dashed text-center'); drop.tabIndex = 0; drop.style.cursor = 'pointer';
      drop.textContent = 'คลิกที่กรอบนี้ แล้วกด Ctrl+V เพื่อวางรูป · หรือลากไฟล์รูปมาวาง · หรือกดเลือกไฟล์';
      var fin = el('input'); fin.type = 'file'; fin.accept = 'image/*'; fin.style.display = 'none';
      var cvWrap = el('div', 'hidden'); cvWrap.style.cssText = 'overflow:auto;max-height:28rem;border:1px solid var(--line,#d1d5db);border-radius:.5rem;background:#f3f4f6';
      var cv = el('canvas'); cv.style.cssText = 'display:block;cursor:crosshair;touch-action:none;max-width:none'; cvWrap.appendChild(cv);
      var hint = el('div', 'text-xs text-muted hidden', 'ลากเมาส์บนรูปเพื่อเลือกเฉพาะส่วนตาราง (แถวปีที่ 1 ถึงปีสุดท้าย รวมคอลัมน์ตัวเลขทั้งหมด ไม่ต้องรวมหัวตาราง) แล้วกด "อ่านตัวเลข"');
      var ibar = el('div', 'flex flex-wrap items-center gap-2 hidden');
      var rd = el('button', 'btn btn-primary', 'อ่านตัวเลขจากส่วนที่เลือก'); rd.type = 'button';
      var rdAll = el('button', 'btn', 'อ่านทั้งภาพ'); rdAll.type = 'button';
      var clr = el('button', 'btn', 'ล้างการเลือก'); clr.type = 'button';
      var zl = el('label', 'text-xs'); zl.textContent = 'ซูมรูป '; var zoom = el('input'); zoom.type = 'range'; zoom.min = '30'; zoom.max = '200'; zoom.value = '100'; zl.appendChild(zoom);
      ibar.appendChild(rd); ibar.appendChild(rdAll); ibar.appendChild(clr); ibar.appendChild(zl);
      var iprog = el('div', 'text-sm hidden'); var ires = el('div');
      [drop, fin, hint, cvWrap, ibar, iprog, ires].forEach(function (x) { ipanel.appendChild(x); });
      ib.addEventListener('click', function () { ipanel.classList.toggle('hidden'); if (!ipanel.classList.contains('hidden')) drop.focus(); });

      var imgEl = null, imgBlob = null, sel = null, view = 1, busy = false;
      function draw() {
        if (!imgEl) return;
        cv.width = Math.round(imgEl.naturalWidth * view); cv.height = Math.round(imgEl.naturalHeight * view);
        var g = cv.getContext('2d'); g.drawImage(imgEl, 0, 0, cv.width, cv.height);
        if (sel) {
          g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, cv.width, cv.height);
          var x = sel.x * view, y = sel.y * view, w = sel.w * view, h = sel.h * view;
          g.drawImage(imgEl, sel.x, sel.y, sel.w, sel.h, x, y, w, h);
          g.strokeStyle = '#7c3aed'; g.lineWidth = 2; g.strokeRect(x, y, w, h);
        }
        rd.disabled = busy || !sel || sel.w < 20 || sel.h < 20; rdAll.disabled = busy;
      }
      function loadBlob(b) {
        if (!b || !/^image\//.test(b.type)) { alert('ไฟล์ที่วางไม่ใช่รูปภาพ'); return; }
        var url = URL.createObjectURL(b), im = new Image();
        im.onload = function () {
          imgEl = im; imgBlob = b; sel = null; ires.innerHTML = ''; iprog.classList.add('hidden');
          view = Math.min(1, 900 / im.naturalWidth); zoom.value = String(Math.round(view * 100));
          cvWrap.classList.remove('hidden'); hint.classList.remove('hidden'); ibar.classList.remove('hidden'); draw();
        };
        im.onerror = function () { alert('เปิดรูปไม่ได้'); };
        im.src = url;
      }
      function imageFrom(items) { var f = Array.prototype.slice.call(items || []).filter(function (x) { return /^image\//.test(x.type); })[0]; return f || null; }
      drop.addEventListener('click', function () { fin.click(); });
      fin.addEventListener('change', function () { if (fin.files && fin.files[0]) loadBlob(fin.files[0]); fin.value = ''; });
      drop.addEventListener('dragover', function (e) { e.preventDefault(); });
      drop.addEventListener('drop', function (e) { e.preventDefault(); var f = imageFrom(e.dataTransfer && e.dataTransfer.files); if (f) loadBlob(f); });
      // วางรูป: ใช้ได้ทั้งโฟกัสที่กรอบ หรืออยู่ในหน้านี้ขณะแผงเปิดอยู่ (ไม่รบกวนช่องพิมพ์ตัวเลข)
      document.addEventListener('paste', function (e) {
        if (ipanel.classList.contains('hidden') || !document.body.contains(ipanel)) return;
        var f = imageFrom(e.clipboardData && e.clipboardData.files); if (!f) return;
        e.preventDefault(); loadBlob(f);
      });
      var drag = null;
      function pt(e) { var r = cv.getBoundingClientRect(); return { x: Math.max(0, Math.min(imgEl.naturalWidth, (e.clientX - r.left) / view * (cv.width / r.width))), y: Math.max(0, Math.min(imgEl.naturalHeight, (e.clientY - r.top) / view * (cv.height / r.height))) }; }
      cv.addEventListener('pointerdown', function (e) { if (!imgEl) return; try { cv.setPointerCapture(e.pointerId); } catch (_) { } drag = pt(e); sel = { x: drag.x, y: drag.y, w: 0, h: 0 }; draw(); });
      cv.addEventListener('pointermove', function (e) { if (!drag) return; var p = pt(e); sel = { x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) }; draw(); });
      cv.addEventListener('pointerup', function () { drag = null; draw(); });
      clr.addEventListener('click', function () { sel = null; draw(); });
      zoom.addEventListener('input', function () { view = +zoom.value / 100; draw(); });
      function cropBlob(cb) {
        if (!sel) { cb(imgBlob); return; }
        var c = document.createElement('canvas'); c.width = Math.round(sel.w); c.height = Math.round(sel.h);
        c.getContext('2d').drawImage(imgEl, sel.x, sel.y, sel.w, sel.h, 0, 0, c.width, c.height);
        c.toBlob(function (b) { cb(b); }, 'image/png');
      }
      function loadOcrLib(cb) {
        if (window.BillOCR && window.BillOCR.readDigitTexts) { cb(null); return; }
        var s = document.createElement('script'); s.src = '/static/ocr/bill-ocr.js';
        s.onload = function () { cb(window.BillOCR && window.BillOCR.readDigitTexts ? null : 'โหลดตัวอ่านตัวเลขไม่สำเร็จ'); };
        s.onerror = function () { cb('โหลดตัวอ่านตัวเลขไม่สำเร็จ — ไม่มีชุด OCR ในโปรแกรมนี้'); };
        document.head.appendChild(s);
      }
      function runOcr(useSel) {
        if (busy || !imgEl) return;
        if (!useSel) sel = null;
        busy = true; draw(); ires.innerHTML = ''; iprog.classList.remove('hidden'); iprog.className = 'text-sm'; iprog.textContent = 'กำลังโหลดตัวอ่านตัวเลข...';
        function done(msg, bad) { busy = false; draw(); iprog.className = 'text-sm ' + (bad ? 'text-bad' : 'text-muted'); iprog.textContent = msg || ''; if (!msg) iprog.classList.add('hidden'); }
        loadOcrLib(function (err) {
          if (err) { done(err, true); return; }
          cropBlob(function (blob) {
            var rowsOf = function (t) { return parseTable(t, st.life).rows.length; };
            window.BillOCR.readDigitTexts(blob, { base: '/static/ocr' }, function (label, p) { iprog.textContent = label + ' ' + Math.round(p * 100) + '%'; }, function (t) { return rowsOf(t) >= st.life; })
              .then(function (texts) {
                var best = null, bn = -1;
                texts.forEach(function (t) { var n = rowsOf(t); if (n > bn) { bn = n; best = t; } });
                if (!best || bn < 1) { done('ไม่พบแถวตัวเลขในภาพ — ลองครอปให้เหลือเฉพาะตาราง (ไม่รวมหัวตาราง) หรือใช้ภาพที่ชัดขึ้น', true); return; }
                done('');
                showTable(best, ires);
              })
              .catch(function (e) { done('อ่านภาพไม่สำเร็จ: ' + (e && e.message ? e.message : e), true); });
          });
        });
      }
      rd.addEventListener('click', function () { runOcr(true); });
      rdAll.addEventListener('click', function () { runOcr(false); });

      rb.addEventListener('click', function () { showTable(ta.value, res); });
      function showTable(text, res) {
        res.innerHTML = '';
        var t = parseTable(text, st.life);
        if (!t.rows.length) { res.appendChild(el('div', 'text-bad', 'ไม่พบแถวตัวเลขในข้อความ — ต้องมีอย่างน้อย 3 ตัวเลขต่อแถว')); return; }
        var map = defaultMap(t.colCount);
        res.appendChild(el('div', 'font-semibold', 'อ่านได้ ' + t.rows.length + ' ปี · ' + t.colCount + ' คอลัมน์ — เลือกว่าคอลัมน์ไหนคืออะไร'));
        var sels = el('div', 'flex flex-wrap gap-2'); var selEl = {};
        [['kwh', 'หน่วย/ปี *'], ['savings', 'ค่าผลประหยัด/ปี'], ['feeMonth', 'ค่าจัดการ/เดือน'], ['feeYear', 'ค่าจัดการ/ปี'], ['feeCum', 'ชำระสะสม'], ['agency', 'ผลประหยัดหน่วยงาน/ปี']].forEach(function (p) {
          var lb = el('label', 'text-xs'); lb.appendChild(el('span', 'lbl', p[1]));
          var s = el('select', 'inp'); if (p[0] !== 'kwh') { var o0 = el('option', '', '— ไม่มี —'); o0.value = ''; s.appendChild(o0); }
          for (var i = 0; i < t.colCount; i++) { var o = el('option', '', 'คอลัมน์ ' + (i + 1) + ' (ปี 1 = ' + (t.rows[0].cols[i] || '-') + ')'); o.value = i; s.appendChild(o); }
          s.value = map[p[0]] == null ? '' : String(map[p[0]]);
          s.addEventListener('change', function () { map[p[0]] = s.value === '' ? null : +s.value; renderPrev(); });
          selEl[p[0]] = s; lb.appendChild(s); sels.appendChild(lb);
        });
        res.appendChild(sels);
        var prev = el('div', 'overflow-x-auto'); prev.style.maxHeight = '15rem'; prev.style.overflowY = 'auto'; res.appendChild(prev);
        var act = el('div', 'flex gap-2');
        var ap = el('button', 'btn btn-primary', 'ใช้ค่าชุดนี้เติมตาราง'); ap.type = 'button';
        var cc = el('button', 'btn', 'ยกเลิก'); cc.type = 'button';
        act.appendChild(ap); act.appendChild(cc); res.appendChild(act);
        var chk;
        function renderPrev() {
          chk = checkTable(t, map, st.life);
          var h = '<table class="tbl text-xs"><thead><tr><th>ปีที่</th>';
          for (var i = 0; i < t.colCount; i++) h += '<th>คอลัมน์ ' + (i + 1) + '</th>';
          h += '<th>ผลตรวจ</th></tr></thead><tbody>';
          t.rows.forEach(function (r) {
            var m = chk.rows[r.yearNo];
            h += '<tr' + (m ? ' class="warn-row"' : '') + '><td class="text-center">' + r.yearNo + '</td>' + r.cols.map(function (c) { return '<td class="num">' + c.replace(/</g, '&lt;') + '</td>'; }).join('') + '<td>' + (m ? '⚠ ' + m : '✓') + '</td></tr>';
          });
          h += '</tbody></table>';
          if (chk.summary.length) h += '<div class="text-xs text-warn">' + chk.summary.join(' · ') + '</div>';
          prev.innerHTML = h;
        }
        renderPrev();
        cc.addEventListener('click', function () { res.innerHTML = ''; });
        ap.addEventListener('click', function () {
          var pick = function (r, i) { return i == null || r.cols[i] == null ? '' : r.cols[i]; };
          t.rows.forEach(function (r) {
            if (r.yearNo > st.life) return;
            inputs['kwh_' + r.yearNo].value = pick(r, map.kwh);
            inputs['savings_' + r.yearNo].value = pick(r, map.savings);
            inputs['fee_' + r.yearNo].value = pick(r, map.feeYear);
            inputs['agency_' + r.yearNo].value = pick(r, map.agency);
          });
          st.flagged = {};
          Object.keys(chk.rows).forEach(function (k) { if (chk.rows[k]) st.flagged[k] = true; });
          root.__recalc(); res.innerHTML = '';
          res.appendChild(el('div', 'text-ok', 'เติมค่าแล้ว ' + t.rows.length + ' ปี — ตรวจแถวที่มีเครื่องหมาย ⚠ เทียบกับต้นฉบับอีกครั้งก่อนบันทึก'));
          if (res.parentNode === panel) panel.classList.remove('hidden');
        });
      }
      if (window.PJ && window.PJ.initHelp) window.PJ.initHelp(box);
      setTimeout(function () { if (window.PJ && window.PJ.initAll) window.PJ.initAll(box); }, 0);
      return box;
    }

    build();
    if (st.locked && !st.editing) { var a = $('[data-forecast-actions]', root.parentNode); if (a) a.classList.add('hidden'); }
  }

  window.ForecastEditor = { init: init };
  function all() { $$('[data-forecast]').forEach(init); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', all); else all();
})();
