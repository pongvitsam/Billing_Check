// สคริปต์ของหน้า โครงการ / สถานที่ / ตั้งค่า / ผู้ใช้ — ฟอร์ม ajax, ช่องวันที่ไทย, ปุ่ม ?, เรท/ส่วนแบ่ง, รายการมิเตอร์, ปุ่มแก้ไข
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // ------------------------------------------------------------ ตัวเลขทศนิยมแบบไม่ใช้ float (สำหรับเรท/ส่วนแบ่ง)
  function parseDec(str) {
    var t = String(str == null ? '' : str).replace(/,/g, '').trim();
    var m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(t);
    if (!m) return null;
    var frac = m[3] || '';
    return { v: BigInt(m[1] + m[2] + frac), s: frac.length };
  }
  function toStr(v, scale) {
    var neg = v < 0n; if (neg) v = -v;
    var s = v.toString();
    if (scale > 0) { while (s.length <= scale) s = '0' + s; s = s.slice(0, s.length - scale) + '.' + s.slice(s.length - scale); }
    return (neg ? '-' : '') + s;
  }
  function roundDec(v, scale, dp) { // ปัด half away from zero → ข้อความทศนิยม dp ตำแหน่ง
    if (scale <= dp) return toStr(v * (10n ** BigInt(dp - scale)), dp);
    var neg = v < 0n; if (neg) v = -v;
    var d = 10n ** BigInt(scale - dp);
    var q = v / d, r = v % d;
    if (r * 2n >= d) q += 1n;
    return toStr(neg ? -q : q, dp);
  }
  // เรทจ่ายจริง = ROUND(base × (1 − disc/100), 4)
  function paidFromDisc(base, disc) {
    var b = parseDec(base), d = parseDec(disc);
    if (!b || !d) return null;
    // base × (100 − disc) / 100  ; scale: ใช้ตัวคูณร่วม
    var hundred = 100n * (10n ** BigInt(d.s));
    var num = b.v * (hundred - d.v);           // scale b.s + d.s
    return roundDec(num, b.s + d.s + 2, 4);
  }
  function other100(str) { // 100 − x (ถ้า 0..100) มิฉะนั้นว่าง
    var d = parseDec(str);
    if (!d || d.v < 0n) return '';
    var hundred = 100n * (10n ** BigInt(d.s));
    if (d.v > hundred) return '';
    var r = toStr(hundred - d.v, d.s);
    return r.indexOf('.') >= 0 ? r.replace(/0+$/, '').replace(/\.$/, '') : r;
  }
  window.PJ = { parseDec: parseDec, roundDec: roundDec, paidFromDisc: paidFromDisc, other100: other100 };

  // ------------------------------------------------------------ ฟอร์มส่งแบบ fetch (class="ajax")
  function showMsg(f, ok, lines) {
    var box = f.querySelector('.form-msg');
    if (!box) { box = document.createElement('div'); box.className = 'form-msg'; f.appendChild(box); }
    box.className = 'form-msg ' + (ok ? 'ok' : 'err');
    box.innerHTML = '';
    lines.forEach(function (l) { var sp = document.createElement('span'); sp.textContent = (ok ? '' : '• ') + l; box.appendChild(sp); });
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (!f.classList || !f.classList.contains('ajax')) return;
    var m = f.getAttribute('data-confirm');
    if (m && !window.confirm(m)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    e.preventDefault(); e.stopImmediatePropagation();
    if (f.__busy) return;
    f.__busy = true;
    var btns = $$('button', f).filter(function (b) { return b.type !== 'button'; });
    var label = btns.map(function (b) { return b.textContent; });
    btns.forEach(function (b) { b.disabled = true; });
    if (btns[0]) btns[0].textContent = 'กำลังบันทึก...';
    var fd;
    try { fd = new FormData(f, e.submitter || undefined); } catch (_) { fd = new FormData(f); }
    fetch(f.getAttribute('action') || location.href, { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (r) {
        return r.text().then(function (t) {
          try { return JSON.parse(t); } catch (_) { return { ok: false, errors: ['เกิดข้อผิดพลาด (HTTP ' + r.status + ')'] }; }
        });
      })
      .then(function (j) {
        if (j.ok) {
          if (j.redirect) location.href = j.redirect; else location.reload();
          return;
        }
        showMsg(f, false, j.errors && j.errors.length ? j.errors : ['บันทึกไม่สำเร็จ']);
        f.__busy = false;
        btns.forEach(function (b, i) { b.disabled = false; b.textContent = label[i]; });
      })
      .catch(function (err) {
        showMsg(f, false, ['เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ' + err]);
        f.__busy = false;
        btns.forEach(function (b, i) { b.disabled = false; b.textContent = label[i]; });
      });
  }, false);

  // ------------------------------------------------------------ ปุ่ม ? คำอธิบายวิธีคำนวณ
  var HELP = {
    previous: 'เลขอ่านครั้งก่อน (สะสม)\n• งวดแรก: กรอกตามเอกสาร = ค่าเริ่มต้นของมิเตอร์\n• งวดถัดไป: ดึงเลขอ่านครั้งล่าสุดของงวดก่อนมาให้อัตโนมัติ\n• ผู้ดูแลแก้ได้ (ติ๊ก “แก้ครั้งก่อน”) เมื่อมีปัญหา',
    baseRate: 'อัตราค่าไฟฟ้าปกติ (เรทฐาน) ตามสัญญา ต่อหน่วย แยก A On-peak / B Off-peak / C Holiday — ตั้งไว้ในหน้าโครงการ (เรทเฉพาะสถานที่ใช้แทนถ้ามี)',
    paidRate: 'เรทหลังหักส่วนลด = ROUND(อัตราค่าไฟฟ้าปกติ × (1 − ส่วนลด%), 4)\nเช่น 4.1839 × (1 − 15%) = 3.5563\nแก้เองได้ในหน้าโครงการ (ช่องสีเหลือง)',
    actualDiscount: 'ส่วนลดจริง = (1 − เรทหลังส่วนลด ÷ อัตราค่าไฟฟ้าปกติ) × 100\nใช้ตรวจว่าเรทที่กรอกเองตรงกับ % ส่วนลดตามสัญญาหรือไม่',
    peaShare: 'ส่วนแบ่ง กฟภ. = ROUND(ค่าจัดการพลังงานรวม × % กฟภ., 2)\nคิดส่วน กฟภ. ก่อนเสมอ',
    companyShare: 'ส่วนแบ่งบริษัท = ค่าจัดการพลังงานรวม − ส่วน กฟภ.\n(กฟภ. + บริษัท = ค่าจัดการรวมพอดีทุกครั้ง)',
    shareInput: 'กรอก % ช่องใดช่องหนึ่ง อีกช่อง = 100 − ค่าที่กรอก',
    forecastMonth: 'ประมาณการต่อเดือน = ค่าของปีสัญญานั้น ÷ 12 (จากตารางประเมินตลอดสัญญาของสถานที่)\n• หน่วย = หน่วย/ปี ÷ 12\n• บาท = ค่าจัดการ/ปี หรือ ค่าผลประหยัด/ปี ÷ 12 (ตามที่ตั้งในโครงการ)\nปีสัญญา: งวด 1–12 = ปีที่ 1, 13–24 = ปีที่ 2 …',
    diff: 'ส่วนต่าง = จริง − ประมาณการ\n% = ส่วนต่างหน่วย ÷ ประมาณการหน่วย × 100\nติดลบ = ผลิตได้ต่ำกว่าประมาณการ\nเกินเกณฑ์ที่ตั้งไว้ (เช่น ±50%) ระบบจะเตือนและต้องยืนยันก่อนบันทึก',
    forecastYearly: 'ค่าจากตารางประเมินค่าจัดการพลังงานตลอดสัญญาของสถานที่ (กรอกรายปี)',
    forecastActualYear: 'รวมเฉพาะเดือนที่มีผลจริงของปีสัญญานั้น\nส่วนต่าง % = (จริง − ประมาณการของเดือนเดียวกัน) ÷ ประมาณการ × 100',
    degradation: 'ปีที่ N = ปีที่ 1 × (1 − อัตราเสื่อม%)^(N − 1)\nใช้เติมตารางเป็นค่าตั้งต้น — ตรวจ/แก้ให้ตรงกับตารางในข้อเสนอโครงการก่อนบันทึก'
  };
  window.PJ.HELP = HELP;
  var pop = null;
  function closePop() { if (pop) { pop.remove(); pop = null; } }
  function initHelp(root) {
    $$('[data-help-key],[data-help-text]', root).forEach(function (el) {
      if (el.__help) return; el.__help = 1;
      var text = el.getAttribute('data-help-text') || HELP[el.getAttribute('data-help-key')];
      if (!text) return;
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'help no-print'; b.textContent = '?'; b.title = 'กดดูวิธีคำนวณ'; b.setAttribute('aria-label', 'คำอธิบายวิธีคำนวณ');
      b.addEventListener('mousedown', function (e) { e.stopPropagation(); });
      b.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        if (pop && pop.__for === b) { closePop(); return; }
        closePop();
        var r = b.getBoundingClientRect();
        pop = document.createElement('div'); pop.className = 'help-pop no-print'; pop.textContent = text; pop.__for = b; pop.setAttribute('data-help-pop', '1');
        var left = Math.max(8, Math.min(r.left - 160, window.innerWidth - 328));
        pop.style.top = (r.bottom + 6) + 'px'; pop.style.left = left + 'px';
        document.body.appendChild(pop);
      });
      el.appendChild(b);
    });
  }
  window.addEventListener('mousedown', function (e) { if (pop && !(e.target.closest && e.target.closest('[data-help-pop]'))) closePop(); });
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePop(); });
  window.addEventListener('scroll', closePop, true);
  window.addEventListener('resize', closePop);

  // ------------------------------------------------------------ ช่องวันที่ไทย (พ.ศ.)
  var MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  var WD = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function parseIso(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; }
  function daysIn(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  function toTyped(v) { var p = parseIso(v); return p ? pad(p.d) + '/' + pad(p.m + 1) + '/' + (p.y + 543) : ''; }
  function toLong(v) { var p = parseIso(v); if (!p) return ''; return 'วัน' + WD[new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()] + 'ที่ ' + p.d + ' ' + MONTHS[p.m] + ' ' + (p.y + 543); }
  function parseTyped(s) { // → '' | 'YYYY-MM-DD' | null (ผิดรูปแบบ)
    var t = (s || '').trim(); if (!t) return '';
    if (parseIso(t)) return t;
    var m = /^(\d{1,2})[\/.\-\s](\d{1,2})[\/.\-\s](\d{2,4})$/.exec(t); if (!m) return null;
    var d = +m[1], mo = +m[2] - 1, y = +m[3];
    if (y < 100) y += 2500; if (y > 2400) y -= 543;
    if (mo < 0 || mo > 11 || d < 1 || d > daysIn(y, mo)) return null;
    return y + '-' + pad(mo + 1) + '-' + pad(d);
  }
  function initThaiDate(root) {
    $$('input[data-thaidate]', root).forEach(function (h) {
      if (h.__td) return; h.__td = 1;
      var required = h.required, iso = h.value || '';
      h.type = 'hidden'; h.required = false;
      var wrap = document.createElement('span'); wrap.className = 'thaidate';
      var txt = document.createElement('input'); txt.type = 'text'; txt.className = 'inp'; txt.inputMode = 'numeric'; txt.placeholder = 'วว/ดด/ปปปป (พ.ศ.)'; txt.required = required; txt.value = toTyped(iso); txt.autocomplete = 'off';
      if (h.disabled) txt.disabled = true;
      var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-sm'; btn.textContent = '📅'; btn.title = 'เลือกจากปฏิทิน';
      var nat = document.createElement('input'); nat.type = 'date'; nat.className = 'td-native'; nat.tabIndex = -1; nat.value = iso;
      var hint = document.createElement('div'); hint.className = 'td-hint'; hint.textContent = toLong(iso);
      h.parentNode.insertBefore(wrap, h);
      wrap.appendChild(h); wrap.appendChild(txt); wrap.appendChild(btn); wrap.appendChild(nat);
      wrap.parentNode.insertBefore(hint, wrap.nextSibling);
      function set(v, fromTyped) {
        var changed = h.value !== v;
        h.value = v; nat.value = v;
        if (!fromTyped) txt.value = toTyped(v);
        hint.textContent = toLong(v); hint.style.color = ''; txt.classList.remove('bad'); txt.setCustomValidity('');
        if (changed) h.dispatchEvent(new Event('change', { bubbles: true }));
      }
      txt.addEventListener('input', function () {
        var v = parseTyped(txt.value);
        if (v !== null && (v === '' || txt.value.replace(/\D/g, '').length >= 6)) set(v, true);
      });
      txt.addEventListener('blur', function () {
        var v = parseTyped(txt.value);
        if (v === null) { txt.classList.add('bad'); txt.setCustomValidity('รูปแบบวันที่ไม่ถูกต้อง (เช่น 21/10/2569)'); hint.textContent = 'รูปแบบวันที่ไม่ถูกต้อง (เช่น 21/10/2569)'; hint.style.color = '#b91c1c'; }
        else set(v, false);
      });
      nat.addEventListener('change', function () { set(nat.value, false); });
      btn.addEventListener('click', function () { if (nat.showPicker) { try { nat.showPicker(); return; } catch (_) {} } nat.focus(); nat.click(); });
    });
  }
  window.PJ.initThaiDate = initThaiDate;

  // ------------------------------------------------------------ เรทค่าไฟฐาน + ส่วนลด
  function initRateFields(root) {
    $$('[data-ratefields]', root).forEach(function (box) {
      if (box.__rf) return; box.__rf = 1;
      var K = ['On', 'Off', 'Hol'];
      var base = K.map(function (k) { return $('[name=base' + k + ']', box); });
      var paid = K.map(function (k) { return $('[name=paid' + k + ']', box); });
      var disc = $('[name=discountPct]', box);
      var actual = $$('[data-rf-actual]', box);
      var reset = $('[data-rf-reset]', box);
      var manual = [false, false, false];
      function recalc() {
        K.forEach(function (_, i) {
          if (!manual[i] && disc.value.trim() && base[i].value.trim()) {
            var p = paidFromDisc(base[i].value, disc.value);
            if (p !== null) paid[i].value = p;
          }
        });
        show();
      }
      function show() {
        K.forEach(function (_, i) {
          var b = parseFloat(base[i].value), p = parseFloat(paid[i].value);
          actual[i].textContent = (b && !isNaN(p)) ? ((1 - p / b) * 100).toFixed(2) + '%' : '';
          paid[i].classList.toggle('rf-manual', manual[i]);
          paid[i].title = manual[i] ? 'แก้เอง — ไม่คำนวณจาก % ส่วนลด' : 'คำนวณจาก % ส่วนลด';
        });
        if (reset) reset.classList.toggle('hidden', !manual.some(Boolean));
      }
      base.forEach(function (el) { el.addEventListener('input', recalc); });
      disc.addEventListener('input', recalc);
      paid.forEach(function (el, i) { el.addEventListener('input', function () { manual[i] = true; show(); }); });
      if (reset) reset.addEventListener('click', function () { manual = [false, false, false]; recalc(); });
      box.__rfSet = function (b, d, p) { // ตั้งค่าจากภายนอก (เรทของโครงการเดิม)
        base.forEach(function (el, i) { el.value = b[i] || ''; });
        disc.value = d || '';
        manual = [false, false, false];
        paid.forEach(function (el, i) { el.value = (p && p[i]) || ''; });
        if (!p) recalc(); else show();
      };
      show();
    });
  }
  window.PJ.initRateFields = initRateFields;

  // ------------------------------------------------------------ ส่วนแบ่ง กฟภ./บริษัท (กรอกช่องเดียว อีกช่องคำนวณ)
  function initShare(root) {
    $$('[data-share]', root).forEach(function (box) {
      if (box.__sh) return; box.__sh = 1;
      var pea = $('[name=peaSharePct]', box), co = $('[name=companySharePct]', box);
      pea.addEventListener('input', function () { co.value = pea.value.trim() ? other100(pea.value) : ''; });
      co.addEventListener('input', function () { pea.value = co.value.trim() ? other100(co.value) : ''; });
    });
  }

  // ------------------------------------------------------------ รายการเครื่องวัด (เพิ่ม/ลบแถว)
  function initMeterList(root) {
    $$('[data-meterlist]', root).forEach(function (box) {
      if (box.__ml) return; box.__ml = 1;
      var body = $('tbody', box), tpl = $('template', box), add = $('[data-ml-add]', box), cnt = $('[data-ml-count]', box);
      function renum() {
        var rows = $$('tr', body);
        rows.forEach(function (tr, i) {
          $('[data-ml-n]', tr).textContent = i + 1;
          $('[name=meterNo]', tr).required = (i === 0);
          var rm = $('[data-ml-rm]', tr); rm.classList.toggle('hidden', rows.length < 2);
        });
        if (cnt) cnt.textContent = 'มีทั้งหมด ' + rows.length + ' เครื่อง · มิเตอร์ใหม่เริ่มนับจาก 0';
      }
      function addRow() { body.appendChild(tpl.content.cloneNode(true)); renum(); }
      body.addEventListener('click', function (e) { var b = e.target.closest('[data-ml-rm]'); if (b) { b.closest('tr').remove(); renum(); } });
      add.addEventListener('click', addRow);
      addRow();
    });
  }

  // ------------------------------------------------------------ ปุ่มแก้ไข (กันกดแก้ข้อมูลโดยไม่ตั้งใจ)
  function initEditLock(root) {
    $$('[data-editlock]', root).forEach(function (box) {
      if (box.__el) return; box.__el = 1;
      var btn = $('[data-editlock-btn]', box), view = $('[data-view]', box), edit = $('[data-edit]', box);
      var label = btn.textContent;
      btn.addEventListener('click', function () {
        var on = edit.classList.contains('hidden');
        edit.classList.toggle('hidden', !on); view.classList.toggle('hidden', on);
        btn.textContent = on ? '✕ ยกเลิก' : label; btn.classList.toggle('btn-danger', on);
      });
    });
  }

  // ------------------------------------------------------------ แสดง/ซ่อนส่วนของฟอร์มตามเงื่อนไข: data-if="nationwide !existing" (AND) — ช่องในส่วนที่ซ่อนจะถูก disable (ไม่ส่งค่า/ไม่ตรวจ required)
  function applyIf(state, root) {
    $$('[data-if]', root).forEach(function (el) {
      var show = el.getAttribute('data-if').split(/\s+/).filter(Boolean).every(function (t) {
        var neg = t.charAt(0) === '!'; var v = !!state[neg ? t.slice(1) : t]; return neg ? !v : v;
      });
      var par = el.parentElement && el.parentElement.closest('[data-if]');
      if (par && par !== el && par.classList.contains('hidden')) show = false;
      el.classList.toggle('hidden', !show);
      var fields = el.matches('input,select,textarea') ? [el] : $$('input,select,textarea', el);
      fields.forEach(function (i) {
        if (!show) { if (!i.disabled) { i.disabled = true; i.setAttribute('data-pj-off', '1'); } }
        else if (i.hasAttribute('data-pj-off')) { i.disabled = false; i.removeAttribute('data-pj-off'); }
      });
    });
  }
  window.PJ.applyIf = applyIf;

  function initAll(root) {
    initHelp(root); initThaiDate(root); initRateFields(root); initShare(root); initMeterList(root); initEditLock(root);
  }
  window.PJ.initAll = initAll;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { initAll(document); });
  else initAll(document);
})();
