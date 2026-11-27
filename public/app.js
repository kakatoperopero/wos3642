const labels = { inquiry: '問い合わせ', reviewing: '確認中', approved: '受入承認', invited: '招待済', migrated: '移民済', declined: '見送り', cancelled: '取消' };
const state = { periods: [], boxes: [], candidates: [], activePeriod: null, activeTab: 'candidates' };
const $ = function (selector, root) { return (root || document).querySelector(selector); };
const $$ = function (selector, root) { return Array.from((root || document).querySelectorAll(selector)); };

async function api(path, options) {
  const response = await fetch('/api/' + path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {}));
  const data = await response.json().catch(function () { return {}; });
  if (!response.ok) throw new Error(data.error || '通信に失敗しました');
  return data;
}

function showNotice(message, ok) {
  const node = $('#notice');
  node.textContent = message;
  node.className = ok ? 'notice ok' : 'notice';
  node.hidden = false;
  window.setTimeout(function () { node.hidden = true; }, 6000);
}

function activePeriod() { return state.periods.find(function (period) { return String(period.id) === String(state.activePeriod); }) || null; }
function candidateForPeriod() { return state.candidates.filter(function (candidate) { return String(candidate.period_id) === String(state.activePeriod); }); }
function formatMonth(value) { const parts = value.split('-'); return parts[0] + '年' + Number(parts[1]) + '月'; }
function badgeClass(status) { return status === 'migrated' ? 'success' : status === 'invited' || status === 'approved' ? 'warn' : status === 'declined' || status === 'cancelled' ? 'dim' : ''; }
function cellMain(text) { const element = document.createElement('div'); element.className = 'cell-main'; element.textContent = text || '—'; return element; }
function cellSub(text) { const element = document.createElement('div'); element.className = 'cell-sub'; element.textContent = text || ''; return element; }
function makeCell(row, content) { const cell = document.createElement('td'); if (typeof content === 'string') cell.textContent = content; else if (content) cell.append(content); row.append(cell); return cell; }
function makeBadge(text, className) { const node = document.createElement('span'); node.className = 'badge ' + (className || ''); node.textContent = text; return node; }

function render() {
  const hasPeriods = state.periods.length > 0;
  $('#empty-state').hidden = hasPeriods;
  $('#workspace').hidden = !hasPeriods;
  if (!hasPeriods) return;
  if (!state.periods.some(function (period) { return String(period.id) === String(state.activePeriod); })) state.activePeriod = String(state.periods[0].id);
  renderPeriodSelect(); renderMetrics(); renderCandidates(); renderBoxes(); renderPeriods(); renderTabs();
}

function renderPeriodSelect() {
  const select = $('#period-select');
  select.replaceChildren();
  state.periods.forEach(function (period) {
    const option = document.createElement('option'); option.value = period.id; option.textContent = formatMonth(period.period_month); option.selected = String(period.id) === String(state.activePeriod); select.append(option);
  });
  $('#period-notes').textContent = activePeriod().notes || 'このフェーズの枠数・候補者を管理';
}

function renderMetrics() {
  const period = activePeriod();
  const totalUsed = Number(period.used_special || 0) + Number(period.used_normal || 0);
  const specialLeft = Math.max(0, Number(period.special_quota) - Number(period.used_special || 0));
  const normalLeft = Math.max(0, Number(period.normal_quota) - Number(period.used_normal || 0));
  const totalLeft = Math.max(0, Number(period.total_quota) - totalUsed);
  const metrics = [
    ['招待総枠数', totalLeft, '/' + period.total_quota + ' 枠', totalUsed + ' 枠消費済', 'accent'],
    ['特別招待', specialLeft, '/' + period.special_quota + ' 枠', Number(period.used_special || 0) + ' 枠消費済', ''],
    ['通常招待', normalLeft, '/' + period.normal_quota + ' 枠', Number(period.used_normal || 0) + ' 枠消費済', '']
  ];
  const root = $('#metrics'); root.replaceChildren();
  metrics.forEach(function (item) {
    const card = document.createElement('article'); card.className = 'metric ' + item[4];
    const label = document.createElement('div'); label.className = 'metric-label'; label.textContent = item[0] + ' 残り';
    const value = document.createElement('div'); value.className = 'metric-value'; value.textContent = item[1];
    const small = document.createElement('small'); small.textContent = ' ' + item[2]; value.append(small);
    const sub = document.createElement('div'); sub.className = 'metric-sub'; sub.textContent = item[3];
    card.append(label, value, sub); root.append(card);
  });
}

