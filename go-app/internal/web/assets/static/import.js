// หน้านำเข้า Excel: แสดงสถานะกำลังตรวจ/บันทึก และอัปเดตจำนวนแถวบนปุ่มบันทึกตามช่อง "อนุญาตให้เขียนทับ"
(function () {
  var up = document.querySelector('[data-import-upload]');
  if (up) up.addEventListener('submit', function () {
    var b = up.querySelector('button'); if (b) { b.disabled = true; b.textContent = 'กำลังตรวจ...'; }
  });
  var f = document.querySelector('[data-import-commit]');
  if (!f) return;
  var ok = parseInt(f.getAttribute('data-ok'), 10) || 0, warn = parseInt(f.getAttribute('data-warn'), 10) || 0;
  var chk = f.querySelector('input[name=overwrite]'), btn = f.querySelector('[data-commit-btn]');
  function sync() {
    var n = ok + (chk && chk.checked ? warn : 0);
    btn.textContent = 'บันทึก ' + n + ' แถว';
    btn.disabled = n === 0;
  }
  if (chk) chk.addEventListener('change', sync);
  f.addEventListener('submit', function () { btn.disabled = true; btn.textContent = 'กำลังบันทึก...'; });
  sync();
})();
