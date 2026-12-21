// ฟอร์มสร้างโครงการใหม่ / เพิ่มสถานที่ในโครงการ Nationwide เดิม
(function () {
  'use strict';
  var form = document.getElementById('newproj');
  if (!form) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var EX = [];
  try { EX = JSON.parse($('#pj-existing').textContent) || []; } catch (_) {}
  var sel = $('#existingSel'), hid = $('[name=existingProjectId]', form), chk = $('#siteRateChk');
  var fc = $('[data-forecast]', form);
  var MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  var last = {};

  function daysIn(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  // งวดที่ 1 ค่าตั้งต้น (พอร์ตจาก calc.DefaultFirstPeriod)
  function firstPeriod(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); if (!m) return '';
    var y = +m[1], m0 = +m[2], day = +m[3]; // m0 = เดือนถัดไป แบบ 0-based
    var dim = daysIn(y + Math.floor(m0 / 12), m0 % 12);
    var d = new Date(Date.UTC(y, m0, Math.min(day, dim)));
    d.setUTCDate(d.getUTCDate() - 1);
    return MONTHS[d.getUTCMonth()] + ' ' + (d.getUTCFullYear() + 543);
  }

  function state() {
    var type = $('[name=projectType]:checked', form).value;
    var modeEl = $('[name=projectMode]:checked', form);
    var nat = type === 'nationwide';
    var mode = modeEl ? modeEl.value : 'new';
    var exId = nat && mode === 'existing' && sel ? sel.value : '';
    var ex = null;
    EX.forEach(function (e) { if (e.id === exId) ex = e; });
    return { type: type, nat: nat, mode: mode, ex: ex };
  }

  function refresh() {
    var s = state(), ex = s.ex;
    var siteRate = !!ex && (!ex.rate || (chk && chk.checked));
    PJ.applyIf({ nationwide: s.nat, existingmode: s.nat && s.mode === 'existing', existing: !!ex, hasrate: !!(ex && ex.rate), siterate: siteRate }, form);
    hid.value = ex ? ex.id : '';
    if (chk) { chk.disabled = !(ex && ex.rate); chk.checked = siteRate; }

    if (ex) {
      var set = function (k, v) { $$('[data-ex=' + k + ']', form).forEach(function (e) { e.textContent = v || '-'; }); };
      set('name', ex.name); set('company', ex.company); set('contractNo', ex.contractNo); set('customerContractNo', ex.customerContractNo);
      set('phase', ex.phase); set('life', ex.lifeYears + ' ปี' + (ex.lifeMonths ? ' ' + ex.lifeMonths + ' เดือน' : '')); set('basis', ex.forecastBasis === 'fee' ? 'ค่าจัดการพลังงาน/ปี' : 'ค่าผลประหยัด/ปี');
      set('pea', ex.share && ex.share.pea); set('co', ex.share && ex.share.company);
      var rt = $('[data-ex-ratetext]', form);
      rt.className = 'text-sm' + (ex.rate ? '' : ' text-bad');
      rt.textContent = ex.rate
        ? 'ใช้เรทของโครงการ: ฐาน ' + ex.rate.base.join(' / ') + ' · ส่วนลด ' + ex.rate.discount + '% · หลังส่วนลด ' + ex.rate.paid.join(' / ')
        : 'โครงการนี้ยังไม่มีเรท — ต้องตั้งเรทเฉพาะสถานที่';
    }
    // เติมเรทของโครงการเดิมลงช่องเรทเฉพาะสถานที่ (แก้ต่อได้)
    var key = ex ? ex.id : '';
    if (key !== last.ex) {
      var box = $$('[data-ratefields]', form)[1];
      if (box && box.__rfSet && ex && ex.rate) box.__rfSet(ex.rate.base, ex.rate.discount, ex.rate.paid);
    }

    // ตารางประเมิน: อายุสัญญา/คอลัมน์ที่ใช้ ตามโครงการ
    var lm = ex ? (ex.lifeMonths || 0) : (+$('[name=lifeMonths]', form).value || 0); var life = (ex ? ex.lifeYears : +$('[name=lifeYears]', form).value || 0) + (lm > 0 ? 1 : 0); if (life < 1) life = 1;
    var basisEl = $('[name=forecastBasis]:checked', form);
    var basis = ex ? ex.forecastBasis : (basisEl ? basisEl.value : 'fee');
    if (fc && fc.__fc && (life !== last.life || basis !== last.basis || key !== last.ex)) {
      fc.__fc.rebuild(life, basis, key !== last.ex && last.ex !== undefined);
    }
    $$('[data-life-label]', form).forEach(function (e) { e.textContent = life; });

    // ชื่อสถานที่: โครงการสถานที่เดียวเว้นว่างได้ (ใช้ชื่อโครงการ)
    var optional = s.type === 'single' && !ex;
    var sn = $('[name=siteName]', form);
    sn.required = !optional;
    $('[data-sitename-label]', form).textContent = optional ? 'ชื่อสถานที่ (ว่าง = ใช้ชื่อโครงการ)' : 'ชื่อสถานที่ *';
    var sb = $('[data-submit-label]', form);
    if (!sb.__busyLabel) sb.textContent = ex ? 'เพิ่มสถานที่ในโครงการ' : 'สร้างโครงการ';
    last = { ex: key, life: life, basis: basis };
    updateFirst();
  }

  function updateFirst() {
    var v = $('[name=serviceStart]', form).value;
    $('[data-firstperiod]', form).textContent = firstPeriod(v) || '—';
  }

  form.addEventListener('change', refresh);
  form.addEventListener('input', function (e) { if (e.target.name === 'lifeYears' || e.target.name === 'lifeMonths') refresh(); });
  // ให้แน่ใจว่าตัวแก้ไขตารางพร้อมก่อนเรียก refresh ครั้งแรก
  function boot() {
    if (fc && !fc.__fc && window.ForecastEditor) window.ForecastEditor.init(fc);
    last.ex = undefined;
    refresh();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
