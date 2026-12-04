/**
 * 행사 참가신청 → 구글시트 자동 저장 + 관리자 행사 목록 동기화
 * 1) 새 구글시트 만들기 → 확장 프로그램 > Apps Script
 * 2) 이 코드 전체를 붙여넣고, 아래 ADMIN_KEY를 본인만 아는 값으로 바꾼 뒤 저장
 * 3) 함수 목록에서 setup 을 한 번 실행 (권한 승인: 시트·드라이브·메일)
 * 4) 배포 > 새 배포 > 유형: 웹 앱 / 실행: 나 / 액세스 권한: 모든 사용자 → 배포
 *    (코드를 고친 뒤에는: 배포 > 배포 관리 > 연필 > 버전 '새 버전' > 배포 — 주소가 그대로 유지됩니다)
 * 5) 웹 앱 URL(https://script.google.com/macros/s/.../exec)을 관리자 화면 '구글시트 연동 주소'에 붙여넣기
 * 6) 관리자 화면 왼쪽 '관리자 키'에 ADMIN_KEY 값을 한 번 입력 → 어느 PC에서든 같은 행사 목록
 */
const ADMIN_KEY = '여기에_관리자키';
const EVT = '행사목록';
const FOLDER = '행사 첨부파일';
const TZ = 'Asia/Seoul';
const BASE = ['신청일시', '신청번호', '상태', '성명', '소속', '이메일', '휴대전화'];
const TAIL = ['개인정보 동의', '안내메일', '확인서', '메모'];
const PUB = ['id', 'kind', 't', 'st', 'o', 'd', 'd2', 's', 'en', 'in', 'mode', 'pl', 'qa', 'dl', 'cap', 'closed', 'nt', 'intro',
  'prog', 'sch', 'doc', 'f', 'cq', 'pv', 'mc', 'n', 'c', 'm', 'color', 'cert', 'cself', 'hrs', 'og', 'ctitle', 'cstyle', 'cmsg', 'cdate', 'co', 'univ'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.test) return out_({ ok: true, test: true, sheet: SpreadsheetApp.getActive().getName(), keyOk: keyOk_(d.key) });
    if (d.action === 'ev_get') return out_(evGet_(d.id));
    if (d.action === 'apply') return out_(apply_(d));
    if (d.action === 'lookup') return out_(lookup_(d));
    if (d.action === 'cancel') return out_(cancel_(d));
    if (d.action === 'cert_get') return out_(certGet_(d));
    return out_(admin_(d));
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  const id = e && e.parameter && e.parameter.id;
  if (!id) return out_({ ok: true, msg: '행사 참가신청 스크립트가 동작 중입니다' });
  return out_(evGet_(id));
}

/* ---------- 신청자용 ---------- */
function evGet_(id) {
  const ev = load_(id);
  if (!ev) return { ok: false, error: 'notfound' };
  const pub = {};
  PUB.forEach(k => { if (ev[k] !== undefined) pub[k] = ev[k]; });
  pub.count = active_(ev).length;
  return { ok: true, item: pub };
}

function apply_(d) {
  const ev = load_(d.id);
  if (!ev) return { ok: false, error: 'notfound' };
  if (ev.closed || (ev.dl && new Date() > parseLocal_(ev.dl))) return { ok: false, error: 'closed' };
  const v = d.v || {};
  const mail = String(v['이메일'] || '').trim().toLowerCase();
  if (!v['성명'] || !mail) return { ok: false, error: 'missing' };
  const sh = appSheet_(ev);
  const act = active_(ev);
  if (act.some(r => String(r['이메일']).toLowerCase() === mail)) return { ok: false, error: 'dup' };
  if (ev.cap && act.length >= Number(ev.cap)) return { ok: false, error: 'full' };
  const seq = rows_(ev).reduce((m, r) => Math.max(m, Number(r['신청번호']) || 0), 0) + 1;
  const no = String(seq).padStart(3, '0');
  const row = Object.assign({}, v, {
    '신청일시': Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'),
    '신청번호': no, '상태': '신청', '개인정보 동의': d.agree ? '동의' : '미동의'
  });
  const head = ensureHead_(sh, Object.keys(row));
  const r = sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, head.length).setNumberFormat('@').setValues([head.map(h => row[h] === undefined ? '' : String(row[h]))]);
  let mailed = false;
  if (ev.mc && MailApp.getRemainingDailyQuota() > 0) {
    try {
      MailApp.sendEmail({
        to: mail, name: ev.o || '행사 사무국', replyTo: ev.m || undefined,
        subject: '[' + ev.t + '] 참가신청이 접수되었습니다',
        body: fill_(ev.mt || DEF_MAIL, ev, row)
      });
      mailed = true;
    } catch (_) {}
  }
  return { ok: true, no: no, mailed: mailed };
}

