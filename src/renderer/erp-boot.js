// ============================================================
// محمّل قسم ERP — يُحمّل مع الصفحة لكنه لا يفعل شيئاً حتى يفتح المستخدم القسم
// للمرة الأولى. حينها يحمّل ملفات القسم بالترتيب (Vue من نسخة محلية، ثم
// التنسيق ثم الشاشات) ويثبّت الواجهة داخل حاوية القسم. أي تعطل فيها يظهر
// رسالة داخل القسم وحده، وبقية أقسام البرنامج لا تتأثر.
// ============================================================
(function () {
  const BASE = 'erp/';
  // zxing: قراءة الباركود من الكاميرا أو من صورة في ماسح أصناف ERP — تُحمَّل مع القسم فقط لا مع بدء البرنامج
  const FILES = ['vendor/vue.global.prod.js', 'vendor/zxing.min.js', 'erp.css', '10-api.js', '20-ui.js', '25-pos-ui.js', 'i18n-en.js', '30-dashboard.js', '40-org.js', '45-tables.js', '50-catalog.js', '55-recipes.js',
    '60-stock.js', '70-purchasing.js', '80-pos.js', '85-shifts.js', '90-customers.js', '95-expenses.js', '100-reports.js', '110-settings.js', '200-kds.js', '190-app.js'];
  const done = new Set();    // ما حُمّل فعلاً
  const loading = new Map(); // ما يُحمَّل الآن: المحاولات المتزامنة تنتظر الحمل نفسه فلا يُنفَّذ ملف مرتين
  let state = 'idle', pending = null, seq = 0; // idle | loading | ready

  function add(src, css) {
    if (done.has(src)) return Promise.resolve();
    if (loading.has(src)) return loading.get(src);
    const p = new Promise((ok, no) => {
      const el = document.createElement(css ? 'link' : 'script');
      if (css) { el.rel = 'stylesheet'; el.href = src; } else el.src = src;
      el.onload = () => { done.add(src); ok(); };
      el.onerror = () => { el.remove(); no(new Error(src)); };
      document.head.appendChild(el);
    }).catch((e) => { loading.delete(src); throw e; }); // الملف الذي تعذر يُحذف من القائمة ليُحاوَل ثانية
    loading.set(src, p);
    return p;
  }

  async function boot() {
    const host = document.getElementById('p-erp');
    if (!host) return;
    if (state === 'ready') { try { window.PQERP.show(); } catch (e) {} return; }
    if (state === 'loading') return pending;
    state = 'loading';
    const my = ++seq;
    pending = (async () => {
      try {
        for (const f of FILES) await add(BASE + f, /\.css$/.test(f));
        if (my !== seq) return; // فُكّ القسم أثناء التحميل (خروج من الحساب أو إعادة محاولة): هذه المحاولة ملغاة
        await window.PQERP.mount(host);
        if (my !== seq) { try { window.PQERP.unmount(); } catch (e) {} return; }
        state = 'ready';
      } catch (e) {
        if (my !== seq) return;
        state = 'idle';
        console.error('[erp] تعذر تحميل قسم ERP:', e && e.message);
        host.innerHTML = '<div style="padding:44px;text-align:center;color:var(--red);font-family:Tajawal,sans-serif">' +
          '<i class="fas fa-triangle-exclamation" style="font-size:34px;display:block;margin-bottom:10px"></i><b>تعذر تحميل نظام ERP</b>' +
          '<p style="color:var(--t2);font-size:12px;margin:6px 0 14px">أعد المحاولة — بقية أقسام البرنامج تعمل بشكل طبيعي</p>' +
          '<button class="btn btn-s" onclick="erpRetry()"><i class="fas fa-rotate-right"></i> إعادة المحاولة</button></div>';
      }
    })();
    return pending;
  }

  window.erpBoot = boot;
  // عند الخروج من الحساب: تُفكّ الواجهة وتُغلق جلسة المستخدم في القسم، ويُلغى أي تحميل جارٍ
  window.erpReset = function () {
    seq++; state = 'idle';
    try { if (window.PQERP) window.PQERP.unmount(); } catch (e) {}
  };
  window.erpRetry = function () { const h = document.getElementById('p-erp'); if (h) h.innerHTML = ''; window.erpReset(); return boot(); };
})();
