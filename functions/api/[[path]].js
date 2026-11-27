const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const statuses = new Set(['inquiry', 'reviewing', 'approved', 'invited', 'migrated', 'declined', 'cancelled']);
const inviteTypes = new Set(['special', 'normal']);

function reply(data, status) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: jsonHeaders });
}

function asText(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max || 500);
}

function asInt(value, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) return null;
  return number;
}

async function bootstrap(db) {
  const periods = await db.prepare([
    "SELECT p.*,",
    "COALESCE((SELECT SUM(c.slot_count) FROM migration_candidates c WHERE c.period_id=p.id AND c.invite_type='special' AND c.slot_consumed=1),0) AS used_special,",
    "COALESCE((SELECT SUM(c.slot_count) FROM migration_candidates c WHERE c.period_id=p.id AND c.invite_type='normal' AND c.slot_consumed=1),0) AS used_normal",
    "FROM migration_periods p ORDER BY p.period_month DESC"
  ].join(' ')).all();
  const boxes = await db.prepare([
    "SELECT b.*, COALESCE((SELECT COUNT(*) FROM migration_candidates c WHERE c.box_id=b.id AND c.status NOT IN ('declined','cancelled')),0) AS assigned_count",
    "FROM migration_boxes b ORDER BY b.active DESC, b.name COLLATE NOCASE"
  ].join(' ')).all();
  const candidates = await db.prepare([
    "SELECT c.*, p.period_month, b.name AS box_name, b.alliance_tag AS box_tag",
    "FROM migration_candidates c JOIN migration_periods p ON p.id=c.period_id",
    "LEFT JOIN migration_boxes b ON b.id=c.box_id",
    "ORDER BY p.period_month DESC, c.updated_at DESC, c.id DESC"
  ].join(' ')).all();
  return { periods: periods.results || [], boxes: boxes.results || [], candidates: candidates.results || [] };
}

async function getUsed(db, periodId, inviteType, excludeId) {
  const result = await db.prepare(
    "SELECT COALESCE(SUM(slot_count),0) AS used FROM migration_candidates WHERE period_id=? AND invite_type=? AND slot_consumed=1 AND id != ?"
  ).bind(periodId, inviteType, excludeId || 0).first();
  return Number(result && result.used || 0);
}

async function getUsedTotal(db, periodId, excludeId) {
  const result = await db.prepare(
    "SELECT COALESCE(SUM(slot_count),0) AS used FROM migration_candidates WHERE period_id=? AND slot_consumed=1 AND id != ?"
  ).bind(periodId, excludeId || 0).first();
  return Number(result && result.used || 0);
}

async function createPeriod(db, body) {
  const month = asText(body.period_month, 7);
  const special = asInt(body.special_quota, 0, 100000);
  const normal = asInt(body.normal_quota, 0, 100000);
  const total = special !== null && normal !== null ? special + normal : null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || total === null || special === null || normal === null) return reply({ error: '月または枠数を確認してください' }, 400);
  const result = await db.prepare('INSERT INTO migration_periods (period_month,total_quota,special_quota,normal_quota,notes) VALUES (?,?,?,?,?)')
    .bind(month, total, special, normal, asText(body.notes, 2000)).run();
  if (!result.success) return reply({ error: '移民フェーズを登録できませんでした' }, 400);
  return reply({ ok: true, id: result.meta.last_row_id }, 201);
}

