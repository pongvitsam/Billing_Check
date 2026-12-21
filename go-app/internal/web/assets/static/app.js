// สคริปต์กลาง: ส่งฟอร์มตัวเลือกอัตโนมัติ, กรองสถานที่ตามโครงการ, ยืนยันก่อนลบ
(function () {
  function filterSites(form) {
    var ps = form.querySelector('[data-project-select]'), ss = form.querySelector('[data-site-select]');
    if (!ps || !ss) return;
    var pid = ps.value, keep = ss.value, ok = false;
    Array.prototype.forEach.call(ss.options, function (o) {
      if (!o.dataset.project) return;
      var show = o.dataset.project === pid;
      o.hidden = !show; o.disabled = !show;
      if (show && o.value === keep) ok = true;
    });
    if (!ok) ss.value = '';
  }
  document.querySelectorAll('form[data-autosubmit]').forEach(function (f) {
    filterSites(f);
    var ps = f.querySelector('[data-project-select]');
    if (ps) ps.addEventListener('change', function () { var s = f.querySelector('[data-site-select]'); if (s) s.value = ''; filterSites(f); f.submit(); });
    f.querySelectorAll('[data-site-select], input[name=period]').forEach(function (el) { el.addEventListener('change', function () { f.submit(); }); });
  });
  document.addEventListener('submit', function (e) {
    var m = e.target.getAttribute && e.target.getAttribute('data-confirm');
    if (m && !window.confirm(m)) e.preventDefault();
  });
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-print]');
    if (el) { e.preventDefault(); window.print(); }
  });
})();