function renderCandidates() {
  const root = $('#view-candidates'); root.replaceChildren();
  const head = document.createElement('div'); head.className = 'view-head';
  const title = document.createElement('div'); title.innerHTML = '<h2>候補者一覧</h2><p>招待枠の消費状況と移民先の箱を確認します</p>';
  const add = document.createElement('button'); add.className = 'button button-primary'; add.textContent = '＋ 候補者を登録'; add.addEventListener('click', function () { openCandidate(); });
  head.append(title, add); root.append(head);
  const candidates = candidateForPeriod();
  if (!candidates.length) { const empty = document.createElement('div'); empty.className = 'empty-row'; empty.textContent = 'このフェーズの候補者はまだ登録されていません'; root.append(empty); return; }
  const wrap = document.createElement('div'); wrap.className = 'table-wrap'; const table = document.createElement('table'); const thead = document.createElement('thead');
  thead.innerHTML = '<tr><th>候補者</th><th>招待区分</th><th>状態</th><th>枠</th><th>移民同盟（箱）</th><th></th></tr>';
  const tbody = document.createElement('tbody');
  candidates.forEach(function (candidate) {
    const row = document.createElement('tr'); const nameCell = document.createElement('td');
    nameCell.append(cellMain(candidate.game_name), cellSub((candidate.source_server ? ' #' + candidate.source_server : '') + (candidate.power ? '　総力 ' + candidate.power : '')));
    row.append(nameCell);
    makeCell(row, makeBadge(candidate.invite_type === 'special' ? '特別招待' : '通常招待', candidate.invite_type));
    makeCell(row, makeBadge(labels[candidate.status] || candidate.status, badgeClass(candidate.status)));
    makeCell(row, makeBadge((candidate.slot_consumed ? '消費済 ' : '未消費 ') + candidate.slot_count + '枠', candidate.slot_consumed ? 'success' : ''));
    makeCell(row, candidate.box_name ? candidate.box_name + (candidate.box_tag ? ' (' + candidate.box_tag + ')' : '') : '未割当');
    const action = document.createElement('button'); action.className = 'table-action'; action.textContent = '編集'; action.addEventListener('click', function () { openCandidate(candidate); });
    makeCell(row, action); tbody.append(row);
  });
  table.append(thead, tbody); wrap.append(table); root.append(wrap);
}

function renderBoxes() {
  const root = $('#view-boxes'); root.replaceChildren();
  const head = document.createElement('div'); head.className = 'view-head';
  const title = document.createElement('div'); title.innerHTML = '<h2>移民同盟（箱）</h2><p>候補者を受け入れる同盟を管理します</p>';
  const add = document.createElement('button'); add.className = 'button button-primary'; add.textContent = '＋ 箱を追加'; add.addEventListener('click', function () { $('#box-dialog').showModal(); });
  head.append(title, add); root.append(head);
  if (!state.boxes.length) { const empty = document.createElement('div'); empty.className = 'empty-row'; empty.textContent = '移民用の箱が登録されていません'; root.append(empty); return; }
  const grid = document.createElement('div'); grid.className = 'box-grid';
  state.boxes.forEach(function (box) {
    const card = document.createElement('article'); card.className = 'box-card';
    const h = document.createElement('h3'); h.textContent = box.name;
    const p = document.createElement('p'); p.textContent = box.alliance_tag || '同盟タグ未設定';
    const cap = document.createElement('div'); cap.className = 'box-capacity'; const capacity = Number(box.capacity || 0);
    cap.textContent = capacity > 0 ? Number(box.assigned_count || 0) + ' / ' + capacity + ' 人' : Number(box.assigned_count || 0) + ' 人を割当';
    card.append(h, p, cap);
    if (capacity > 0) { const bar = document.createElement('div'); bar.className = 'progress'; const fill = document.createElement('span'); fill.style.width = Math.min(100, Number(box.assigned_count || 0) / capacity * 100) + '%'; bar.append(fill); card.append(bar); }
    if (box.notes) card.append(cellSub(box.notes));
    grid.append(card);
  });
  root.append(grid);
}

