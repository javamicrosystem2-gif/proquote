// ============================================================
// ProQuote — Preload Script
// جسر آمن بين الواجهة (Renderer) و Node (Main)
// فقط الواجهات المصرّح بها تُكشف هنا عبر contextBridge
// ============================================================

const { contextBridge, ipcRenderer } = require('electron');

// ===== تحميل شركة الجهاز قبل أي كود من صفحة البرنامج =====
// يعمل في الـ preload وبشكل متزامن (قبل كل سكربتات الصفحة)، فلا يقرأ البرنامج
// بيانات نصف محمّلة. قاعدة الشركة هي الأصل، وذاكرة المتصفح نسخة عمل تُبنى منها:
//   • أول تحميل لهذه النافذة في هذا الإقلاع: تُفرغ الذاكرة وتُملأ من قاعدة الشركة
//     النشطة دائماً — ولا يُعتمد ما على القرص مهما كان. فما عليه قد يكون قديماً أو
//     لشركة أخرى: ملف تخزين المتصفح قد يتوقف عن الكتابة أياماً دون أن يظهر ذلك
//     (مثيل آخر يمسك القفل، أو خروج غير نظيف)، فيعود ما كان لشركة أخرى عند بدء
//     شركة جديدة إن اعتُمد «غير الفارغ».
//   • استرجاع معلّق (بعد تبديل أو استعادة نسخة): كذلك — أياً من المسح أو الكتابة
//     وصل القرص قبل إعادة التشغيل.
//   • داخل الجلسة نفسها (إعادة تحميل الصفحة): تبقى الذاكرة إن كان وسم المالك
//     pq5_cid للنشطة، وإلا فليست ملك هذه الشركة فتُستبدل.
// يُفعَّل بوسيطة --pq-company-boot التي يمررها main.js لنافذته فقط.
(function bootCompany() {
  try {
    if (process.argv.indexOf('--pq-company-boot') < 0) return;
    const t0 = Date.now();
    const b = ipcRenderer.sendSync('storage:boot');
    if (!b || !b.cid) return;
    const owner = localStorage.getItem('pq5_cid');
    const need = b.first || b.pending || owner !== b.cid;
    let restored = false, count = 0, failed = 0;
    if (need) {
      const all = ipcRenderer.sendSync('storage:getAllSync');
      if (all && typeof all === 'object') {
        try { sessionStorage.clear(); } catch (_) {}
        localStorage.clear();
        // مفتاح تعذّر تحميله (سقف ذاكرة الصفحة) لا يُهمَل بصمت: الذاكرة ناقصة فلا تُدفع فوق القاعدة
        for (const k in all) { try { localStorage.setItem(k, all[k]); count++; } catch (_) { failed++; } }
        restored = true;
        if (failed) { try { localStorage.setItem('pq5_boot_err', '1'); } catch (_) {} }
      } else if (owner === b.cid) {
        // تعذّرت قراءة القاعدة والذاكرة لهذه الشركة: تُترك كما هي ولا تُدفع فوق القاعدة
        localStorage.setItem('pq5_boot_err', '1');
      } else {
        // تعذّرت قراءة القاعدة والذاكرة ليست لهذه الشركة: لا يظهر لشركة أخرى شيء
        try { sessionStorage.clear(); } catch (_) {}
        localStorage.clear();
        localStorage.setItem('pq5_boot_err', '1');
      }
    }
    localStorage.setItem('pq5_cid', b.cid);
    if (restored) { try { sessionStorage.setItem('pq_restored', '1'); } catch (_) {} }
    // العلم يُمسح فقط بعد تحميل ناجح — وإلا تُعاد المحاولة في الإقلاع القادم
    if (b.pending && restored) ipcRenderer.send('storage:bootDone');
    if (restored) { try { console.log('[boot] الشركة ' + b.cid + ' «' + b.name + '»: ' + count + ' مفتاحاً من قاعدتها في ' + (Date.now() - t0) + ' ملّي' + (failed ? (' — تعذر تحميل ' + failed + ' مفتاحاً (ذاكرة الصفحة ممتلئة)') : '')); } catch (_) {} }
  } catch (e) {
    try { console.error('[boot] تعذر تحميل الشركة:', e && e.message); } catch (_) {}
  }
})();

