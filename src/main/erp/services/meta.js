'use strict';
// معلومات عامة: سجل المهن، وسياق الشركة من بيانات البرنامج (قراءة فقط)
const registry = require('../registry');
const session = require('../session');
const settings = require('./settings');

module.exports = {
  'meta.registry': { need: 'meta', fn(ctx) { return { professions: registry.list(), families: registry.FAMILIES, flagLabels: registry.FLAG_LABELS, enabled: require('../professions').enabledIds(ctx.db) }; } },
  'meta.context': { need: 'meta', fn(ctx) {
    const kv = require('../../db');
    let s = null;
    try { s = JSON.parse(kv.getItem('pq5_s') || 'null'); } catch (_) { s = null; }
    const s2 = s && typeof s === 'object' ? s : {};
    let active = null; try { active = require('../../companies').active(); } catch (_) {}
    return {
      companyId: ctx.cid, companyName: s2.companyName || '', taxNumber: s2.taxNumber || '', phone: s2.phone || '',
      address: s2.address || '', logo: typeof s2.logo === 'string' ? s2.logo : '', taxRate: Number(s2.taxRate) || 0,
      companyActive: active ? { id: String(active.id), name: active.name } : null,
      settings: settings.get(ctx.db)
    };
  } },
  'meta.hostUsers': { need: 'meta', fn() {
    return session.hostUsers().map(u => ({ id: u.id, name: u.name || u.username || '', username: u.username || '', role: u.role || '', active: u.active !== false }));
  } },
  'meta.audit': { need: 'audit.read', fn(ctx, a) {
    const { page } = require('./common');
    const { limit, offset } = page(a, 50, 200);
    const like = a && a.q ? '%' + String(a.q).slice(0, 80) + '%' : null;
    const where = like ? 'WHERE action LIKE ? OR entity LIKE ? OR detail LIKE ?' : '';
    const args = like ? [like, like, like] : [];
    const total = ctx.db.prepare('SELECT COUNT(*) AS c FROM audit_log ' + where).get(...args).c;
    const rows = ctx.db.prepare('SELECT * FROM audit_log ' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...args, limit, offset);
    return { rows, total, limit };
  } },
  'meta.stats': { need: 'meta', fn(ctx) {
    const n = (sql) => { try { return ctx.db.prepare(sql).get().c; } catch (_) { return 0; } };
    const s = settings.get(ctx.db);
    return {
      products: n('SELECT COUNT(*) AS c FROM products WHERE deleted_at IS NULL'), branches: n('SELECT COUNT(*) AS c FROM branches WHERE deleted_at IS NULL'),
      sales: n("SELECT COUNT(*) AS c FROM sales WHERE status = 'paid'"), customers: n('SELECT COUNT(*) AS c FROM customers WHERE deleted_at IS NULL'),
      held: n("SELECT COUNT(*) AS c FROM sales WHERE status = 'held'"), users: n('SELECT COUNT(*) AS c FROM erp_users'),
      schema: ctx.db.pragma('user_version', { simple: true }), pendingSync: n('SELECT COUNT(*) AS c FROM outbox WHERE synced_at IS NULL'),
      outboxNote: 'جاهز لمرحلة المزامنة بين الأجهزة', settings: s
    };
  } }
};