const DEF_CERT = '{성명} 님, 안녕하세요.\n\n{행사명}에 참가해 주셔서 감사합니다.\n참가확인서를 첨부해 드립니다.\n\n감사합니다.';
const DEF_MAIL = '{성명} 님, 안녕하세요.\n\n{행사명} 참가신청이 접수되었습니다.\n\n· 신청번호: {신청번호}\n· 일시: {일시}\n· 장소: {장소}\n\n신청 확인과 취소는 신청 페이지의 \'신청 확인·취소\'에서 할 수 있습니다.\n감사합니다.';

function lookup_(d) {
  const ev = load_(d.id);
  if (!ev) return { ok: false, error: 'notfound' };
  const items = rows_(ev).filter(r => match_(r, d)).map(r => ({ no: r['신청번호'], at: r['신청일시'], st: r['상태'], name: r['성명'], org: r['소속'], h: r['인정시간'] || '' }));
  return { ok: true, items: items };
}

function cancel_(d) {
  const ev = load_(d.id);
  if (!ev) return { ok: false, error: 'notfound' };
  const sh = appSheet_(ev);
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const list = rows_(ev);
  const i = list.findIndex(r => String(r['신청번호']) === String(d.no) && match_(r, d));
  if (i < 0) return { ok: false, error: 'nomatch' };
  sh.getRange(i + 2, head.indexOf('상태') + 1).setValue('취소');
  return { ok: true };
}

function certGet_(d) {
  const ev = load_(d.id);
  if (!ev || !ev.cert || !ev.cself) return { ok: false, error: 'off' };
  const r = rows_(ev).find(x => String(x['신청번호']) === String(d.no) && match_(x, d));
  if (!r) return { ok: false, error: 'nomatch' };
  if (r['상태'] !== '참석') return { ok: false, error: 'notyet' };
  return { ok: true, p: info_(ev, r), seal: seal_(ev) };
}

// 참가확인서 PDF는 브라우저에서 그립니다. 여기서는 필요한 정보와 직인 이미지만 돌려줍니다.
function info_(ev, r) {
  const ds = days_(ev);
  let got = ds.filter(day => r[dayCol_(day)] === 'O');
  if (!got.length) got = ds;
  return { no: String(r['신청번호']), name: r['성명'] || '', org: r['소속'] || '', days: got };
}
function seal_(ev) {
  if (!ev.seal || !ev.seal.id) return '';
  try { const b = DriveApp.getFileById(ev.seal.id).getBlob(); return 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()); } catch (_) { return ''; }
}

/* ---------- 참가확인서 PDF ---------- */
// 신청자가 고른 참석 일정('모두 참석' / 'N일차 참석 · …')을 날짜로 바꿈
function applied_(r, days) {
  const t = String(r['참석 일정'] || '');
  if (!t || t.indexOf('모두') >= 0) return days;
  const m = t.match(/(\d+)일차/);
  return m && days[m[1] - 1] ? [days[m[1] - 1]] : days;
}
function days_(ev) {
  const out = [], p = String(ev.d || '').split('-').map(Number);
  if (p.length !== 3) return out;
  const a = new Date(p[0], p[1] - 1, p[2]);
  const q = String(ev.d2 || ev.d).split('-').map(Number), b = new Date(q[0], q[1] - 1, q[2]);
  for (let x = new Date(a); x <= b && out.length < 31; x.setDate(x.getDate() + 1))
    out.push(x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2));
  return out;
}
function dayCol_(day) { const p = day.split('-').map(Number); return p[1] + '/' + p[2] + ' 참석'; }
function match_(r, d) {
  const tel = String(r['휴대전화'] || '').replace(/\D/g, '');
  return String(r['이메일'] || '').toLowerCase() === String(d.mail || '').trim().toLowerCase() && tel.slice(-4) === String(d.tel4 || '');
}

/* ---------- 관리자 ---------- */
function keyOk_(k) { const K = String(ADMIN_KEY).trim(); return !!K && K !== '여기에_관리자키' && String(k || '').trim() === K; }

