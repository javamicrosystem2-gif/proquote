// ============================================================
// ProQuote — كاميرا وهمية لفحص مسح الباركود بالكاميرا
// يرسم باركود EAN-13 في فيديو Y4M، فيُرى كجهاز تصوير وهمي حين يُشغَّل كروميوم بـ
// PQTEST_FAKE_CAM=<المسار> (انظر src/main/main.js). للفحص فقط.
//   node shoot/fake-cam.js <out.y4m> <code13> [fps head tail]
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const inv = (s) => s.split('').map((c) => (c === '1' ? '0' : '1')).join('');
const rev = (s) => s.split('').reverse().join('');
const G = L.map((s) => inv(rev(s))), R = L.map(inv);
const PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
// وحدات الباركود (95 وحدة): حارس + 6 أرقام يسرى بترتيب حسب الرقم الأول + وسيط + 6 يمنى + حارس
function ean13(c) {
  let s = 0; for (let i = 0; i < 12; i++) s += Number(c[i]) * (i % 2 ? 3 : 1);
  if (!/^\d{13}$/.test(c) || String((10 - (s % 10)) % 10) !== c[12]) throw new Error('ليس باركود EAN-13 صحيحاً: ' + c);
  const par = PAR[Number(c[0])];
  let bits = '101';
  for (let i = 1; i <= 6; i++) bits += (par[i - 1] === 'L' ? L : G)[Number(c[i])];
  bits += '01010';
  for (let i = 7; i < 13; i++) bits += R[Number(c[i])];
  return bits + '101';
}
// يكتب الملف ويعيد مساره (الافتراضي: داخل مجلد مؤقت باسم الباركود). يبدأ الفيديو بثوانٍ خالية من أي
// رمز (head) ثم يعرض الباركود (tail ثانية)، ليجوز فحص إيقاف الكاميرا قبل أن تقرأ، ثم فحص قراءتها
function write(out, code, o) {
  o = o || {};
  const W = o.W || 640, H = o.H || 480, fps = o.fps || 5, head = o.head == null ? 4 : o.head, tail = o.tail == null ? 10 : o.tail;
  code = String(code);
  out = out || path.join(os.tmpdir(), 'pq-fake-cam-' + code + '.y4m');
  const bits = ean13(code);
  const mod = Math.max(2, Math.floor((W * 0.7) / bits.length)), bw = bits.length * mod, bh = Math.floor(H * 0.45);
  const x0 = Math.floor((W - bw) / 2), y0 = Math.floor((H - bh) / 2);
  const Y = Buffer.alloc(W * H, 235), U = Buffer.alloc((W >> 1) * (H >> 1), 128), V = Buffer.alloc(U.length, 128);
  for (let x = 0; x < bw; x++) {
    if (bits[Math.floor(x / mod)] !== '1') continue;
    for (let y = 0; y < bh; y++) Y[(y0 + y) * W + x0 + x] = 16;
  }
  const plain = Buffer.alloc(W * H, 235);
  const frame = (y) => Buffer.concat([Buffer.from('FRAME\n'), y, U, V]), blank = frame(plain), bar = frame(Y);
  const parts = [Buffer.from('YUV4MPEG2 W' + W + ' H' + H + ' F' + fps + ':1 Ip A1:1 C420jpeg\n')];
  for (let i = 0; i < Math.round(head * fps); i++) parts.push(blank);
  for (let i = 0; i < Math.round(tail * fps); i++) parts.push(bar);
  fs.writeFileSync(out, Buffer.concat(parts));
  return out;
}

module.exports = { write, ean13 };
if (require.main === module) {
  try { const a = process.argv.slice(2); console.log(write(a[0], a[1], { fps: Number(a[2]) || undefined, head: a[3] == null ? undefined : Number(a[3]), tail: a[4] == null ? undefined : Number(a[4]) })); }
  catch (e) { console.error(e.message); process.exit(1); }
}