function renderPeriods() {
  const root = $('#view-periods'); root.replaceChildren();
  const head = document.createElement('div'); head.className = 'view-head';
  const title = document.createElement('div'); title.innerHTML = '<h2>フェーズ一覧</h2><p>月ごとの枠数と消費状況</p>'; head.append(title); root.append(head);
  const wrap = document.createElement('div'); wrap.className = 'table-wrap'; const table = document.createElement('table'); const thead = document.createElement('thead');
  thead.innerHTML = '<tr><th>対象月</th><th>招待総枠数</th><th>特別招待</th><th>通常招待</th><th>メモ</th><th></th></tr>';
  const tbody = document.createElement('tbody');
  state.periods.forEach(function (period) {
    const row = document.createElement('tr');
    makeCell(row, cellMain(formatMonth(period.period_month)));
    makeCell(row, String((Number(period.used_special || 0) + Number(period.used_normal || 0)) + ' / ' + period.total_quota));
    makeCell(row, String(Number(period.used_special || 0) + ' / ' + period.special_quota));
    makeCell(row, String(Number(period.used_normal || 0) + ' / ' + period.normal_quota));
    makeCell(row, period.notes || '—');
    const edit = document.createElement('button'); edit.className = 'table-action'; edit.textContent = '枠を編集'; edit.addEventListener('click', function () { openPeriod(period); });
    makeCell(row, edit); tbody.append(row);
  });
  table.append(thead, tbody); wrap.append(table); root.append(wrap);
}

function renderTabs() {
  $$('.tab').forEach(function (tab) { tab.classList.toggle('active', tab.dataset.tab === state.activeTab); });
  $$('.view').forEach(function (view) { view.hidden = view.id !== 'view-' + state.activeTab; });
}

async function refresh() {
  const data = await api('bootstrap');
  state.periods = data.periods.map(function (period) {
    return Object.assign({}, period, { total_quota: Number(period.special_quota || 0) + Number(period.normal_quota || 0) });
  });
  state.boxes = data.boxes; state.candidates = data.candidates; render();
}