async function updatePeriod(db, id, body) {
  const periodId = asInt(id, 1, 2147483647);
  const month = asText(body.period_month, 7);
  const special = asInt(body.special_quota, 0, 100000);
  const normal = asInt(body.normal_quota, 0, 100000);
  const total = special !== null && normal !== null ? special + normal : null;
  if (periodId === null || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || total === null || special === null || normal === null) return reply({ error: '月または枠数を確認してください' }, 400);
  const usedSpecial = await getUsed(db, periodId, 'special', 0);
  const usedNormal = await getUsed(db, periodId, 'normal', 0);
  if (usedSpecial > special || usedNormal > normal || usedSpecial + usedNormal > total) return reply({ error: '消費済みの枠を下回る数には変更できません' }, 409);
  const result = await db.prepare(
    "UPDATE migration_periods SET period_month=?,total_quota=?,special_quota=?,normal_quota=?,notes=?,updated_at=datetime('now') WHERE id=?"
  ).bind(month, total, special, normal, asText(body.notes, 2000), periodId).run();
  if (!result.meta.changes) return reply({ error: '移民フェーズが見つかりません' }, 404);
  return reply({ ok: true });
}

async function createBox(db, body) {
  const name = asText(body.name, 100);
  const capacity = asInt(body.capacity || 0, 0, 100000);
  if (!name || capacity === null) return reply({ error: '同盟名または受入上限を確認してください' }, 400);
  const result = await db.prepare('INSERT INTO migration_boxes (name,alliance_tag,capacity,notes) VALUES (?,?,?,?)')
    .bind(name, asText(body.alliance_tag, 50), capacity, asText(body.notes, 2000)).run();
  return reply({ ok: true, id: result.meta.last_row_id }, 201);
}

async function checkBoxCapacity(db, boxId, excludeId, candidateStatus) {
  if (!boxId || candidateStatus === 'declined' || candidateStatus === 'cancelled') return null;
  const box = await db.prepare(
    "SELECT b.id,b.capacity,b.active,COALESCE((SELECT COUNT(*) FROM migration_candidates c WHERE c.box_id=b.id AND c.status NOT IN ('declined','cancelled') AND c.id != ?),0) AS assigned_count FROM migration_boxes b WHERE b.id=?"
  ).bind(excludeId || 0, boxId).first();
  if (!box) return { status: 404, message: '選択した移民同盟（箱）が見つかりません' };
  if (!Number(box.active) && !excludeId) return { status: 409, message: '停止中の箱には新しい候補者を割り当てられません' };
  if (Number(box.capacity) > 0 && Number(box.assigned_count) >= Number(box.capacity)) return { status: 409, message: '箱の受入上限に達しています' };
  return null;
}

async function createCandidate(db, body) {
  const periodId = asInt(body.period_id, 1, 2147483647);
  const name = asText(body.game_name, 100);
  const inviteType = asText(body.invite_type, 10);
  const slotCount = asInt(body.slot_count || 1, 1, 1000);
  const boxId = body.box_id ? asInt(body.box_id, 1, 2147483647) : null;
  const consumed = body.slot_consumed ? 1 : 0;
  const status = asText(body.status || 'inquiry', 20);
  if (periodId === null || !name || !inviteTypes.has(inviteType) || slotCount === null || (body.box_id && boxId === null) || !statuses.has(status)) return reply({ error: '候補者の入力内容を確認してください' }, 400);
  const period = await db.prepare('SELECT id,special_quota,normal_quota,special_quota+normal_quota AS total_quota FROM migration_periods WHERE id=?').bind(periodId).first();
  if (!period) return reply({ error: '選択した移民フェーズが見つかりません' }, 404);
  const boxError = await checkBoxCapacity(db, boxId, 0, status);
  if (boxError) return reply({ error: boxError.message }, boxError.status);
  if (consumed) {
    const usedType = await getUsed(db, periodId, inviteType, 0);
    const usedTotal = await getUsedTotal(db, periodId, 0);
    const typeQuota = inviteType === 'special' ? period.special_quota : period.normal_quota;
    if (usedType + slotCount > typeQuota || usedTotal + slotCount > period.total_quota) return reply({ error: '枠が不足しています。枠数または消費済みの候補者を確認してください' }, 409);
  }
  const result = await db.prepare(
    'INSERT INTO migration_candidates (period_id,game_name,source_server,power,invite_type,slot_count,slot_consumed,box_id,status,notes) VALUES (?,?,?,?,?,?,?,?,?,?)'
  ).bind(periodId, name, asText(body.source_server, 30), asText(body.power, 50), inviteType, slotCount, consumed, boxId, status, asText(body.notes, 2000)).run();
  return reply({ ok: true, id: result.meta.last_row_id }, 201);
}

