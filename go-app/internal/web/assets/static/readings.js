// หน้ากรอกเลขมิเตอร์: คำนวณสด (เรียก /readings/preview ที่คำนวณด้วย Go), OCR วางภาพ/PDF, หัวตารางเอกสาร, ตรวจแล้ว/ยกเลิกบิล
(function () {
  'use strict';
  var cfgEl = document.getElementById('rd-config');
  var form = document.getElementById('rd-form');
  var cfg = null;
  try { cfg = cfgEl ? JSON.parse(cfgEl.textContent) : null; } catch (e) { cfg = null; }
  if (cfg && !cfg.meters) cfg.meters = [];

  // ---------------------------------------------------------------- ตัวช่วย
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function post(url, params) {
    return fetch(url, { method: 'POST', headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: params instanceof URLSearchParams ? params.toString() : new URLSearchParams(params).toString(), credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { throw new Error('เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (' + r.status + ')'); }); });
  }
  function showResult(el, r) {
    if (!el) return;
    el.className = 'text-sm ' + (r.ok ? 'text-ok' : 'text-bad');
    var h = esc(r.message || '');
    (r.errors || []).forEach(function (e) { h += '<div>• ' + esc(e) + '</div>'; });
    el.innerHTML = h;
    el.hidden = !h;
  }

  // ---------------------------------------------------------------- ปุ่ม "?" คำอธิบายวิธีคำนวณ
  var helpPop = null;
  function closeHelp() { if (helpPop) { helpPop.remove(); helpPop = null; } }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.rd-help');
    if (!b) { if (!(e.target.closest && e.target.closest('.rd-helppop'))) closeHelp(); return; }
    e.preventDefault(); e.stopPropagation();
    var had = helpPop && helpPop._for === b; closeHelp(); if (had) return;
    var txt = (cfg && cfg.help && cfg.help[b.dataset.help]) || '';
    if (!txt) return;
    var r = b.getBoundingClientRect(), W = 320;
    var pop = document.createElement('div'); pop.className = 'rd-helppop'; pop.textContent = txt; pop._for = b;
    pop.style.left = Math.max(8, Math.min(r.left - W / 2, window.innerWidth - W - 8)) + 'px';
    pop.style.top = (r.bottom + 6) + 'px';
    document.body.appendChild(pop); helpPop = pop;
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeHelp(); });
  window.addEventListener('scroll', closeHelp, true);
  window.addEventListener('resize', closeHelp);

  // ---------------------------------------------------------------- ช่องวันที่ภาษาไทย (พิมพ์ วว/ดด/ปปปป พ.ศ. หรือเลือกจากปฏิทิน) — ค่าส่งเป็น YYYY-MM-DD
  var MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  var DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
  var WD = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function parseIso(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; }
  function toIso(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }
  function daysIn(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  function toTyped(v) { var p = parseIso(v); return p ? pad(p.d) + '/' + pad(p.m + 1) + '/' + (p.y + 543) : ''; }
  function toLong(v) { var p = parseIso(v); if (!p) return ''; return 'วัน' + WD[new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()] + 'ที่ ' + p.d + ' ' + MONTHS[p.m] + ' ' + (p.y + 543); }
  function parseTyped(s) {
    var t = (s || '').trim(); if (!t) return '';
    if (parseIso(t)) return t;
    var m = /^(\d{1,2})[\/.\-\s](\d{1,2})[\/.\-\s](\d{2,4})$/.exec(t); if (!m) return null;
    var d = +m[1], mo = +m[2] - 1, y = +m[3];
    if (y < 100) y += 2500; if (y > 2400) y -= 543;
    if (mo < 0 || mo > 11 || d < 1 || d > daysIn(y, mo)) return null;
    return toIso(y, mo, d);
  }
  function buildDate(box) {
    var name = box.dataset.name, iso = box.dataset.value || '', disabled = box.dataset.disabled === '1', required = box.dataset.required === '1';
    box.innerHTML = '<input type="hidden" name="' + esc(name) + '"><div class="rd-dflex"><input class="inp rd-dtxt" inputmode="numeric" placeholder="วว/ดด/ปปปป (พ.ศ.)"><button type="button" class="btn rd-cal" title="เลือกจากปฏิทิน" aria-label="เปิดปฏิทิน" style="padding:4px 8px">📅</button></div><div class="rd-long"></div><div class="rd-err" hidden>รูปแบบวันที่ไม่ถูกต้อง (เช่น 21/10/2569)</div>';
    var hid = $('input[type=hidden]', box), txt = $('.rd-dtxt', box), btn = $('.rd-cal', box), lng = $('.rd-long', box), err = $('.rd-err', box);
    var pop = null, today = new Date(), p0 = parseIso(iso), view = { y: p0 ? p0.y : today.getFullYear(), m: p0 ? p0.m : today.getMonth() };
    txt.disabled = btn.disabled = disabled;
    function render() { hid.value = iso; txt.value = toTyped(iso); lng.textContent = iso ? toLong(iso) : ''; txt.classList.remove('bad'); err.hidden = true; }
    function fire() { hid.dispatchEvent(new Event('change', { bubbles: true })); }
    function commit(v, notify) { iso = v; var p = parseIso(v); if (p) view = { y: p.y, m: p.m }; render(); if (notify !== false) fire(); }
    box.rdSet = function (v) { commit(v); };
    box.rdGet = function () { return iso; };
    render();
    txt.addEventListener('input', function () {
      var v = parseTyped(txt.value);
      if (v !== null && (v === '' || txt.value.replace(/\D/g, '').length >= 6)) {
        iso = v; hid.value = v; lng.textContent = v ? toLong(v) : ''; txt.classList.remove('bad'); err.hidden = true;
        var p = parseIso(v); if (p) view = { y: p.y, m: p.m };
        fire();
      }
    });
    txt.addEventListener('blur', function () {
      var v = parseTyped(txt.value);
      if (v === null) { txt.classList.add('bad'); err.hidden = false; lng.textContent = ''; } else commit(v, v !== iso);
    });
    function closePop() { if (pop) { pop.remove(); pop = null; document.removeEventListener('mousedown', outside); } }
    function outside(e) { if (!box.contains(e.target)) closePop(); }
    function drawPop() {
      if (!pop) return;
      var first = new Date(Date.UTC(view.y, view.m, 1)).getUTCDay(), n = daysIn(view.y, view.m);
      var todayIso = toIso(today.getFullYear(), today.getMonth(), today.getDate());
      var yrs = []; for (var y = today.getFullYear() - 6; y <= today.getFullYear() + 30; y++) yrs.push(y); if (yrs.indexOf(view.y) < 0) yrs.push(view.y); yrs.sort(function (a, b) { return a - b; });
      var h = '<div class="rd-chead"><button type="button" class="btn" data-n="-1" style="padding:2px 8px">‹</button>' +
        '<select class="inp" data-r="m" style="padding:2px 4px;flex:1;min-width:0">' + MONTHS.map(function (m, i) { return '<option value="' + i + '"' + (i === view.m ? ' selected' : '') + '>' + m + '</option>'; }).join('') + '</select>' +
        '<select class="inp" data-r="y" style="padding:2px 4px;width:5.25rem;flex:none">' + yrs.map(function (y) { return '<option value="' + y + '"' + (y === view.y ? ' selected' : '') + '>' + (y + 543) + '</option>'; }).join('') + '</select>' +
        '<button type="button" class="btn" data-n="1" style="padding:2px 8px">›</button></div><div class="rd-cgrid">';
      DAYS.forEach(function (d) { h += '<div class="dh">' + d + '</div>'; });
      for (var i = 0; i < first; i++) h += '<div></div>';
      for (var d = 1; d <= n; d++) {
        var v = toIso(view.y, view.m, d), c = [];
        if (v === iso) c.push('sel'); else if (v === todayIso) c.push('today'); else if ((first + d - 1) % 7 === 0) c.push('sun');
        h += '<button type="button" data-d="' + v + '" class="' + c.join(' ') + '">' + d + '</button>';
      }
      h += '</div><div class="rd-cfoot"><button type="button" class="rd-link" data-t="today">วันนี้</button>' + (required ? '' : '<button type="button" class="rd-link text-muted" data-t="clear">ล้างค่า</button>') + '<button type="button" class="rd-link text-muted" data-t="close">ปิด</button></div>';
      pop.innerHTML = h;
    }
    btn.addEventListener('click', function () {
      if (pop) { closePop(); return; }
      pop = document.createElement('div'); pop.className = 'rd-calpop'; box.appendChild(pop);
      document.addEventListener('mousedown', outside); drawPop();
    });
    box.addEventListener('click', function (e) {
      if (!pop) return;
      var t = e.target.closest('button'); if (!t || !pop.contains(t)) return;
      if (t.dataset.n) { var s = +t.dataset.n; view = { y: view.y + Math.floor((view.m + s) / 12), m: (((view.m + s) % 12) + 12) % 12 }; drawPop(); }
      else if (t.dataset.d) { commit(t.dataset.d); closePop(); }
      else if (t.dataset.t === 'today') { commit(toIso(today.getFullYear(), today.getMonth(), today.getDate())); closePop(); }
      else if (t.dataset.t === 'clear') { commit(''); closePop(); }
      else if (t.dataset.t === 'close') closePop();
    });
    box.addEventListener('change', function (e) {
      if (!pop || !e.target.matches('select[data-r]')) return;
      e.stopPropagation();
      if (e.target.dataset.r === 'm') view.m = +e.target.value; else view.y = +e.target.value;
      drawPop();
    }, true);
  }
  $$('.rd-date').forEach(buildDate);

  if (!cfg || !form) { initHeader(); return; }

  // ---------------------------------------------------------------- สถานะมิเตอร์แต่ละเครื่อง (แสดง/ซ่อน/ปิดช่อง)
  var locked = form.dataset.locked === '1';
  var ocrFlags = {}, ocrDoc = null;

  function flag(tb, name) { var c = $('input[data-flag=' + name + ']', tb); return c ? c.checked : false; }
  function syncMeter(tb) {
    var base = tb.dataset.baselock === '1' || locked;
    var problem = flag(tb, 'problem'), reset = flag(tb, 'reset'), prevov = flag(tb, 'prevov'), remove = flag(tb, 'remove');
    var canov = tb.dataset.canov === '1', first = tb.dataset.first === '1', active = tb.dataset.active === '1';
    var showPrev = prevov && canov, showInit = first && active && !showPrev;
    var dis = base || remove;
    var rc = $('input[data-flag=reset]', tb);
    if (problem && rc && rc.checked) { rc.checked = false; reset = false; }
    $$('input[data-flag]', tb).forEach(function (c) {
      if (c.dataset.flag === 'remove') c.disabled = base;
      else if (c.dataset.flag === 'reset') c.disabled = dis || problem;
      else c.disabled = dis;
    });
    $$('input[data-field]', tb).forEach(function (i) {
      var f = i.dataset.field;
      i.disabled = dis;
      if (f === 'prev') i.hidden = !showPrev;
      else if (f === 'init') i.hidden = !showInit;
      else if (f === 'latest') i.hidden = problem;
      else if (f === 'manual') i.hidden = !problem;
    });
    $$('[data-role=prevtext]', tb).forEach(function (d) { d.hidden = showPrev || showInit; });
    $$('[data-role=nolatest]', tb).forEach(function (d) { d.hidden = !problem; });
    $$('[data-role=usage]', tb).forEach(function (d) { d.hidden = problem; });
    var pn = $('[data-role=problem-note]', tb); if (pn) pn.hidden = !problem;
    var rr = $('[data-role=resetrow]', tb); if (rr) rr.hidden = !reset;
  }
  $$('tbody.rd-meter').forEach(syncMeter);

  // ---------------------------------------------------------------- ไฮไลต์ช่องตามผลอ่านภาพ
  var FLAGTXT = { ok: 'อ่านได้ชัด', mismatch: 'อ่านได้ชัด (แต่เลขครั้งก่อนในเอกสารไม่ตรงกับระบบ — ดูผลตรวจ)', uncertain: 'ไม่มั่นใจ — ดูภาพแล้วแก้', unreadable: 'อ่านไม่ได้ — กรอกเอง' };
  function paintFlags() {
    $$('tbody.rd-meter').forEach(function (tb) {
      var id = tb.dataset.meter;
      $$('input[data-field=latest],input[data-field=init]', tb).forEach(function (i) {
        var key = id + '_' + i.dataset.k + (i.dataset.field === 'init' ? '_init' : ''), f = ocrFlags[key];
        i.classList.remove('rd-amber', 'rd-green');
        if (f === 'uncertain' || f === 'unreadable') i.classList.add('rd-amber');
        else if (f) i.classList.add('rd-green');
        if (i.dataset.field === 'latest') { if (f) i.title = 'จากการอ่านภาพ: ' + FLAGTXT[f]; else i.removeAttribute('title'); }
      });
    });
  }

  // ---------------------------------------------------------------- คำนวณสดผ่านเซิร์ฟเวอร์
  var calcBox = $('#rd-calc'), persist = $('#rd-persist'), anomalyBox = $('#rd-anomaly'), noteBox = $('#rd-note');
  function placeSlots() {
    var sa = $('[data-slot=anomaly]', calcBox), sn = $('[data-slot=note]', calcBox);
    if (sa) sa.appendChild(anomalyBox);
    if (sn) sn.appendChild(noteBox);
  }
  placeSlots();
  var seq = 0, timer = null, lastComplete = form.dataset.complete === '1';
  function schedule(ms) { if (locked) return; clearTimeout(timer); timer = setTimeout(runPreview, ms == null ? 250 : ms); }
  function runPreview() {
    if (locked) return Promise.resolve();
    var my = ++seq;
    var fd = new URLSearchParams(new FormData(form));
    fd.set('verify', ocrDoc ? '1' : '0');
    return post('/readings/preview', fd).then(function (j) {
      if (my !== seq || !j.ok) return;
      applyPreview(j);
    }).catch(function () { /* เครือข่ายขัดข้อง: คงค่าเดิมไว้ */ });
  }
  function applyPreview(j) {
    Object.keys(j.meters).forEach(function (id) {
      var tb = $('tbody.rd-meter[data-meter="' + id + '"]'); if (!tb) return;
      var m = j.meters[id];
      $$('[data-role=prevtext]', tb).forEach(function (d) { d.textContent = m.prev[d.dataset.k]; });
      $$('[data-role=usage]', tb).forEach(function (d) { d.textContent = m.kwh[d.dataset.k]; });
      var set = function (r, v) { var e = $('[data-role=' + r + ']', tb); if (e) e.textContent = v; };
      set('ptotal', m.prevTotal); set('ltotal', m.latestTotal); set('utotal', m.usageTotal);
      var st = $('[data-role=status]', tb); if (st) { st.textContent = m.statusLabel; st.className = m.cls; }
      $$('input[data-field=latest]', tb).forEach(function (i) { i.classList.toggle('rd-red', m.neg.indexOf(i.dataset.k) >= 0); });
    });
    persist.appendChild(anomalyBox); persist.appendChild(noteBox);
    calcBox.innerHTML = j.html;
    placeSlots();
    anomalyBox.hidden = !j.anomaly;
    var w = $('#rd-anomaly-word'); if (w) w.textContent = j.anomalyWord || '';
    var rg = $('#rd-range'); if (rg) rg.textContent = j.rangeText;
    var hr = $('#rd-header tr[data-key=readDate]');
    if (hr && !hr.classList.contains('rd-ov')) { hr.dataset.auto = j.readDateText; hr.dataset.value = j.readDateText; var hv = $('.rd-hval', hr); if (hv) hv.textContent = j.readDateText; }
    lastComplete = !!j.complete;
    var vb = $('#rd-verify[data-verified="1"]'); if (vb) vb.disabled = !lastComplete || cfg.readOnly;
    if (j.prog && ocrDoc) renderCheck(j.prog);
  }
  form.addEventListener('input', function (e) {
    var t = e.target; if (!t.name) return;
    if (t.dataset && (t.dataset.field === 'latest' || t.dataset.field === 'init')) {
      var key = t.closest('tbody').dataset.meter + '_' + t.dataset.k + (t.dataset.field === 'init' ? '_init' : '');
      if (ocrFlags[key]) { delete ocrFlags[key]; paintFlags(); }
    }
    schedule();
  });
  form.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset && t.dataset.flag) syncMeter(t.closest('tbody'));
    if (t.name) schedule(50);
  });

  // ---------------------------------------------------------------- บันทึก
  var resEl = $('#rd-result');
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (locked) return;
    var btn = $('#rd-save'); btn.disabled = true; btn.textContent = 'กำลังบันทึก...';
    post('/readings/save', new URLSearchParams(new FormData(form))).then(function (r) {
      if (r.ok) { location.reload(); return; }
      showResult(resEl, r); btn.disabled = false; btn.textContent = 'บันทึก';
    }).catch(function (er) { showResult(resEl, { ok: false, errors: [er.message] }); btn.disabled = false; btn.textContent = 'บันทึก'; });
  });
  function doPost(url, params, btn) {
    if (btn) btn.disabled = true;
    return post(url, params).then(function (r) {
      if (r.ok) { location.reload(); return; }
      showResult(resEl, r); if (btn) btn.disabled = false;
    }).catch(function (er) { showResult(resEl, { ok: false, errors: [er.message] }); if (btn) btn.disabled = false; });
  }
  var vbtn = $('#rd-verify');
  if (vbtn) vbtn.addEventListener('click', function () { doPost('/readings/verify', { siteId: cfg.siteId, period: cfg.period, verified: vbtn.dataset.verified }, vbtn); });

  // แก้ไข/ยกเลิกบิล
  var open = $('#rd-bill-open'), pop = $('#rd-bill-pop');
  if (open && pop) {
    open.addEventListener('click', function () { pop.hidden = !pop.hidden; });
    $('#rd-bill-close').addEventListener('click', function () { pop.hidden = true; });
    var reason = $('#rd-cancel-reason'), cbtn = $('#rd-cancel');
    reason.addEventListener('input', function () { cbtn.disabled = !reason.value.trim() || cbtn.dataset.needunlock === '1'; });
    cbtn.addEventListener('click', function () {
      if (window.confirm('ยืนยันยกเลิกบิลงวด ' + cfg.period + '?\nเหตุผล: ' + reason.value)) doPost('/readings/cancel', { siteId: cfg.siteId, period: cfg.period, reason: reason.value.trim() }, cbtn);
    });
    var ul = $('#rd-unlock2'); if (ul) ul.addEventListener('click', function () { doPost('/readings/verify', { siteId: cfg.siteId, period: cfg.period, verified: '0' }, ul); });
  }
  var rb = $('#rd-restore');
  if (rb) rb.addEventListener('click', function () { if (window.confirm('กู้คืนบิลงวดนี้กลับเป็นข้อมูลเดิมก่อนยกเลิก?')) doPost('/readings/restore', { auditId: rb.dataset.audit }, rb); });

  // ---------------------------------------------------------------- หัวตารางเอกสาร (แก้เฉพาะงวดนี้)
  function initHeader() {
    var box = $('#rd-header'); if (!box || !cfg) return;
    var msg = $('#rd-hdr-msg');
    function setMsg(ok, t) { msg.hidden = false; msg.className = 'mt-2 text-sm ' + (ok ? 'text-ok' : 'text-bad'); msg.textContent = t; }
    function edit(tr, on) { $('.rd-hview', tr).hidden = on; $('.rd-hedit', tr).hidden = !on; }
    function update(tr, r) {
      tr.dataset.value = r.value; tr.dataset.auto = r.auto;
      tr.classList.toggle('rd-ov', r.override);
      var hv = $('.rd-hval', tr), sh = $('.rd-hshort', tr);
      hv.textContent = r.value; hv.classList.toggle('font-semibold', r.override);
      if (sh) { hv.hidden = !r.override; sh.hidden = r.override; var f = $('.rd-hfull', sh); if (f) f.textContent = r.value; } else hv.hidden = false;
      var note = $('.rd-hnote', tr); note.hidden = !r.override; $('.rd-hauto', tr).textContent = r.auto;
      var clr = $('[data-act=hclear]', tr); if (clr) clr.hidden = !r.override;
      var c = $('#rd-hdr-count'); c.hidden = !r.count; $('span', c).textContent = r.count;
    }
    function save(tr, clear) {
      var p = { siteId: cfg.siteId, period: cfg.period, key: tr.dataset.key };
      if (clear) p.clear = '1'; else p.value = $('.rd-hinp', tr).value;
      post('/readings/header', p).then(function (r) {
        if (r.ok) { update(tr, r); edit(tr, false); setMsg(true, r.message || 'บันทึกแล้ว'); }
        else setMsg(false, (r.errors || ['บันทึกไม่ได้']).join(' · '));
      }).catch(function (e) { setMsg(false, e.message); });
    }
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      var tr = b.closest('tr'), a = b.dataset.act;
      if (a === 'hedit') { $('.rd-hinp', tr).value = tr.dataset.value; edit(tr, true); msg.hidden = true; $('.rd-hinp', tr).focus(); }
      else if (a === 'hcancel') edit(tr, false);
      else if (a === 'hsave') save(tr, false);
      else if (a === 'hclear') save(tr, true);
    });
    box.addEventListener('keydown', function (e) {
      if (!e.target.classList.contains('rd-hinp')) return;
      var tr = e.target.closest('tr');
      if (e.key === 'Enter') { e.preventDefault(); save(tr, false); } else if (e.key === 'Escape') edit(tr, false);
    });
  }
  initHeader();

  // ---------------------------------------------------------------- ผลตรวจเอกสาร (BillCheckPanel)
  var checkBox = $('#rd-check'), onlyIssues = true, lastProg = null;
  var ST = { ok: 'ตรง', mismatch: 'ไม่ตรง', uncertain: 'ไม่มั่นใจ', unreadable: 'อ่านไม่ได้' };
  function clean(s) { return String(s || '').replace(/,/g, '').trim(); }
  function stateOf(id, k, suffix) { var f = ocrFlags[id + '_' + k + (suffix || '')]; return !f ? 'manual' : (f === 'ok' || f === 'mismatch') ? 'ok' : f; }
  var TK3 = ['on', 'off', 'hol'];
  function aggMeterOf(ms) {
    if (!ms.length) return null;
    function sumT(f) { var o = {}; for (var i = 0; i < 3; i++) { var k = TK3[i], t = 0; for (var j = 0; j < ms.length; j++) { var v = f(ms[j], k); if (v == null || v === '') { o = null; break; } t += Math.round(Number(v) * 10000); } if (!o) return null; o[k] = (t / 10000).toFixed(4); } return o; }
    // ผลรวมรายอัตรา: ถ้ายังมีเครื่องที่ไม่ได้กรอก ช่องนั้น = null (ต้องเป็น object เสมอ — ตัวตรวจเอกสารอ่าน .on/.off/.hol)
    function sumPer(f) { var o = {}; TK3.forEach(function (k) { var t = 0, ok = true; for (var j = 0; j < ms.length; j++) { var v = f(ms[j], k); if (v == null || v === '') { ok = false; break; } t += Math.round(Number(v) * 10000); } o[k] = ok ? (t / 10000).toFixed(4) : null; }); return o; }
    function worst(f) { var o = {}; TK3.forEach(function (k) { var w = 'ok'; ms.forEach(function (m) { var s = f(m, k); if (s === 'unreadable') w = 'unreadable'; else if (s === 'uncertain' && w !== 'unreadable') w = 'uncertain'; else if (s === 'manual' && w === 'ok') w = 'manual'; }); o[k] = w; }); return o; }
    var first = ms.every(function (m) { return m.firstReading; });
    return { meterNo: 'รวม', name: 'รวม ' + ms.length + ' เครื่อง', firstReading: first,
      previous: sumT(function (m, k) { return m.previous && m.previous[k]; }),
      latest: sumPer(function (m, k) { return m.latest && m.latest[k]; }),
      kwh: sumT(function (m, k) { return m.kwh && m.kwh[k]; }),
      lastKwh: sumT(function (m, k) { return m.lastKwh && m.lastKwh[k]; }),
      latestState: worst(function (m, k) { return m.latestState[k]; }),
      previousState: first ? worst(function (m, k) { return (m.previousState || {})[k]; }) : undefined,
      previousFrom: ms[0].previousFrom };
  }
  function renderCheck(prog) {
    lastProg = prog;
    var B = window.BillOCR; if (!B || !ocrDoc) return;
    prog.meters.forEach(function (pm) {
      var tb = $('tbody.rd-meter[data-meter="' + pm.meterId + '"]');
      var val = function (k) { var i = tb && $('input[data-field=latest][data-k=' + k + ']', tb); var v = i ? clean(i.value) : ''; return v && isFinite(Number(v)) ? v : null; };
      pm.latest = { on: val('on'), off: val('off'), hol: val('hol') };
      pm.latestState = { on: stateOf(pm.meterId, 'on'), off: stateOf(pm.meterId, 'off'), hol: stateOf(pm.meterId, 'hol') };
      if (pm.firstReading) pm.previousState = { on: stateOf(pm.meterId, 'on', '_init'), off: stateOf(pm.meterId, 'off', '_init'), hol: stateOf(pm.meterId, 'hol', '_init') };
    });
    // สถานที่ที่หน้าแรกของเอกสารเป็นยอดรวมหลายเครื่อง: เครื่องวัดเสมือน "รวม" = ผลรวมทุกเครื่อง (ใช้เทียบกับแถวรวมของหน้าแรก)
    prog.aggMeter = cfg.aggregate ? aggMeterOf(prog.meters) : null;
    var items, n;
    try { items = B.verify(ocrDoc, prog); n = B.countChecks(items); }
    catch (e) { checkBox.innerHTML = '<div class="rd-box rd-box-bad">ตรวจเอกสารไม่สำเร็จ (ข้อผิดพลาดของโปรแกรม): ' + esc(e && e.message ? e.message : e) + ' — กรุณาแจ้งผู้พัฒนา พร้อมไฟล์ที่ใช้</div>'; checkBox.hidden = false; return; }
    var shown = onlyIssues ? items.filter(function (i) { return i.status !== 'ok' || i.anomaly; }) : items;
    var groups = []; shown.forEach(function (i) { if (groups.indexOf(i.group) < 0) groups.push(i.group); });
    var verdict = n.mismatch > 0 ? ['rd-box-bad', 'เอกสารไม่ตรงกับที่โปรแกรมคำนวณ ' + n.mismatch + ' รายการ — เอกสารน่าจะผิด: ตรวจ/แก้ไฟล์ แล้ววางภาพใหม่']
      : n.uncertain + n.unreadable > 0 ? ['rd-box-orange', 'ยังไม่พบจุดที่ไม่ตรง แต่มี ' + (n.uncertain + n.unreadable) + ' รายการที่ต้องดูกับภาพ (อ่านไม่ชัด) — แก้เลขล่าสุดที่ขึ้นสีเหลืองให้ถูก ผลตรวจจะคำนวณใหม่ทันที']
        : ['rd-box-ok', 'เอกสารตรงกับที่โปรแกรมคำนวณทุกส่วน ✓'];
    var h = '<div class="flex flex-wrap items-center gap-2"><h2 style="margin:0">ผลตรวจเอกสารบริษัท เทียบกับที่โปรแกรมคำนวณ<button type="button" class="rd-help" data-help="billCheck">?</button></h2>';
    ['ok', 'mismatch', 'uncertain', 'unreadable'].forEach(function (s) { h += '<span class="rd-chk-st rd-st-' + s + '">' + ST[s] + ' ' + n[s] + '</span>'; });
    if (n.anomaly > 0) h += '<span class="rd-chk-st rd-st-anomaly">ผิดปกติ ' + n.anomaly + '</span>';
    h += '<label class="ml-auto flex items-center gap-1 text-sm"><input type="checkbox" id="rd-only"' + (onlyIssues ? ' checked' : '') + '> แสดงเฉพาะรายการที่ต้องดู</label><button type="button" class="btn" id="rd-check-close">ปิดผลตรวจ</button></div>';
    h += '<div class="rd-box ' + verdict[0] + ' font-medium" style="margin-top:.75rem">' + esc(verdict[1]) + '</div>';
    h += '<p class="text-xs text-muted" style="margin:.5rem 0">โปรแกรมใช้ <b>เลขล่าสุด</b> จากเอกสาร (PDF/ภาพ) + <b>เลขครั้งก่อนในระบบ</b> แล้วคำนวณหน่วย ค่าจัดการ และส่วนแบ่งเอง จากนั้นเทียบกับตัวเลขในเอกสารทุกช่อง · <b>ไม่ตรง</b> = ตัวเลขในเอกสารอ่านได้ชัดแต่ไม่เท่ากับที่คำนวณ · <b>ไม่มั่นใจ</b> = ต่างกันแบบที่อาจเป็นการอ่านภาพพลาด ให้ดูภาพ · <b>ผิดปกติ</b> = หน่วยต่างจากงวดก่อนเกิน ±50%</p>';
    if (!shown.length) h += '<div class="text-sm text-ok">ไม่มีรายการที่ต้องดู</div>';
    else {
      h += '<div class="max-h-480"><table class="tbl rd-checktbl"><thead><tr><th>รายการ</th><th>ในเอกสาร</th><th>โปรแกรมคำนวณ / ในระบบ</th><th>ผล</th><th>รายละเอียด</th></tr></thead><tbody>';
      groups.forEach(function (g) {
        h += '<tr><td colspan="5" style="background:#f9fafb;font-weight:600">' + esc(g) + '</td></tr>';
        shown.filter(function (i) { return i.group === g; }).forEach(function (i) {
          h += '<tr class="' + (i.status === 'mismatch' ? 'bad' : '') + '"><td>' + esc(i.label) + '</td><td class="num">' + esc(B.showValue(i.doc, i.dp)) + '</td><td class="num font-semibold">' + esc(B.showValue(i.prog, i.dp)) + '</td><td class="whitespace-nowrap"><span class="rd-chk-st rd-st-' + i.status + '">' + ST[i.status] + '</span>' + (i.anomaly ? ' <span class="rd-chk-st rd-st-anomaly">ผิดปกติ</span>' : '') + '</td><td style="max-width:28rem">' + esc([i.note, i.anomaly].filter(Boolean).join(' · ')) + '</td></tr>';
        });
      });
      h += '</tbody></table></div>';
    }
    checkBox.innerHTML = h; checkBox.hidden = false;
  }
  checkBox.addEventListener('change', function (e) { if (e.target.id === 'rd-only') { onlyIssues = e.target.checked; if (lastProg) renderCheck(lastProg); } });
  checkBox.addEventListener('click', function (e) { if (e.target.id === 'rd-check-close') { ocrDoc = null; checkBox.hidden = true; checkBox.innerHTML = ''; } });

  // ---------------------------------------------------------------- OCR วางภาพ/PDF ของบริษัท (โหลดสคริปต์เฉพาะเมื่อมีไฟล์ — ถ้าโหลดไม่ได้ ปุ่มจะไม่แสดง)
  var ocrSec = $('#rd-ocr');
  if (ocrSec) {
    var s = document.createElement('script');
    s.src = cfg.ocrBase + '/bill-ocr.js';
    s.onload = function () { if (window.BillOCR) { ocrSec.hidden = false; initOcr(); } };
    s.onerror = function () { /* ไม่มีชุด OCR — ซ่อนต่อไป */ };
    document.head.appendChild(s);
  }
  function initOcr() {
    var out = $('#rd-ocr-out'), file = $('#rd-ocr-file'), drop = $('#rd-ocr-drop'), busy = false;
    var B = window.BillOCR;
    function val(name) { var i = form.elements[name]; return i ? i.value : ''; }
    function setVal(name, v) { var i = form.elements[name]; if (i) i.value = v; }
    function same(x, y) { var a = Number(clean(x)), b = Number(clean(y)); return isFinite(a) && isFinite(b) ? a === b : String(x).trim() === String(y).trim(); }
    var TL = { on: 'A On', off: 'B Off', hol: 'C Hol' };
    // เติมเฉพาะช่องที่ยังว่าง — ช่องที่มีค่าและต่างจากเอกสาร ห้ามแก้ให้ ให้แจ้งไว้ (ผลตรวจจะขึ้น "ไม่ตรง")
    function applyOcr(a) {
      ocrDoc = a.doc;
      var kept = [], filled = 0, flags = Object.assign({}, a.flags);
      function fill(meterId, field, vals, what) {
        var tb = $('tbody.rd-meter[data-meter="' + meterId + '"]'); if (!tb) return;
        var no = (cfg.meters.filter(function (m) { return m.meterId === meterId; })[0] || {}).meterNo || '';
        Object.keys(vals).forEach(function (k) {
          var v = vals[k]; if (!v) return;
          var inp = $('input[data-field=' + field + '][data-k=' + k + ']', tb); if (!inp) return;
          if (!inp.value.trim()) { inp.value = v; filled++; }
          else if (!same(inp.value, v)) { kept.push(no + ' ' + TL[k] + ' ' + what + ': ในฟอร์ม ' + inp.value + ' · เอกสาร ' + v); flags[meterId + '_' + k + (field === 'init' ? '_init' : '')] = 'mismatch'; }
        });
      }
      Object.keys(a.latest).forEach(function (id) { fill(id, 'latest', a.latest[id], 'เลขล่าสุด'); });
      Object.keys(a.init).forEach(function (id) { fill(id, 'init', a.init[id], 'เลขครั้งก่อน'); });
      ocrFlags = flags; paintFlags();
      var rdBox = $('.rd-date[data-name=readDate]'), cur = rdBox.rdGet();
      if (a.readDate && a.readDate !== cur) {
        if (!cfg.savedReadDate && cur === cfg.defaultReadDate) { rdBox.rdSet(a.readDate); filled++; }
        else kept.push('วันที่อ่านหน่วย: ในฟอร์ม ' + cur + ' · เอกสาร ' + a.readDate);
      }
      function fillC(name, v, label, date) {
        if (!v) return;
        var cur = date ? $('.rd-date[data-name=' + name + ']').rdGet() : val(name);
        if (!String(cur).trim()) { if (date) $('.rd-date[data-name=' + name + ']').rdSet(v); else setVal(name, v); filled++; }
        else if (!same(cur, v)) kept.push(label + ': ในฟอร์ม ' + cur + ' · เอกสาร ' + v);
      }
      fillC('companyDocNo', a.docNo, 'เลขที่เอกสาร'); fillC('issueDate', a.issueDate, 'วันที่ออกเอกสาร', true);
      fillC('companyKwh', a.companyKwh, 'หน่วยตามเอกสารบริษัท'); fillC('companyAmount', a.companyAmount, 'ค่าจัดการตามเอกสารบริษัท');
      return { filled: filled, kept: kept };
    }
    function busyUI(msg, frac) {
      out.innerHTML = '<div>' + esc(msg) + ' ' + Math.round((frac || 0) * 100) + '%<div class="rd-prog"><div style="width:' + ((frac || 0) * 100) + '%"></div></div></div>';
    }
    function done(r, a) {
      var sum = applyOcr(a), h = '<div class="text-ok">อ่านเสร็จ (' + esc(r.source) + ') — เติมค่าลงช่องที่ยังว่าง ' + sum.filled + ' ช่อง (ยังไม่บันทึก) · ผลตรวจทุกส่วนอยู่ด้านล่าง</div>';
      if (sum.kept.length) h += '<div class="rd-keptbox" style="margin-top:.25rem"><div class="font-semibold text-bad">ค่าในฟอร์มต่างจากเอกสาร ' + sum.kept.length + ' ช่อง — โปรแกรมไม่ได้แก้ให้ ตรวจสอบแล้วแก้เองถ้าต้องการ</div><ul style="margin:.25rem 0 0;padding-left:1.25rem">' + sum.kept.map(function (k) { return '<li>' + esc(k) + '</li>'; }).join('') + '</ul></div>';
      (r.res.warnings || []).forEach(function (w) { h += '<div class="text-warn">• ' + esc(w) + '</div>'; });
      out.innerHTML = h;
      // ตัวเลขในฟอร์มเปลี่ยนแล้ว: คำนวณ + ตรวจเอกสารทันที
      $$('tbody.rd-meter').forEach(syncMeter);
      runPreview();
    }
    function run(f) {
      if (busy) return; busy = true; file.disabled = true;
      busyUI(B.isPdf(f) ? 'กำลังเปิดไฟล์ PDF...' : 'กำลังเตรียมภาพ...', 0);
      B.readFile(f, { meters: cfg.meters, aggregate: !!cfg.aggregate, period: cfg.period, periodNo: cfg.periodNo, base: cfg.ocrBase }, busyUI).then(function (r) {
        busy = false; file.disabled = false; file.value = '';
        if (r.wrong) {
          var q = new URLSearchParams(location.search);
          var link = '';
          if (r.wrong.docPeriod) { q.set('period', r.wrong.docPeriod); link = '<a class="btn btn-primary" href="?' + esc(q.toString()) + '">ไปงวดของเอกสาร</a>'; }
          out.innerHTML = '<div class="rd-warnbox"><div class="font-semibold text-bad">⚠ วางเอกสารผิดเดือน? — ' + esc(r.wrong.message) + '</div><div>ยังไม่ได้เติมค่าใด ๆ ลงฟอร์ม · ถ้าวางไฟล์ผิด ให้เลือกงวดให้ตรงกับเอกสาร หรือวางไฟล์ของเดือนนี้ใหม่</div><div class="flex flex-wrap gap-2" style="margin-top:.5rem">' + link + '<button type="button" class="btn" id="rd-ocr-force">ตรวจกับงวดนี้อยู่ดี (เอกสารอาจพิมพ์เดือนผิด)</button></div></div>';
          $('#rd-ocr-force').addEventListener('click', function () { done(r, B.toApply(r.res, cfg.meters)); });
          return;
        }
        done(r, B.toApply(r.res, cfg.meters));
      }).catch(function (e) {
        busy = false; file.disabled = false; file.value = '';
        out.innerHTML = '<div class="text-bad">' + esc(e && e.message ? e.message : e) + '</div>';
      });
    }
    function pick(files) { return Array.prototype.slice.call(files || []).filter(function (x) { return (x.type || '').indexOf('image/') === 0 || B.isPdf(x); })[0]; }
    file.addEventListener('change', function () { if (file.files[0]) run(file.files[0]); });
    drop.addEventListener('paste', function (e) { var f = pick(e.clipboardData && e.clipboardData.files); if (f) { e.preventDefault(); run(f); } });
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); var f = pick(e.dataTransfer.files); if (f) run(f); });
  }
})();