function readForm(form) { return Object.fromEntries(new FormData(form).entries()); }
function closeDialog(event) { event.preventDefault(); event.currentTarget.closest('dialog').close(); }
function setDefaultMonth(form) { const date = new Date(); form.elements.period_month.value = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0'); }

function openPeriod(period) {
  const form = $('#period-form'); form.reset(); form.elements.id.value = period ? period.id : ''; setDefaultMonth(form);
  $('#period-dialog-title').textContent = period ? '移民枠を編集' : '移民フェーズを追加';
  if (period) {
    form.elements.period_month.value = period.period_month;
    form.elements.special_quota.value = period.special_quota;
    form.elements.normal_quota.value = period.normal_quota;
    form.elements.notes.value = period.notes || '';
  }
  updateInvitationTotal(form);
  $('#period-dialog').showModal();
}

function updateInvitationTotal(form) {
  form.elements.total_quota.value = Number(form.elements.special_quota.value || 0) + Number(form.elements.normal_quota.value || 0);
}

function openCandidate(candidate) {
  const form = $('#candidate-form'); form.reset(); form.elements.id.value = candidate ? candidate.id : ''; form.elements.period_id.value = state.activePeriod;
  $('#candidate-dialog-title').textContent = candidate ? '候補者を編集' : '候補者を登録';
  const boxSelect = form.elements.box_id; boxSelect.replaceChildren();
  const empty = document.createElement('option'); empty.value = ''; empty.textContent = '未割当'; boxSelect.append(empty);
  state.boxes.filter(function (box) { return Number(box.active) === 1 || (candidate && String(box.id) === String(candidate.box_id)); }).forEach(function (box) {
    const option = document.createElement('option'); option.value = box.id; option.textContent = box.name + (box.alliance_tag ? ' (' + box.alliance_tag + ')' : ''); boxSelect.append(option);
  });
  if (candidate) {
    form.elements.period_id.value = candidate.period_id; form.elements.game_name.value = candidate.game_name;
    form.elements.source_server.value = candidate.source_server || ''; form.elements.power.value = candidate.power || '';
    form.elements.invite_type.value = candidate.invite_type; form.elements.slot_count.value = candidate.slot_count;
    form.elements.status.value = candidate.status; form.elements.box_id.value = candidate.box_id || '';
    form.elements.slot_consumed.checked = Number(candidate.slot_consumed) === 1; form.elements.notes.value = candidate.notes || '';
  }
  $('#candidate-dialog').showModal();
}

$('#add-period').addEventListener('click', function () { openPeriod(null); });
$$('[data-action="add-period"]').forEach(function (button) { button.addEventListener('click', function () { openPeriod(null); }); });
$('#add-candidate').addEventListener('click', function () { openCandidate(null); });
$('#period-select').addEventListener('change', function (event) { state.activePeriod = event.target.value; render(); });
$$('.tab').forEach(function (tab) { tab.addEventListener('click', function () { state.activeTab = tab.dataset.tab; renderTabs(); }); });
$$('[data-close]').forEach(function (button) { button.addEventListener('click', closeDialog); });

$('#period-form').addEventListener('submit', async function (event) {
  event.preventDefault(); const form = event.currentTarget; const data = readForm(form); const id = data.id; delete data.id;
  data.total_quota = Number(data.special_quota || 0) + Number(data.normal_quota || 0);
  try {
    const result = await api(id ? 'periods/' + id : 'periods', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(data) });
    form.closest('dialog').close(); await refresh(); if (result.id) state.activePeriod = String(result.id); render(); showNotice(id ? '移民枠を更新しました' : '移民フェーズを登録しました', true);
  } catch (error) { showNotice(error.message); }
});

['special_quota', 'normal_quota'].forEach(function (name) {
  $('#period-form').elements[name].addEventListener('input', function () { updateInvitationTotal($('#period-form')); });
});

$('#box-form').addEventListener('submit', async function (event) {
  event.preventDefault(); const form = event.currentTarget;
  try { await api('boxes', { method: 'POST', body: JSON.stringify(readForm(form)) }); form.closest('dialog').close(); form.reset(); await refresh(); showNotice('移民同盟（箱）を登録しました', true); }
  catch (error) { showNotice(error.message); }
});

$('#candidate-form').addEventListener('submit', async function (event) {
  event.preventDefault(); const form = event.currentTarget; const data = readForm(form);
  data.slot_consumed = form.elements.slot_consumed.checked; data.period_id = form.elements.period_id.value; data.box_id = data.box_id || null;
  const id = data.id; delete data.id;
  try {
    await api(id ? 'candidates/' + id : 'candidates', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(data) });
    form.closest('dialog').close(); await refresh(); showNotice(id ? '候補者を更新しました' : '候補者を登録しました', true);
  } catch (error) { showNotice(error.message); }
});

refresh().catch(function (error) { showNotice(error.message + '。D1 bindingとCloudflare Accessの設定を確認してください'); });
