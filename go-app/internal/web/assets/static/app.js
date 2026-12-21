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