async function updateCandidate(db, id, body) {
  const candidateId = asInt(id, 1, 2147483647);
  const periodId = asInt(body.period_id, 1, 2147483647);
  const name = asText(body.game_name, 100);
  const inviteType = asText(body.invite_type, 10);
  const slotCount = asInt(body.slot_count || 1, 1, 1000);
  const boxId = body.box_id ? asInt(body.box_id, 1, 2147483647) : null;
  const consumed = body.slot_consumed ? 1 : 0;
  const status = asText(body.status, 20);
  if (candidateId === null || periodId === null || !name || !inviteTypes.has(inviteType) || slotCount === null || (body.box_id && boxId === null) || !statuses.has(status)) return reply({ error: '候補者の入力内容を確認してください' }, 400);
  const existing = await db.prepare('SELECT id FROM migration_candidates WHERE id=?').bind(candidateId).first();
  if (!existing) return reply({ error: '候補者が見つかりません' }, 404);
  const period = await db.prepare('SELECT id,special_quota,normal_quota,special_quota+normal_quota AS total_quota FROM migration_periods WHERE id=?').bind(periodId).first();
  if (!period) return reply({ error: '選択した移民フェーズが見つかりません' }, 404);
  const boxError = await checkBoxCapacity(db, boxId, candidateId, status);
  if (boxError) return reply({ error: boxError.message }, boxError.status);
  if (consumed) {
    const usedType = await getUsed(db, periodId, inviteType, candidateId);
    const usedTotal = await getUsedTotal(db, periodId, candidateId);
    const typeQuota = inviteType === 'special' ? period.special_quota : period.normal_quota;
    if (usedType + slotCount > typeQuota || usedTotal + slotCount > period.total_quota) return reply({ error: '枠が不足しています。枠数または消費済みの候補者を確認してください' }, 409);
  }
  await db.prepare(
    "UPDATE migration_candidates SET period_id=?,game_name=?,source_server=?,power=?,invite_type=?,slot_count=?,slot_consumed=?,box_id=?,status=?,notes=?,updated_at=datetime('now') WHERE id=?"
  ).bind(periodId, name, asText(body.source_server, 30), asText(body.power, 50), inviteType, slotCount, consumed, boxId, status, asText(body.notes, 2000), candidateId).run();
  return reply({ ok: true });
}

export async function onRequest(context) {
  const db = context.env.DB;
  if (!db) return reply({ error: 'D1データベース binding DB が設定されていません' }, 503);
  const url = new URL(context.request.url);
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const method = context.request.method.toUpperCase();
  try {
    if (method === 'GET' && parts.length === 1 && parts[0] === 'bootstrap') return reply(await bootstrap(db));
    if (method !== 'POST' && method !== 'PATCH') return reply({ error: '対応していない操作です' }, 405);
    const body = await context.request.json();
    if (method === 'POST' && parts[0] === 'periods') return await createPeriod(db, body);
    if (method === 'PATCH' && parts[0] === 'periods' && parts[1]) return await updatePeriod(db, parts[1], body);
    if (method === 'POST' && parts[0] === 'boxes') return await createBox(db, body);
    if (method === 'POST' && parts[0] === 'candidates') return await createCandidate(db, body);
    if (method === 'PATCH' && parts[0] === 'candidates' && parts[1]) return await updateCandidate(db, parts[1], body);
    return reply({ error: 'APIが見つかりません' }, 404);
  } catch (error) {
    if (String(error && error.message || '').includes('UNIQUE constraint failed: migration_periods.period_month')) return reply({ error: 'その月の移民フェーズは登録済みです' }, 409);
    return reply({ error: '処理に失敗しました。D1の初期SQLとDB bindingを確認してください' }, 500);
  }
}
