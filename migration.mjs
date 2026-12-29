import { validDrawings } from './drawings.mjs';
const exactKeys = new Set(['xba1116a9.chart-views.v1', 'xba1116a9.structure-markers.v1']);
export const allowedKey = key => exactKeys.has(key) || /^radar-drawings-v1:(?:BingX:)?[A-Z0-9_]+:\d+$/.test(key) || /^xba1116a9\.appearance:[a-zA-Z0-9_-]{1,64}$/.test(key);
function safeJson(value, depth = 0) {
  if (depth > 15) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.length <= 4000;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 1000 && value.every(item => safeJson(item, depth + 1));
  return typeof value === 'object' && Object.keys(value).length <= 500 && Object.entries(value).every(([key, item]) => key.length <= 256 && !['__proto__', 'constructor', 'prototype'].includes(key) && safeJson(item, depth + 1));
}
function clean(key, raw) {
  if (!allowedKey(key)) throw new Error('備份包含非行情設定，未匯入。');
  const value = JSON.parse(raw); if (!safeJson(value)) throw new Error('設定格式或深度無效。');
  if (!key.startsWith('radar-drawings-v1:')) return JSON.stringify(value);
  const drawings = validDrawings(value);
  if (!Array.isArray(value) || value.length !== drawings.length) throw new Error('繪圖內容無效或超過 100 筆。');
  return JSON.stringify(drawings.map(item => ({ id: item.id, type: item.type, points: item.points.map(point => ({ time: point.time, price: point.price })) })));
}
export function exportSettings(storage) {
  const entries = [];
  for (let index = 0; index < storage.length; index++) { const key = storage.key(index); if (allowedKey(key)) entries.push({ key, value: clean(key, storage.getItem(key)) }); }
  return JSON.stringify({ schema: 'shengqi-crypto-browser-settings', version: 1, exportedAt: new Date().toISOString(), entries });
}
export function importSettings(storage, text) {
  if (new TextEncoder().encode(text).length > 1024 * 1024) throw new Error('備份超過 1 MB，未匯入。');
  const envelope = JSON.parse(text);
  if (!envelope || envelope.schema !== 'shengqi-crypto-browser-settings' || envelope.version !== 1 || !Array.isArray(envelope.entries) || envelope.entries.length > 500) throw new Error('不是支援的行情備份。');
  const prepared = new Map();
  for (const entry of envelope.entries) {
    if (!entry || typeof entry.key !== 'string' || typeof entry.value !== 'string') throw new Error('備份格式無效。');
    let value = clean(entry.key, entry.value);
    const existing = storage.getItem(entry.key);
    if (existing !== null) {
      if (!entry.key.startsWith('radar-drawings-v1:')) continue;
      const before = JSON.parse(clean(entry.key, existing)), incoming = JSON.parse(value), merged = new Map(before.map(item => [item.id, item]));
      // Existing drawings win when an older backup contains the same ID.
      for (const drawing of incoming) if (!merged.has(drawing.id)) merged.set(drawing.id, drawing);
      if (merged.size > 100) throw new Error('合併後繪圖超過 100 筆，未修改既有資料。');
      value = JSON.stringify([...merged.values()]);
    }
    prepared.set(entry.key, value);
  }
  const before = new Map([...prepared.keys()].map(key => [key, storage.getItem(key)]));
  try { for (const [key, value] of prepared) storage.setItem(key, value); }
  catch (error) { for (const [key, value] of before) { if (value === null) storage.removeItem(key); else storage.setItem(key, value); } throw error; }
  return prepared.size;
}
if (typeof document !== 'undefined') {
  const controls = document.createElement('div'); controls.style.cssText = 'display:flex;flex-wrap:wrap;gap:12px;padding:20px;max-width:1440px;margin:auto;color:#ddd;font:14px sans-serif';
  const exportButton = document.createElement('button'), importButton = document.createElement('button'), file = document.createElement('input'), status = document.createElement('span');
  exportButton.textContent = '匯出本機設定'; importButton.textContent = '匯入本機設定'; file.type = 'file'; file.accept = 'application/json,.json'; file.hidden = true; status.setAttribute('role', 'status');
  for (const button of [exportButton, importButton]) { button.type = 'button'; button.style.cssText = 'min-height:44px;padding:8px 14px;color:#eee;background:#171717;border:1px solid #444;border-radius:6px;cursor:pointer'; }
  exportButton.addEventListener('click', () => {
    try { const blob = new Blob([exportSettings(localStorage)], { type: 'application/json' }), url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'Crypto-本機設定.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); status.textContent = '已匯出繪圖與本機設定，不包含帳號憑證。'; }
    catch (error) { status.textContent = error.message; }
  });
  importButton.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const selected = file.files?.[0]; if (!selected) return;
    try { if (selected.size > 1024 * 1024) throw new Error('備份超過 1 MB。'); const count = importSettings(localStorage, await selected.text()); status.textContent = `已合併 ${count} 項設定；重新整理後套用，原有繪圖保留。`; }
    catch (error) { status.textContent = error.message; }
    finally { file.value = ''; }
  });
  controls.append(exportButton, importButton, file, status); document.body.append(controls);
}
