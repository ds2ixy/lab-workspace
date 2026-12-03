/**
 * 공유학점 LMS 아이디·비밀번호 확인 → 구글시트 보관
 * 1) 새 구글시트 만들기 → 확장 프로그램 > Apps Script
 * 2) 이 코드 전체를 붙여넣고, 아래 ADMIN_KEY를 본인만 아는 값으로 바꾼 뒤 저장
 * 3) 배포 > 새 배포 > 유형: 웹 앱 / 실행: 나 / 액세스 권한: 모든 사용자 → 배포 (권한 승인)
 *    (코드를 고친 뒤에는: 배포 > 배포 관리 > 연필 > 버전 '새 버전' > 배포 — URL이 그대로 유지됩니다)
 * 4) 웹 앱 URL(https://script.google.com/macros/s/.../exec)을 관리자 화면 '연결 설정'에 붙여넣기
 *
 * 시트 구성
 *  - 강사명단 : 이름 · 휴대폰 · 아이디 · 비밀번호 · 교과목1~5 · 메모 · 수정일시  (시트에서 직접 고쳐도 됩니다)
 *  - 조회기록 : 강사가 조회한 시각과 결과 (비밀번호는 기록하지 않음)
 */
const ADMIN_KEY = '여기에_관리자키';
const LIST = '강사명단';
const LOG = '조회기록';
const HEAD = ['이름', '휴대폰', '아이디', '비밀번호', '교과목1', '교과목2', '교과목3', '교과목4', '교과목5', '메모', '수정일시'];
const NS = 5;   // 교과목 칸 수
const MAX_FAIL = 5;          // 같은 이름으로 10분 안에 5번 틀리면 잠시 잠금
const LOCK_SEC = 600;

function doGet() { return out_({ ok: true, msg: 'LMS 계정 확인 스크립트가 동작 중입니다' }); }

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.action === 'lookup') return out_(lookup_(d));
    if (d.action === 'info') return out_({ ok: true, info: info_() });
    if (!ADMIN_KEY || ADMIN_KEY === '여기에_관리자키' || d.key !== ADMIN_KEY) return out_({ ok: false, error: 'key' });
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return out_(admin_(d)); } finally { lock.releaseLock(); }
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

/* ---------- 강사 조회 ---------- */
function lookup_(d) {
  const name = normName_(d.name), tail = String(d.tail || '').replace(/\D/g, '');
  if (!name || tail.length < 7 || tail.length > 8) return { ok: false, error: 'input' };
  const cache = CacheService.getScriptCache();
  const ck = 'f:' + Utilities.base64EncodeWebSafe(name);
  const fails = Number(cache.get(ck) || 0);
  if (fails >= MAX_FAIL) { log_(name, '잠금'); return { ok: false, error: 'locked', wait: Math.ceil(LOCK_SEC / 60) }; }
  const phone = '010' + tail;
  const hits = rows_().filter(r => normName_(r.name) === name && r.phone === phone);
  if (!hits.length) {
    cache.put(ck, String(fails + 1), LOCK_SEC);
    log_(name, '불일치');
    return { ok: false, error: 'nomatch', left: Math.max(0, MAX_FAIL - fails - 1) };
  }
  cache.remove(ck);
  log_(name, '확인');
  return { ok: true, items: hits.map(r => ({ id: r.id, pw: r.pw, subj: r.subj, memo: r.memo })), info: info_() };
}