// ตัวเลือก โครงการ → สถานที่ → งวด (เหมือนระบบเดิม: ช่องพิมพ์ค้นหาได้, ปุ่ม ‹ ›, เลือกเดือน/ปี พ.ศ.)
(function () {
  var TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === 'class') e.className = attrs[k]; else if (k === 'text') e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }
  function field(label, node) { var d = el('div'); d.appendChild(el('label', { class: 'lbl', text: label })); d.appendChild(node); return d; }
  var uid = 0;
  function combo(options, value, ph, cls, onPick) {
    var id = 'pk' + (++uid), cur = (options.filter(function (o) { return o.v === value; })[0] || {}).l || '';
    var inp = el('input', { class: 'inp ' + (cls || ''), list: id, placeholder: ph });
    inp.value = cur;
    var dl = el('datalist', { id: id });
    options.forEach(function (o) { dl.appendChild(el('option', { value: o.l })); });
    function commit(t) {
      var hit = options.filter(function (o) { return o.l === t; })[0] || options.filter(function (o) { return o.l.toLowerCase() === t.trim().toLowerCase(); })[0];
      if (hit && hit.v !== value) onPick(hit.v);
    }
    inp.addEventListener('focus', function () { inp.value = ''; inp.placeholder = cur || ph; });
    inp.addEventListener('input', function () { commit(inp.value); });
    inp.addEventListener('blur', function () { inp.value = cur; inp.placeholder = ph; });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); commit(inp.value); } });
    var w = document.createElement('div'); w.appendChild(inp); w.appendChild(dl); return w;
  }
  document.querySelectorAll('form[data-picker]').forEach(function (form) {
    var d = JSON.parse(form.querySelector('[data-picker-data]').textContent);
    var showP = form.dataset.showproject === 'true', showS = form.dataset.showsite === 'true', hideP = form.dataset.hideperiod === 'true';
    var st = { project: d.ProjectID || '', site: d.SiteID || '', period: d.Period || '' };
    var proj = (d.Projects || []).filter(function (p) { return p.ID === st.project; })[0];
    function go(patch) {
      var s = {}; Object.keys(st).forEach(function (k) { s[k] = st[k]; });
      Object.keys(patch).forEach(function (k) { s[k] = patch[k]; });
      var q = new URLSearchParams();
      Object.keys(s).forEach(function (k) { if (s[k]) q.set(k, s[k]); });
      location.href = form.getAttribute('action') + '?' + q.toString();
    }
    function btn(t, title, dis, fn) { var b = el('button', { type: 'button', class: 'btn', title: title, text: t, style: 'padding:6px 8px' }); if (dis) b.disabled = true; b.addEventListener('click', fn); return b; }
    if (showP) form.appendChild(field('โครงการ', combo((d.Projects || []).map(function (p) { return { v: p.ID, l: p.Name }; }), st.project, 'พิมพ์หรือเลือกโครงการ', 'picker-project', function (v) { go({ project: v, site: '', period: '' }); })));
    if (showS) {
      var sites = proj ? (proj.Sites || []) : [], idx = -1;
      sites.forEach(function (s, i) { if (s.ID === st.site) idx = i; });
      var wrap = el('div', { class: 'flex items-end gap-1' });
      wrap.appendChild(field('สถานที่ ' + (proj ? '(' + sites.length + ')' : ''), combo(sites.map(function (s, i) { return { v: s.ID, l: (i + 1) + '. ' + s.Name }; }), st.site, 'พิมพ์หรือเลือกสถานที่', 'picker-site', function (v) { go({ site: v }); })));
      if (proj && idx >= 0) {
        wrap.appendChild(btn('‹', 'สถานที่ก่อนหน้า', idx <= 0, function () { go({ site: sites[idx - 1].ID }); }));
        wrap.appendChild(btn('›', 'สถานที่ถัดไป', idx >= sites.length - 1, function () { go({ site: sites[idx + 1].ID }); }));
      }
      form.appendChild(wrap);
    }
    if (!hideP && st.period) {
      var ym = st.period.split('-').map(Number), y = ym[0], m = ym[1];
      var step = function (n) { var t = new Date(Date.UTC(y, m - 1 + n, 1)); go({ period: t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') }); };
      var ms = el('select', { class: 'inp', style: 'min-width:6rem' }), ys = el('select', { class: 'inp', style: 'min-width:7rem' });
      TH.forEach(function (t, i) { var o = el('option', { value: i + 1, text: t }); if (i + 1 === m) o.selected = true; ms.appendChild(o); });
      for (var yy = 2024; yy <= 2052; yy++) { var o = el('option', { value: yy, text: yy + 543 }); if (yy === y) o.selected = true; ys.appendChild(o); }
      ms.addEventListener('change', function () { go({ period: y + '-' + String(ms.value).padStart(2, '0') }); });
      ys.addEventListener('change', function () { go({ period: ys.value + '-' + String(m).padStart(2, '0') }); });
      form.appendChild(el('div', { class: 'flex items-end gap-1' }, [btn('‹', 'เดือนก่อน', false, function () { step(-1); }), field('งวดเดือน', el('div', { class: 'flex gap-1' }, [ms, ys])), btn('›', 'เดือนถัดไป', false, function () { step(1); })]));
    }
  });
})();

// ปฏิทินภาษาไทย (ปี พ.ศ.) ใช้ร่วมกันทุกหน้า: ThaiCal.open(host, {iso, required, onPick}) — host ต้องเป็น element ที่ position:relative
(function () {
  var MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  var DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }
  function parse(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; }
  function daysIn(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  var openClose = null;
  window.ThaiCal = {
    open: function (host, opt) {
      if (openClose) openClose();
      var today = new Date(), cur = parse(opt.iso), sel = opt.iso || '';
      var view = { y: cur ? cur.y : today.getFullYear(), m: cur ? cur.m : today.getMonth() };
      var pop = document.createElement('div'); pop.className = 'rd-calpop'; host.appendChild(pop);
      function close() { if (!pop) return; pop.remove(); pop = null; openClose = null; document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', esc); }
      function outside(e) { if (!host.contains(e.target)) close(); }
      function esc(e) { if (e.key === 'Escape') close(); }
      function draw() {
        var first = new Date(Date.UTC(view.y, view.m, 1)).getUTCDay(), n = daysIn(view.y, view.m);
        var tIso = iso(today.getFullYear(), today.getMonth(), today.getDate());
        var yrs = []; for (var y = today.getFullYear() - 15; y <= today.getFullYear() + 35; y++) yrs.push(y);
        if (yrs.indexOf(view.y) < 0) { yrs.push(view.y); yrs.sort(function (p, q) { return p - q; }); }
        var h = '<div class="rd-chead"><button type="button" class="btn" data-n="-1" title="เดือนก่อน">‹</button>' +
          '<select class="inp" data-r="m">' + MONTHS.map(function (m, i) { return '<option value="' + i + '"' + (i === view.m ? ' selected' : '') + '>' + m + '</option>'; }).join('') + '</select>' +
          '<select class="inp" data-r="y">' + yrs.map(function (y) { return '<option value="' + y + '"' + (y === view.y ? ' selected' : '') + '>พ.ศ. ' + (y + 543) + '</option>'; }).join('') + '</select>' +
          '<button type="button" class="btn" data-n="1" title="เดือนถัดไป">›</button></div><div class="rd-cgrid">';
        DAYS.forEach(function (d, i) { h += '<div class="dh' + (i === 0 ? ' sun' : '') + '">' + d + '</div>'; });
        for (var i = 0; i < first; i++) h += '<div></div>';
        for (var d = 1; d <= n; d++) {
          var v = iso(view.y, view.m, d), c = [];
          if (v === sel) c.push('sel'); else if (v === tIso) c.push('today'); else if ((first + d - 1) % 7 === 0) c.push('sun');
          h += '<button type="button" data-d="' + v + '" class="' + c.join(' ') + '">' + d + '</button>';
        }
        h += '</div><div class="rd-cfoot"><button type="button" class="rd-link" data-t="today">วันนี้</button>' + (opt.required ? '' : '<button type="button" class="rd-link text-muted" data-t="clear">ล้างค่า</button>') + '<button type="button" class="rd-link text-muted" data-t="close">ปิด</button></div>';
        pop.innerHTML = h;
      }
      pop.addEventListener('click', function (e) {
        var t = e.target.closest('button'); if (!t) return;
        e.preventDefault();
        if (t.dataset.n) { var s = +t.dataset.n; view = { y: view.y + Math.floor((view.m + s) / 12), m: (((view.m + s) % 12) + 12) % 12 }; draw(); }
        else if (t.dataset.d) { opt.onPick(t.dataset.d); close(); }
        else if (t.dataset.t === 'today') { opt.onPick(iso(today.getFullYear(), today.getMonth(), today.getDate())); close(); }
        else if (t.dataset.t === 'clear') { opt.onPick(''); close(); }
        else if (t.dataset.t === 'close') close();
      });
      pop.addEventListener('change', function (e) {
        if (!e.target.matches('select[data-r]')) return;
        e.stopPropagation();
        if (e.target.dataset.r === 'm') view.m = +e.target.value; else view.y = +e.target.value;
        draw();
      });
      document.addEventListener('mousedown', outside); document.addEventListener('keydown', esc);
      openClose = close; draw();
      return close;
    }
  };
})();
