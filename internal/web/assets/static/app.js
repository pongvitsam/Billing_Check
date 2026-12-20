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