/* ---------- 관리자 ---------- */
function admin_(d) {
  const sh = list_();
  if (d.action === 'test') return { ok: true, sheet: SpreadsheetApp.getActive().getName(), count: rows_().length };
  if (d.action === 'list') return { ok: true, items: rows_(), info: info_() };
  if (d.action === 'replace') {               // 전체 교체
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, HEAD.length).clearContent();
    write_(sh, clean_(d.items));
    return { ok: true, count: rows_().length };
  }
  if (d.action === 'merge') {                 // 이름+휴대폰이 같으면 갱신, 없으면 추가
    const cur = rows_(), now = new Date();
    const keyOf = r => normName_(r.name) + '|' + r.phone;
    const idx = {}; cur.forEach((r, i) => idx[keyOf(r)] = i);
    let add = 0, upd = 0;
    clean_(d.items).forEach(r => {
      const k = keyOf(r);
      if (k in idx) { const o = cur[idx[k]]; cur[idx[k]] = Object.assign(o, r, { memo: r.memo || o.memo, subj: r.subj.length ? r.subj : o.subj }); upd++; }
      else { idx[k] = cur.length; cur.push(r); add++; }
    });
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, HEAD.length).clearContent();
    write_(sh, cur);
    return { ok: true, add, upd, count: cur.length };
  }
  if (d.action === 'save') {                  // 관리자 화면 표 전체 저장
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, HEAD.length).clearContent();
    write_(sh, clean_(d.items));
    return { ok: true, count: rows_().length };
  }
  if (d.action === 'setinfo') {
    PropertiesService.getScriptProperties().setProperties({ lms: String(d.info.lms || ''), contact: String(d.info.contact || '') });
    return { ok: true, info: info_() };
  }
  if (d.action === 'log') {
    const lg = SpreadsheetApp.getActive().getSheetByName(LOG);
    if (!lg || lg.getLastRow() < 2) return { ok: true, items: [] };
    const n = Math.min(100, lg.getLastRow() - 1);
    const v = lg.getRange(lg.getLastRow() - n + 1, 1, n, 3).getValues().reverse();
    return { ok: true, items: v.map(r => ({ t: Utilities.formatDate(new Date(r[0]), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'), name: r[1], res: r[2] })) };
  }
  return { ok: false, error: 'action' };
}

/* ---------- 시트 ---------- */
function list_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(LIST);
  if (sh) { migrate_(sh); return sh; }
  sh = ss.insertSheet(LIST, 0);
  sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold').setBackground('#17324d').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.getRange('A:J').setNumberFormat('@');   // 휴대폰 앞자리 0, 비밀번호 숫자 보존
  sh.getRange('K:K').setNumberFormat('yyyy-mm-dd hh:mm');
  return sh;
}

function rows_() {
  const sh = list_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, HEAD.length).getValues()
    .filter(r => String(r[0]).trim())
    .map(r => ({ name: String(r[0]).trim(), phone: normPhone_(r[1]), id: String(r[2]).trim(), pw: String(r[3]),
      subj: r.slice(4, 4 + NS).map(x => String(x).trim()).filter(String), memo: String(r[4 + NS] || '') }));
}

/** 예전 6칸 시트(이름·휴대폰·아이디·비밀번호·메모·수정일시)를 교과목 칸이 있는 형식으로 바꿈 */
function migrate_(sh) {
  if (String(sh.getRange(1, 5).getValue()) !== '메모') return;
  const n = sh.getLastRow() - 1;
  const old = n > 0 ? sh.getRange(2, 1, n, 6).getValues() : [];
  sh.getRange(1, 1, Math.max(1, n + 1), HEAD.length).clearContent();
  sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold').setBackground('#17324d').setFontColor('#ffffff');
  sh.getRange('A:J').setNumberFormat('@'); sh.getRange('K:K').setNumberFormat('yyyy-mm-dd hh:mm');
  if (old.length) sh.getRange(2, 1, old.length, HEAD.length).setValues(old.map(r => [r[0], r[1], r[2], r[3], '', '', '', '', '', r[4], r[5]]));
}

function clean_(items) {
  return (items || []).map(r => ({ name: String(r.name || '').trim(), phone: normPhone_(r.phone), id: String(r.id || '').trim(), pw: String(r.pw == null ? '' : r.pw),
    subj: (r.subj || []).map(x => String(x || '').trim()).filter(String).slice(0, NS), memo: String(r.memo || '') }))
    .filter(r => r.name);
}

function write_(sh, rows) {
  if (!rows.length) return;
  const now = new Date();
  sh.getRange(2, 1, rows.length, HEAD.length).setValues(rows.map(r => [r.name, fmtPhone_(r.phone), r.id, r.pw].concat([0, 1, 2, 3, 4].map(i => (r.subj || [])[i] || ''), [r.memo || '', now])));
}

function log_(name, res) {
  const ss = SpreadsheetApp.getActive();
  let lg = ss.getSheetByName(LOG);
  if (!lg) {
    lg = ss.insertSheet(LOG);
    lg.getRange(1, 1, 1, 3).setValues([['조회일시', '입력한 이름', '결과']]).setFontWeight('bold').setBackground('#17324d').setFontColor('#ffffff');
    lg.setFrozenRows(1);
    lg.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
  }
  lg.appendRow([new Date(), name, res]);
}

function info_() {
  const p = PropertiesService.getScriptProperties();
  return { lms: p.getProperty('lms') || '', contact: p.getProperty('contact') || '' };
}

function normName_(s) { return String(s || '').replace(/\s+/g, ''); }
function normPhone_(v) {
  let s = String(v == null ? '' : v).replace(/\D/g, '');
  if (s.length === 10 && s.startsWith('10')) s = '0' + s;      // 엑셀에서 앞자리 0이 빠진 경우
  if (s.length === 8) s = '010' + s;                            // 010 없이 적은 경우
  return s;
}
function fmtPhone_(s) { return /^010\d{8}$/.test(s) ? s.slice(0, 3) + '-' + s.slice(3, 7) + '-' + s.slice(7) : s; }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** 처음 한 번 실행해 두면 시트 머리글과 권한 승인을 미리 끝낼 수 있습니다 */
function setup() { list_(); log_('(설치 확인)', '-'); }
