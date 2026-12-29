const TYPES = { trend: 2, horizontal: 1, rectangle: 2, fib: 2, long: 3, short: 3 };
const STORAGE = 'radar-drawings-v1:';
export function validDrawings(value) {
  return Array.isArray(value) ? value.slice(0, 100).filter(item => item && Object.hasOwn(TYPES, item.type) && typeof item.id === 'string' && /^[a-z0-9-]{1,64}$/.test(item.id) && Array.isArray(item.points) && item.points.length === TYPES[item.type] && item.points.every(p => p && Number.isFinite(p.time) && p.time > 0 && Number.isFinite(p.price) && p.price > 0)) : [];
}
export function positionMetrics(type, points) {
  const [entry, stop, target] = points.map(p => p.price);
  const valid = type === 'long' ? stop < entry && target > entry : stop > entry && target < entry;
  return { valid, risk: Math.abs(entry - stop) / entry * 100, reward: Math.abs(target - entry) / Math.abs(entry - stop) };
}
export function attachDrawings({ container, chart, series, getState }) {
  const toolbar = document.createElement('div');
  toolbar.className = 'tx-draw-tools'; toolbar.setAttribute('role', 'toolbar'); toolbar.setAttribute('aria-label', '圖表繪圖工具');
  const tools = [['select', '選取'], ['trend', '趨勢線'], ['horizontal', '水平線'], ['fib', '費波那契']];
  toolbar.innerHTML = tools.map(([type, label]) => `<button type="button" data-draw="${type}" aria-pressed="false">${label}</button>`).join('') + '<button type="button" data-draw="delete">刪除選取</button><button type="button" data-draw="undo">復原</button><button type="button" data-draw="clear">清空繪圖</button><span role="status" aria-live="polite"></span>';
  container.before(toolbar);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('tx-drawing-overlay'); svg.setAttribute('aria-label', '繪圖操作區');
  container.append(svg);
  let key = '', items = [], draft = [], preview = null, mode = 'select', selected = null, drag = null, undo = [], signature = null, destroyed = false;
  const status = toolbar.querySelector('[role="status"]');
  const instructions = { select: '點選繪圖可編輯；拖曳圓點調整位置。', trend: '依序點選起點、終點。', horizontal: '點選價格位置。', rectangle: '依序點選矩形的兩個對角。', fib: '依序點選費波那契的起點、終點。', long: '依序點選進場、下方止損、上方目標。', short: '依序點選進場、上方止損、下方目標。' };
  const copy = () => JSON.stringify(items);
  const checkpoint = () => { undo.push(copy()); if (undo.length > 30) undo.shift(); };
  function save() {
    try { localStorage.setItem(STORAGE + key, copy()); status.textContent = '繪圖已儲存在此瀏覽器。'; }
    catch { status.textContent = '無法保存繪圖，關閉頁面後可能遺失。'; }
    signature = null; render();
  }
  function tool(next) {
    mode = next; draft = []; preview = null; drag = null;
    svg.style.pointerEvents = mode === 'select' ? 'none' : 'auto';
    svg.style.cursor = mode === 'select' ? 'default' : 'crosshair';
    toolbar.querySelectorAll('[data-draw]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.draw === mode)));
    status.textContent = instructions[mode]; signature = null; render();
  }
  function context() {
    const state = getState(), next = state?.key || '';
    if (next !== key) {
      key = next; selected = null; undo = []; items = []; tool('select');
      if (key) try { items = validDrawings(JSON.parse(localStorage.getItem(STORAGE + key) || '[]')); } catch { items = []; }
      signature = null;
    }
    toolbar.querySelectorAll('button').forEach(b => { b.disabled = !key || (b.dataset.draw === 'delete' && !selected) || (b.dataset.draw === 'undo' && !undo.length); });
    return state;
  }
  function toPoint(event) {
    const state = getState(); if (!state?.bars.length) return null;
    const rect = svg.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
    if (x < 0 || x > chart.timeScale().width() || y < 0 || y > chart.panes()[0].getHeight()) return null;
    const logical = chart.timeScale().coordinateToLogical(x), price = series.coordinateToPrice(y);
    if (logical === null || price === null || price <= 0) return null;
    const index = Math.max(0, Math.min(state.bars.length - 1, Math.round(logical)));
    return { time: state.bars[index].time / 1000 + (logical - index) * state.minutes * 60, price };
  }
  function xy(point, state) {
    // Anchor to candle timestamps so newly loaded bars cannot shift saved drawings.
    const bars = state.bars, time = point.time * 1000;
    let lo = 0, hi = bars.length - 1;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (bars[mid].time <= time) lo = mid; else hi = mid - 1; }
    const step = lo + 1 < bars.length ? (bars[lo + 1].time - bars[lo].time) / 1000 : state.minutes * 60;
    return { x: chart.timeScale().logicalToCoordinate(lo + (point.time - bars[lo].time / 1000) / step), y: series.priceToCoordinate(point.price) };
  }
  function render() {
    if (destroyed) return;
    const state = getState(); if (!state?.bars.length) { svg.replaceChildren(); return; }
    const width = chart.timeScale().width(), height = chart.panes()[0].getHeight();
    svg.setAttribute('width', String(width)); svg.setAttribute('height', String(height));
    svg.style.width = width + 'px'; svg.style.height = height + 'px';
    const all = [...items, ...(draft.length ? [{ id: 'draft', type: mode, points: [...draft, ...(preview ? [preview] : [])].slice(0, TYPES[mode]) }] : [])];
    const markup = all.map(item => {
      const p = item.points.map(point => xy(point, state));
      if (!p.length || p.some(v => v.x === null || v.y === null || !Number.isFinite(v.x) || !Number.isFinite(v.y))) return '';
      const [a, b = a, c = b] = p, color = item.id === selected ? '#ffffff' : '#81b6ff';
      const line = (x1, y1, x2, y2, stroke = color) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}"/>`;
      const label = (x, y, text) => `<text x="${x}" y="${Math.max(13, y - 5)}" fill="${color}" stroke="#000" stroke-width="3" paint-order="stroke" font-size="11">${text}</text>`;
      let shape = '';
      if (item.type === 'horizontal') shape = line(0, a.y, width, a.y) + label(8, a.y, item.points[0].price.toFixed(state.digits));
      if (item.type === 'trend') shape = line(a.x, a.y, b.x, b.y);
      if (item.type === 'rectangle') shape = `<rect x="${Math.min(a.x,b.x)}" y="${Math.min(a.y,b.y)}" width="${Math.abs(a.x-b.x)}" height="${Math.abs(a.y-b.y)}" fill="#81b6ff" fill-opacity=".10" stroke="${color}"/>`;
      if (item.type === 'fib') shape = [0,.236,.382,.5,.618,.786,1].map(r => { const y = a.y + (b.y-a.y)*r; return line(a.x,y,b.x,y) + label(Math.min(a.x,b.x)+4,y,`${r} · ${(item.points[0].price+((item.points[1]?.price ?? item.points[0].price)-item.points[0].price)*r).toFixed(state.digits)}`); }).join('');
      if (item.type === 'long' || item.type === 'short') {
        const end = Math.max(a.x + 90, c.x), metrics = item.points.length === 3 ? positionMetrics(item.type,item.points) : null;
        shape = `<rect x="${a.x}" y="${Math.min(a.y,b.y)}" width="${end-a.x}" height="${Math.abs(a.y-b.y)}" fill="#ee5566" fill-opacity=".18" stroke="#ee5566"/><rect x="${a.x}" y="${Math.min(a.y,c.y)}" width="${end-a.x}" height="${Math.abs(a.y-c.y)}" fill="#39c998" fill-opacity=".18" stroke="#39c998"/>` + line(a.x,a.y,end,a.y) + label(a.x+4,a.y,`進場 ${item.points[0].price.toFixed(state.digits)}`) + label(a.x+4,b.y,`SL ${item.points[1]?.price.toFixed(state.digits) || '—'}`) + label(a.x+4,c.y,metrics?.valid ? `TP ${item.points[2].price.toFixed(state.digits)} · ${metrics.reward.toFixed(2)}R · SL ${metrics.risk.toFixed(2)}%` : '選擇止損與目標');
      }
      const handles = item.id === selected ? p.map((v,i) => `<circle data-handle="${i}" cx="${v.x}" cy="${v.y}" r="7" fill="#000" stroke="#fff" stroke-width="2" style="pointer-events:all;cursor:move"/>`).join('') : '';
      return `<g data-id="${item.id}" fill="none" stroke-width="2" style="pointer-events:${mode === 'select' ? 'visiblePainted' : 'none'};cursor:pointer">${shape}${handles}</g>`;
    }).join('');
    if (markup !== signature) { svg.innerHTML = markup; signature = markup; }
  }
  toolbar.addEventListener('click', event => {
    const action = event.target.closest('[data-draw]')?.dataset.draw; if (!action || !context()) return;
    if (action === 'delete' && selected) { checkpoint(); items = items.filter(v => v.id !== selected); selected = null; save(); }
    else if (action === 'undo' && undo.length) { items = validDrawings(JSON.parse(undo.pop())); selected = null; save(); }
    else if (action === 'clear') { if (items.length && window.confirm('清除此合約、此週期的全部繪圖？')) { checkpoint(); items = []; selected = null; save(); } }
    else if (action === 'select' || Object.hasOwn(TYPES, action)) tool(action);
    context();
  });
  svg.addEventListener('pointerdown', event => {
    context(); const point = toPoint(event); if (!point) return;
    event.preventDefault(); event.stopPropagation();
    if (mode === 'select') {
      const group = event.target.closest('[data-id]'); selected = group?.dataset.id || null;
      if (event.target.hasAttribute('data-handle') && selected) { checkpoint(); drag = { id: selected, index: Number(event.target.dataset.handle) }; svg.setPointerCapture(event.pointerId); }
      signature = null; render(); context(); return;
    }
    if (items.length >= 100) { status.textContent = '此合約週期最多保存 100 個繪圖。'; return; }
    draft.push(point); preview = null;
    if (draft.length === TYPES[mode]) {
      if ((mode === 'long' || mode === 'short') && !positionMetrics(mode,draft).valid) { draft = []; status.textContent = '止損或目標方向不正確，請重新點選。'; render(); return; }
      checkpoint(); items.push({ id: crypto.randomUUID(), type: mode, points: draft }); selected = items.at(-1).id; tool('select'); save();
    } else { status.textContent = `${instructions[mode]}（已選 ${draft.length} 點）`; render(); }
  });
  svg.addEventListener('pointermove', event => {
    const point = toPoint(event); if (!point) return;
    if (drag) { const item = items.find(v => v.id === drag.id); if (item) { item.points[drag.index] = point; render(); } }
    else if (draft.length) { preview = point; render(); }
  });
  function finishDrag(event) {
    if (!drag) return;
    const item = items.find(v => v.id === drag.id);
    if (item && ['long','short'].includes(item.type) && !positionMetrics(item.type,item.points).valid) { items = validDrawings(JSON.parse(undo.pop())); status.textContent = '止損或目標方向不正確，已還原。'; }
    drag = null; if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId); save();
  }
  svg.addEventListener('pointerup', finishDrag);
  svg.addEventListener('pointercancel', event => { if (drag) { items = validDrawings(JSON.parse(undo.pop())); drag = null; save(); } if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId); });
  const onKey = event => {
    if (['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName) || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') { tool('select'); selected = null; render(); }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selected) { event.preventDefault(); checkpoint(); items = items.filter(v => v.id !== selected); selected = null; save(); }
  };
  document.addEventListener('keydown', onKey);
  const timer = setInterval(() => { context(); render(); }, 100);
  tool('select'); context();
  return { destroy() { destroyed = true; clearInterval(timer); document.removeEventListener('keydown',onKey); toolbar.remove(); svg.remove(); }, refresh() { context(); signature = null; render(); } };
}
