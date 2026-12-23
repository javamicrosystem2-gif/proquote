'use strict';
// جسر شاشة المطبخ المنفصلة: أصغر ما تحتاجه النافذة — تستقبل حالتها من الخلفية
// وترسل أفعالها (بدء التحضير · جاهز · مُسلَّم) فتُنفَّذ بجلسة نافذة الواجهة التي فتحتها.
// لا تصل منها إلى القاعدة ولا إلى بيانات الشركة ولا إلى أي قناة أخرى.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pqKds', {
  onState: (fn) => { ipcRenderer.on('erp:kds', (_e, s) => { try { fn(s); } catch (_) {} }); },
  state: () => ipcRenderer.invoke('erp:kdsAct', 'state', {}),
  act: (kind, a) => ipcRenderer.invoke('erp:kdsAct', kind, a || {}),
  filter: (f) => ipcRenderer.invoke('erp:kdsAct', 'filter', f || {}),
  conf: () => ipcRenderer.invoke('erp:kdsConf'),
  close: () => ipcRenderer.send('erp:kdsClose')
});