contextBridge.exposeInMainWorld('proquote', {
  // ---------- معلومات التطبيق ----------
  getVersion: () => ipcRenderer.invoke('app:get-version'),
  installLang: () => ipcRenderer.invoke('app:install-lang'),
  getUserDataPath: () => ipcRenderer.invoke('app:get-user-data-path'),
  relaunchApp: () => ipcRenderer.invoke('app:relaunch'),

  // ---------- حوارات الملفات ----------
  showSaveDialog: (options) => ipcRenderer.invoke('dialog:show-save', options),
  showOpenDialog: (options) => ipcRenderer.invoke('dialog:show-open', options),

  // ---------- نظام ERP (قناة واحدة محددة الأوامر — الصلاحيات تُنفَّذ في الخلفية) ----------
  erp: {
    open: (ctx) => ipcRenderer.invoke('erp:open', ctx),
    call: (method, args) => ipcRenderer.invoke('erp:call', method, args)
  },

  // ---------- التخزين الدائم (بديل localStorage) ----------
  storage: {
    getItem: (key) => ipcRenderer.invoke('storage:getItem', key),
    setItem: (key, value) => ipcRenderer.invoke('storage:setItem', key, value),
    removeItem: (key) => ipcRenderer.invoke('storage:removeItem', key),
    // دفعة المفاتيح المتغيرة في معاملة واحدة، ومسح فعلي من قاعدة الشركة
    mirror: (obj) => ipcRenderer.invoke('storage:mirror', obj),
    removeKeys: (keys) => ipcRenderer.invoke('storage:removeKeys', keys),
    // إعادة تحميل الذاكرة من قاعدة الشركة عند الإقلاع القادم (بعد استعادة نسخة)
    reloadFromDb: () => ipcRenderer.invoke('storage:reloadFromDb'),
    has: (key) => ipcRenderer.invoke('storage:has', key),
    keys: () => ipcRenderer.invoke('storage:keys'),
    clear: () => ipcRenderer.invoke('storage:clear'),
    flush: () => ipcRenderer.invoke('storage:flush'),
    stats: () => ipcRenderer.invoke('storage:stats'),
    getMeta: () => ipcRenderer.invoke('storage:getMeta')
  },

  // ---------- بيانات ملفات المستندات: سجل مستقل لكل ملف في قاعدة الشركة (خارج ذاكرة الصفحة) ----------
  docblobs: {
    put: (id, data, type) => ipcRenderer.invoke('docblobs:put', id, data, type),
    get: (id) => ipcRenderer.invoke('docblobs:get', id),
    thumb: (id) => ipcRenderer.invoke('docblobs:thumb', id),
    // مصغّر البطاقة يصنعه محرك العرض في الواجهة (يحترم اتجاه الصورة وشفافيتها) ويخزنه هنا
    thumbPut: (id, t) => ipcRenderer.invoke('docblobs:thumbPut', id, t),
    remove: (ids) => ipcRenderer.invoke('docblobs:remove', ids),
    removeAll: () => ipcRenderer.invoke('docblobs:removeAll'),
    keys: () => ipcRenderer.invoke('docblobs:keys'),
    same: (id, signature) => ipcRenderer.invoke('docblobs:same', id, signature)
  },

  // ---------- الشركات (تعدد الشركات بعزل كامل) ----------
  companies: {
    list: () => ipcRenderer.invoke('companies:list'),
    create: (name) => ipcRenderer.invoke('companies:create', name),
    setDefault: (id) => ipcRenderer.invoke('companies:set-default', id),
    current: () => ipcRenderer.invoke('companies:current'),
    remove: (id) => ipcRenderer.invoke('companies:delete', id),
    rename: (id, name) => ipcRenderer.invoke('companies:rename', id, name),
    // معلومات الشركة من قاعدتها (للبطاقة) وبذرة إعدادات شركة جديدة
    inspect: (id) => ipcRenderer.invoke('companies:inspect', id),
    seedSettings: (id, json) => ipcRenderer.invoke('companies:seedSettings', id, json)
  },

  // ---------- النسخ الاحتياطي والاستعادة ----------
  backup: {
    create: (customPath) => ipcRenderer.invoke('backup:create', customPath),
    restore: (srcPath, opts) => ipcRenderer.invoke('backup:restore', srcPath, opts),
    list: () => ipcRenderer.invoke('backup:list'),
    auto: () => ipcRenderer.invoke('backup:auto')
  },

  // ---------- الترحيل التلقائي ----------
  migration: {
    check: () => ipcRenderer.invoke('migration:check'),
    status: () => ipcRenderer.invoke('migration:status'),
    run: (source) => ipcRenderer.invoke('migration:run', source),
    // الاستماع لعرض الترحيل التلقائي
    onOffer: (callback) => {
      const handler = (_evt, data) => callback(data);
      ipcRenderer.on('migration:offer', handler);
      return () => ipcRenderer.removeListener('migration:offer', handler);
    }
  },

  // ---------- التصدير/الاستيراد ----------
  exportAll: () => ipcRenderer.invoke('export:all'),
  importAll: (dataObj) => ipcRenderer.invoke('import:all', dataObj),

  // ---------- ملف سيرفر المزامنة (للعميل يرفعه على سيرفره) ----------
  exportSyncServer: () => ipcRenderer.invoke('sync:export-server'),

  // ---------- الترخيص ----------
  license: {
    getState: () => ipcRenderer.invoke('license:getState'),
    isLicensed: () => ipcRenderer.invoke('license:isLicensed'),
    activate: (key) => ipcRenderer.invoke('license:activate', key),
    deviceId: () => ipcRenderer.invoke('license:deviceId'),
    hasFeature: (feature) => ipcRenderer.invoke('license:hasFeature', feature),
    getTier: () => ipcRenderer.invoke('license:getTier'),
    features: () => ipcRenderer.invoke('license:features'),
    sections: () => ipcRenderer.invoke('license:sections'),
    sectionAllowed: (sec) => ipcRenderer.invoke('license:sectionAllowed', sec)
  },

  // ---------- حد محاولات تسجيل الدخول (اسم المستخدم وحده يُرسل — لا الرمز) ----------
  loginThrottle: (action, name) => ipcRenderer.invoke('auth:throttle', action, name),

  // ---------- التخزين الآمن للملفات (FileStore) ----------
  files: {
    save: (name, data, type) => ipcRenderer.invoke('files:save', name, data, type),
    getMeta: (id) => ipcRenderer.invoke('files:getMeta', id),
    read: (id) => ipcRenderer.invoke('files:read', id),
    delete: (id) => ipcRenderer.invoke('files:delete', id),
    saveTo: (id, suggested) => ipcRenderer.invoke('files:saveTo', id, suggested),
    migrateDataURL: (dataURL) => ipcRenderer.invoke('files:migrateDataURL', dataURL),
    stats: () => ipcRenderer.invoke('files:stats'),
    openDir: () => ipcRenderer.invoke('files:openDir')
  },

  // ---------- التحديث التلقائي ----------
  updater: {
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    status: () => ipcRenderer.invoke('updater:status'),
    onUpdateStatus: (callback) => {
      const handler = (_evt, data) => callback(data);
      ipcRenderer.on('update-status', handler);
      return () => ipcRenderer.removeListener('update-status', handler);
    }
  },

  // ---------- استيراد/تصدير المنتجات ----------
  products: {
    import: (filePath, mode) => ipcRenderer.invoke('products:import', filePath, mode),
    export: (customPath) => ipcRenderer.invoke('products:export', customPath),
    sample: () => ipcRenderer.invoke('products:sample')
  },

  // ---------- استيراد/تصدير العملاء ----------
  clients: {
    import: (filePath, mode) => ipcRenderer.invoke('clients:import', filePath, mode),
    export: (customPath) => ipcRenderer.invoke('clients:export', customPath),
    sample: () => ipcRenderer.invoke('clients:sample')
  },

  // ---------- أحداث القائمة ----------
  eiRequest: (opts) => ipcRenderer.invoke('ei:request', opts),
  eiSign: (signerPath, docJson) => ipcRenderer.invoke('ei:sign', signerPath, docJson),

  // ---------- الفاتورة الإلكترونية v2 (منظومات متعددة الدول) ----------
  einvoice: {
    authorities: () => ipcRenderer.invoke('einvoice:authorities'),
    list: () => ipcRenderer.invoke('einvoice:list'),
    save: (p) => ipcRenderer.invoke('einvoice:save', p),
    remove: (id) => ipcRenderer.invoke('einvoice:delete', id),
    setDefault: (id) => ipcRenderer.invoke('einvoice:setDefault', id),
    migrate: (legacyCfg) => ipcRenderer.invoke('einvoice:migrate', legacyCfg),
    test: (id) => ipcRenderer.invoke('einvoice:test', id),
    signerStatus: (id) => ipcRenderer.invoke('einvoice:signerStatus', id),
    submit: (profileId, doc) => ipcRenderer.invoke('einvoice:submit', profileId, doc),
    logs: () => ipcRenderer.invoke('einvoice:logs')
  },

  // ---------- الطابعات: قائمة النظام + طباعة صامتة على طابعة محفوظة لكل قسم ----------
  printers: {
    list: () => ipcRenderer.invoke('print:getPrinters'),
    printHtml: (o) => ipcRenderer.invoke('print:html', o),
    snapshot: (o) => ipcRenderer.invoke('print:snapshot', o)
  },

  // ---------- المستندات: دمج ملفات المجلد في PDF واحد ----------
  documents: {
    mergeAll: (payload) => ipcRenderer.invoke('dc:mergeAll', payload)
  },

  // ---------- الماسح الضوئي ----------
  scanner: {
    acquire: (cfg) => ipcRenderer.invoke('scanner:acquire', cfg)
  },

  onMenuNewQuote: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('menu-new-quote', handler);
    return () => ipcRenderer.removeListener('menu-new-quote', handler);
  }
});