function admin_(d) {
  if (!keyOk_(d.key)) return { ok: false, error: 'key' };
  const sh = evt_();
  const ids = () => sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  if (d.action === 'ev_list') {
    const v = sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
    const items = [];
    v.forEach(r => { if (r[0]) { try { const t = JSON.parse(r[4]); t.count = active_(t).length; items.push(t); } catch (_) {} } });
    return { ok: true, items: items };
  }
  if (d.action === 'ev_save') {
    const t = d.item; delete t.count;
    const row = [t.id, new Date(), t.t || '', t.d || '', JSON.stringify(t)];
    const i = ids().indexOf(String(t.id));
    if (i >= 0) sh.getRange(i + 2, 1, 1, 5).setValues([row]); else sh.appendRow(row);
    appSheet_(t);
    return { ok: true, sheet: SpreadsheetApp.getActive().getUrl() };
  }
  if (d.action === 'ev_delete') {
    const i = ids().indexOf(String(d.id));
    if (i >= 0) sh.deleteRow(i + 2);
    return { ok: true };
  }
  if (d.action === 'file_up') {
    const blob = Utilities.newBlob(Utilities.base64Decode(d.b64), d.mime, d.name);
    const f = folder_().createFile(blob);
    try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (_) {}
    if (d.old) { try { DriveApp.getFileById(d.old).setTrashed(true); } catch (_) {} }
    return { ok: true, file: { id: f.getId(), name: d.name, mime: d.mime } };
  }
  if (d.action === 'apps') {
    const ev = load_(d.id);
    if (!ev) return { ok: false, error: 'notfound' };
    const s = appSheet_(ev);
    const v = s.getDataRange().getDisplayValues();
    return { ok: true, head: v[0], rows: v.slice(1) };
  }
  if (d.action === 'status') {
    const ev = load_(d.id);
    if (!ev) return { ok: false, error: 'notfound' };
    const s = appSheet_(ev);
    const c = ensureHead_(s, ['상태']).indexOf('상태') + 1;
    const nos = (d.nos || []).map(String);
    let n = 0;
    rows_(ev).forEach((r, i) => { if (nos.indexOf(String(r['신청번호'])) >= 0) { s.getRange(i + 2, c).setValue(d.st); n++; } });
    return { ok: true, n: n };
  }
  if (d.action === 'attend') {
    const ev = load_(d.id);
    if (!ev) return { ok: false, error: 'notfound' };
    const s = appSheet_(ev), days = days_(ev);
    const pick = d.day === 'all' || !d.day ? days : [d.day];
    const pickFor = r => d.day === 'applied' ? applied_(r, days) : pick;
    const head = ensureHead_(s, days.map(dayCol_).concat(['인정시간', '상태']));
    const c = h => head.indexOf(h) + 1;
    const nos = (d.nos || []).map(String);
    let n = 0;
    rows_(ev).forEach((r, i) => {
      if (nos.indexOf(String(r['신청번호'])) < 0 || r['상태'] === '취소') return;
      const row = i + 2;
      pickFor(r).forEach(day => s.getRange(row, c(dayCol_(day))).setValue(d.on === false ? '' : 'O'));
      const now = s.getRange(row, 1, 1, head.length).getDisplayValues()[0];
      const got = days.filter(day => now[c(dayCol_(day)) - 1] === 'O');
      const hrs = got.reduce((a, day) => a + Number((ev.hrs || {})[day] || 0), 0);
      s.getRange(row, c('인정시간')).setValue(got.length && hrs ? hrs : '');
      s.getRange(row, c('상태')).setValue(got.length ? '참석' : '신청');
      n++;
    });
    return { ok: true, n: n };
  }
  if (d.action === 'del') {
    const ev = load_(d.id);
    if (!ev) return { ok: false, error: 'notfound' };
    const s = appSheet_(ev), nos = (d.nos || []).map(String), list = rows_(ev);
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) if (nos.indexOf(String(list[i]['신청번호'])) >= 0) { s.deleteRow(i + 2); n++; }
    return { ok: true, n: n };
  }
  if (d.action === 'seal_get') return { ok: true, seal: seal_(load_(d.id) || { seal: d.seal }) };
  if (d.action === 'cert_rows') {
    const ev = load_(d.id);
    if (!ev) return { ok: false, error: 'notfound' };
    const nos = d.nos && d.nos.length ? d.nos.map(String) : null;
    const list = rows_(ev).filter(r => r['상태'] === '참석' && r['이메일'] && (nos ? nos.indexOf(String(r['신청번호'])) >= 0 : !r['확인서']));
    return { ok: true, rows: list.slice(0, 30).map(r => info_(ev, r)), left: Math.max(0, list.length - 30), seal: seal_(ev), quota: MailApp.getRemainingDailyQuota() };
  }
  if (d.action === 'cert_mail') {
    const ev = load_(d.id);
    if (!ev) return { ok: false, error: 'notfound' };
    const s = appSheet_(ev);
    const col = ensureHead_(s, ['확인서']).indexOf('확인서') + 1;
    const i = rows_(ev).findIndex(x => String(x['신청번호']) === String(d.no));
    if (i < 0) return { ok: false, error: 'nomatch' };
    const r = rows_(ev)[i];
    if (MailApp.getRemainingDailyQuota() <= 0) return { ok: false, error: 'quota' };
    MailApp.sendEmail({ to: r['이메일'], name: ev.o || '행사 사무국', replyTo: ev.m || undefined,
      subject: fill_(d.subj || '[{행사명}] 참가확인서', ev, r), body: fill_(d.body || DEF_CERT, ev, r),
      attachments: [Utilities.newBlob(Utilities.base64Decode(d.b64), 'application/pdf', d.name || '참가확인서.pdf')] });
    s.getRange(i + 2, col).setValue(Utilities.formatDate(new Date(), TZ, 'MM-dd HH:mm'));
    return { ok: true, quota: MailApp.getRemainingDailyQuota() };
  }
  if (d.action === 'mail2') {
    const ev = load_(d.id);
    if (!ev) return { ok: false, error: 'notfound' };
    const imgs = {};
    (d.images || []).forEach((m, i) => { imgs['img' + i] = Utilities.newBlob(Utilities.base64Decode(m.b64), m.mime || 'image/jpeg', m.name || ('img' + i)); });
    const att = d.pdf ? [Utilities.newBlob(Utilities.base64Decode(d.pdf.b64), 'application/pdf', d.pdf.name || '확인서.pdf')] : [];
    const send = (to, r) => MailApp.sendEmail({ to: to, name: ev.o || '행사 사무국', replyTo: ev.m || undefined,
      subject: fill_(d.subj, ev, r), htmlBody: fillH_(d.html, ev, r), body: fill_(d.text || '', ev, r), inlineImages: imgs, attachments: att });
    if (d.test) { send(d.test, { '성명': '홍길동', '소속': '예시전문대학교', '직위': '교수', '신청번호': '000' }); return { ok: true, test: true, quota: MailApp.getRemainingDailyQuota() }; }
    const s = appSheet_(ev), colName = d.mark === 'cert' ? '확인서' : '안내메일';
    const col = ensureHead_(s, [colName]).indexOf(colName) + 1;
    const nos = (d.nos || []).map(String);
    let sent = 0, skipped = 0, left = 0;
    rows_(ev).forEach((r, i) => {
      if (nos.indexOf(String(r['신청번호'])) < 0) return;
      if (r['상태'] === '취소' || !r['이메일'] || (d.mark === 'cert' && r['상태'] !== '참석')) { skipped++; return; }
      if (MailApp.getRemainingDailyQuota() <= 0) { left++; return; }
      send(r['이메일'], r);
      s.getRange(i + 2, col).setValue(Utilities.formatDate(new Date(), TZ, 'MM-dd HH:mm'));
      sent++;
    });
    return { ok: true, sent: sent, skipped: skipped, left: left, quota: MailApp.getRemainingDailyQuota() };
  }
  if (d.action === 'mail') {
    const ev = load_(d.id);
    if (!ev) return { ok: false, error: 'notfound' };
    const s = appSheet_(ev);
    const head = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0];
    const col = head.indexOf('안내메일') + 1;
    const list = rows_(ev);
    let sent = 0, left = 0, quota = MailApp.getRemainingDailyQuota();
    const max = Math.min(Number(d.max) || 90, 90);
    list.forEach((r, i) => {
      if (r['상태'] === '취소' || !r['이메일']) return;
      if (d.nos && d.nos.length) { if (d.nos.map(String).indexOf(String(r['신청번호'])) < 0) return; }
      else if (d.only === 'unsent' && r['안내메일']) return;
      if (sent >= max || quota <= 0) { left++; return; }
      MailApp.sendEmail({ to: r['이메일'], name: ev.o || '행사 사무국', replyTo: ev.m || undefined,
        subject: fill_(d.subj, ev, r), body: fill_(d.body, ev, r) });
      s.getRange(i + 2, col).setValue(Utilities.formatDate(new Date(), TZ, 'MM-dd HH:mm'));
      sent++; quota--;
    });
    return { ok: true, sent: sent, left: left, quota: quota };
  }
  return { ok: false, error: 'action' };
}

