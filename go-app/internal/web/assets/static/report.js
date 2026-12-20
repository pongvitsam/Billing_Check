// ย่อเนื้อหาใบสรุป "เรื่องเดียว = 1 หน้า A4" อัตโนมัติ (พอร์ตจาก FitToPage.tsx)
// ย่อให้พอดีทั้งความกว้างและความสูง (หน้าจอและตอนพิมพ์) — ถ้าต้องย่อต่ำกว่า min-scale จะย่อเฉพาะความกว้างแล้วยอมไหลหลายหน้า
(function () {
  var PAGE_INNER_MM = 277;

  function fit(box) {
    var el = box.firstElementChild;
    if (!el) return;
    var minScale = parseFloat(box.getAttribute('data-min-scale')) || 0.6;
    var avail = (PAGE_INNER_MM * 96) / 25.4;
    // เริ่มจากสภาพตั้งต้น (สูงคงที่) เพื่อวัดใหม่ทุกครั้ง
    box.style.height = PAGE_INNER_MM + 'mm';
    box.style.minHeight = '';
    box.style.overflow = 'hidden';
    var solve = function (withHeight) {
      var s = 1;
      for (var i = 0; i < 6; i++) {
        el.style.zoom = String(s);
        var w = el.scrollWidth, cw = el.clientWidth;
        var h = el.getBoundingClientRect().height;
        var next = s;
        if (w > cw + 1) next = Math.min(next, s * (cw / w) * 0.995);
        if (withHeight && h > avail) next = Math.min(next, s * (avail / h) * 0.995);
        if (next >= s - 0.001) break;
        s = next;
      }
      return s;
    };
    var full = solve(true);
    if (full >= minScale) {
      el.style.zoom = String(full);
    } else {
      el.style.zoom = String(solve(false));
      box.style.height = '';
      box.style.overflow = '';
      box.style.minHeight = PAGE_INNER_MM + 'mm';
    }
  }

  function measureAll() {
    document.querySelectorAll('[data-fit]').forEach(fit);
  }

  measureAll();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measureAll);
  window.addEventListener('load', measureAll);
  window.addEventListener('resize', measureAll);
  window.addEventListener('beforeprint', measureAll);
  window.addEventListener('afterprint', measureAll);
})();
