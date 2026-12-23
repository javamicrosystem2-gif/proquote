'use strict';
// أقسام المهن (إعدادات ERP): تفعيل مهنة ينشئ قسمها بأدواتها وحقولها، وإيقافه
// يحتاج إفراغه أولاً. التمكين والإيقاف للمالك والمدير (settings.write).
const { ErpError, audit } = require('../db');
const registry = require('../registry');
const prof = require('../professions');

module.exports = {
  'professions.list': { need: 'meta', fn(ctx) {
    const { db } = ctx;
    return prof.all(db).map(r => {
      const p = registry.get(r.id);
      return Object.assign({ id: r.id, pos: r.pos, active: !!r.active, at: r.at, name: p ? p.name : r.id, icon: p ? p.icon : null, view: p ? registry.view(p) : null }, prof.counts(db, r.id));
    });
  } },
  'professions.enable': { need: 'settings.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const id = String(a && a.id || '');
    const row = prof.enable(db, id, sess.uid);
    audit(db, sess.uid, 'profession.enable', 'professions', id, { name: (registry.get(id) || {}).name });
    return { ok: true, row };
  } },
  'professions.disable': { need: 'settings.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const id = String(a && a.id || '');
    prof.disable(db, id);
    audit(db, sess.uid, 'profession.disable', 'professions', id, { name: (registry.get(id) || {}).name });
    return { ok: true };
  } }
};