/* ---------- 공통 ---------- */
function load_(id) {
  const sh = SpreadsheetApp.getActive().getSheetByName(EVT);
  if (!sh || sh.getLastRow() < 2) return null;
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().find(r => String(r[0]) === String(id));
  return v ? JSON.parse(v[4]) : null;
}

function rows_(ev) {
  const sh = appSheet_(ev);
  if (sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getDisplayValues();
  return v.slice(1).map(r => { const o = {}; v[0].forEach((h, i) => o[h] = r[i]); return o; });
}
function active_(ev) { return rows_(ev).filter(r => r['상태'] !== '취소'); }

function appSheet_(ev) {
  const ss = SpreadsheetApp.getActive();
  const name = ('신청_' + ev.id).slice(0, 90);
  let sh = ss.getSheetByName(name);
  if (sh) return sh;
  sh = ss.insertSheet(name);
  const head = BASE.concat(TAIL);
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#1f4e43').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.getRange(2, 3, 999, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['신청', '참석', '불참', '취소'], true).build());
  // 상태를 '참석'으로 바꾼 사람만 참가확인서를 받을 수 있습니다
  return sh;
}

function ensureHead_(sh, keys) {
  let head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const add = keys.filter(k => head.indexOf(k) < 0);
  if (add.length) {
    sh.getRange(1, head.length + 1, 1, add.length).setValues([add]).setFontWeight('bold').setBackground('#1f4e43').setFontColor('#ffffff');
    head = head.concat(add);
  }
  return head;
}

function map_(ev, r) {
  return { '성명': r['성명'] || '', '이름': r['성명'] || '', '소속': r['소속'] || '', '대학명': r['소속'] || '', '직위': r['직위'] || '', '직책': r['직위'] || '',
    '신청번호': r['신청번호'] || '', '행사명': ev.t, '일시': when_(ev), '장소': place_(ev), '담당자': ev.n || '', '연락처': ev.c || '' };
}
function fill_(tpl, ev, r) {
  const map = map_(ev, r);
  return String(tpl || '').replace(/\{([^}]+)\}/g, (m, k) => map[k] !== undefined ? map[k] : m);
}
function fillH_(tpl, ev, r) {
  const map = map_(ev, r), e = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return String(tpl || '').replace(/\{([^}<>]+)\}/g, (m, k) => map[k] !== undefined ? e(map[k]) : m);
}
function when_(ev) {
  if (!ev.d) return '';
  const W = '일월화수목금토', p = ev.d.split('-').map(Number), dt = new Date(p[0], p[1] - 1, p[2]);
  let t = p[0] + '. ' + p[1] + '. ' + p[2] + '.(' + W[dt.getDay()] + ')' + (ev.s ? ' ' + ev.s : '');
  if (ev.d2 && ev.d2 !== ev.d) {
    const q = ev.d2.split('-').map(Number), d2 = new Date(q[0], q[1] - 1, q[2]);
    return t + ' ~ ' + (q[0] !== p[0] ? q[0] + '. ' : '') + q[1] + '. ' + q[2] + '.(' + W[d2.getDay()] + ')' + (ev.en ? ' ' + ev.en : '');
  }
  return t + (ev.en ? '–' + ev.en : '');
}
function place_(ev) { return ({ online: '온라인', offline: '', hybrid: '온·오프라인 병행 · ' }[ev.mode] || '') + (ev.pl || ''); }
function parseLocal_(s) { const m = String(s).match(/(\d+)-(\d+)-(\d+)T?(\d+)?:?(\d+)?/); return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 23), +(m[5] || 59)) : new Date(s); }

function evt_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(EVT);
  if (sh) return sh;
  sh = ss.insertSheet(EVT, 0);
  sh.getRange(1, 1, 1, 5).setValues([['ID', '수정일시', '행사명', '행사일', '행사 데이터 (직접 수정하지 마세요)']])
    .setFontWeight('bold').setBackground('#1f4e43').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.getRange('A:A').setNumberFormat('@'); sh.getRange('D:E').setNumberFormat('@');
  sh.getRange('B:B').setNumberFormat('yyyy-mm-dd hh:mm');
  return sh;
}

function folder_() {
  const root = DriveApp.getFileById(SpreadsheetApp.getActive().getId()).getParents().next();
  const it = root.getFoldersByName(FOLDER);
  return it.hasNext() ? it.next() : root.createFolder(FOLDER);
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** 처음 한 번 실행: 시트·폴더 준비와 권한 승인(메일 포함) */
function setup() { evt_(); folder_(); MailApp.getRemainingDailyQuota(); }
