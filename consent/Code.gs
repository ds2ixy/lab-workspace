/**
 * [공용 중앙 서버] 수당 지급 동의서 — 고정 링크 하나로 여러 행사, 응답은 각 담당자의 구글 드라이브 폴더에 저장
 * 사용 페이지: https://lab-workspace-public.pages.dev/consent/
 *
 * ▶ 설치 (지니 계정에서 한 번만)
 * 1) 새 구글시트 만들기(이름 예: 동의서 중앙관리) → 확장 프로그램 > Apps Script
 * 2) 이 코드 전체를 붙여넣고 저장 → 위쪽 함수 목록에서 setup 선택 → 실행(권한 승인)
 * 3) 배포 > 새 배포 > 유형: 웹 앱 / 실행: 나 / 액세스 권한: 모든 사용자 → 배포
 * 4) 웹 앱 URL(…/exec)을 consent/config.js 의 CENTRAL_GAS 에 붙여넣고 사이트에 올리기
 *    (코드를 고친 뒤에는: 배포 > 배포 관리 > 연필 > 버전 '새 버전' > 배포 — URL 유지)
 *
 * ▶ 저장 위치 (모두 이 계정 드라이브)
 * - 이 시트의 '담당자목록' 탭: 담당자 등록 정보(비밀번호는 해시로만 저장)
 * - '동의서 중앙관리' 폴더(ROOT_FOLDER_ID) / '기관명_담당자 (ID)' 폴더 → 담당자 구글 이메일에 편집자로 자동 공유
 *   └ '동의서 응답' 시트(전체응답·행사목록 탭) + '동의서 PDF/행사명' 폴더
 */
const USERS = '담당자목록';
// 담당자 폴더가 만들어질 곳: ds2ixy 드라이브 '동의서 중앙관리' 폴더 (비우면 이 시트가 있는 폴더 / '동의서 담당자 폴더')
const ROOT_FOLDER_ID = '1brkK09fZUTPacGi_aqo2nk20CnERc22W';
const RESP = '전체응답', EVTS = '행사목록', BOOK = '동의서 응답', PDFDIR = '동의서 PDF', HOME = '동의서 담당자 폴더';
const HEAD = ['제출일시', '과제·행사명', '성명', '소속', '부서(학과)', '직명', '휴대전화', 'e-mail',
  '주민등록번호', '자택주소', '은행명', '계좌번호', '지급항목', '금액', '개인정보 동의', '고유식별정보 동의',
  '동의서 PDF', '처리상태', '관리자 메모', '행사ID'];
const UH = ['담당자ID', '등록일시', '기관명', '담당자', '이메일', '폴더ID', '응답시트ID', '비밀번호해시', '솔트', '설정(JSON)', '예전ID(링크 유지)'];

/* ---------------- 입구 ---------------- */
function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.u) {   // 응답자: ?u=담당자ID-번호 → 그 행사 하나 / ?u=담당자ID → 진행 중 목록 (공개 항목만)
      const parts = String(p.u).toLowerCase().split('-'), seq = parts[1] || '';
      const u = user_(parts[0]); if (!u) return out_({ ok: false, error: 'nouser' });
      const s = u.set, now = today_(), all = events_(u), org = { o: s.o, n: s.n, c: s.c, m: s.m, l: s.l || [] };
      const pub = v => ({ id: v.id, n: v.n, t: v.t, k: v.k, a: v.a, x: v.x, e: v.e, y: v.y, p: v.p, f: !!v.f });
      if (seq) {
        const ev = all.find(v => String(v.n) === seq);
        if (!ev || !ev.on || ev.e < now) return out_({ ok: true, org, events: [], closed: true, title: ev ? ev.t : '' });
        return out_({ ok: true, org, events: [pub(ev)] });
      }
      return out_({ ok: true, org, events: all.filter(v => v.on && v.e >= now).map(pub) });
    }
    return out_({ ok: true, email: Session.getEffectiveUser().getEmail() });   // 폴더 공유 안내용
  } catch (err) { return out_({ ok: false, error: String(err) }); }
}

const READ_ONLY = ['login', 'resp_list', 'resp_pdf'];   // 읽기만 하는 요청은 줄 세우지 않음(동의서 PDF 여러 개를 동시에 받기)
function doPost(e) {
  let d, lock = null;
  try {
    d = JSON.parse(e.postData.contents);
    if (READ_ONLY.indexOf(d.action) < 0) { lock = LockService.getScriptLock(); lock.waitLock(25000); }
    if (d.action === 'register') return out_(register_(d));
    if (d.action) return out_(admin_(d));
    return out_(submit_(d));
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally { if (lock) lock.releaseLock(); }
}

/* ---------------- 담당자 등록 ---------------- */
function register_(d) {
  if (!d.o || !d.n || String(d.pw || '').length < 6) return { ok: false, error: 'input' };
  const mail = String(d.g || '').trim().toLowerCase();   // 폴더 공유용 구글 이메일 (응답자에게는 안 보임)
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return { ok: false, error: 'mail' };
  let uid = String(d.id || '').trim().toLowerCase();
  if (uid) { if (!/^[a-z0-9]{4,12}$/.test(uid)) return { ok: false, error: 'idbad' }; if (idTaken_(uid)) return { ok: false, error: 'idtaken' }; }
  else do { uid = rand_(6); } while (idTaken_(uid));
  const sh = users_();
  if (sh.getLastRow() > 1 && sh.getRange(2, 5, sh.getLastRow() - 1, 1).getValues().some(r => String(r[0]).toLowerCase() === mail)) return { ok: false, error: 'exists' };
  // 이 계정 드라이브: 중앙관리 시트 폴더 / 동의서 담당자 폴더 / 기관명_담당자 (ID)
  const set = { o: String(d.o).slice(0, 60), n: String(d.n).slice(0, 30), c: String(d.c || '').slice(0, 20), m: String(d.m || '').trim().slice(0, 80), g: mail.slice(0, 80), l: Array.isArray(d.l) ? d.l.slice(0, 2) : [] };   // m: 문의 메일(응답자에게 보임)
  const folder = home_().createFolder(fname_(set, uid));
  const ss = SpreadsheetApp.create(BOOK);
  DriveApp.getFileById(ss.getId()).moveTo(folder);
  respSheet_(ss); evSheet_(ss); const first = ss.getSheetByName('시트1'); if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  let shared = true;
  try { folder.addEditor(mail); } catch (_) { shared = false; }   // 구글 계정이 아닌 메일이면 공유 실패(앱은 계속 사용 가능)
  const salt = rand_(16);
  sh.appendRow([uid, new Date(), set.o, set.n, mail, folder.getId(), ss.getId(), hash_(salt, d.pw), salt, JSON.stringify(set), '']);
  return { ok: true, uid, shared, sheet: ss.getUrl(), folder: folder.getUrl() };
}
function home_() {
  if (ROOT_FOLDER_ID) return DriveApp.getFolderById(ROOT_FOLDER_ID);
  return pick_(DriveApp.getFileById(SpreadsheetApp.getActive().getId()).getParents().next(), HOME);
}
function fname_(set, uid) { return (set.o + '_' + set.n + ' (' + uid + ')').replace(/[\\/:*?"<>|]/g, '_'); }
function idTaken_(id) {
  const sh = users_(), n = sh.getLastRow() - 1; if (n < 1) return false;
  return sh.getRange(2, 1, n, UH.length).getValues().some(r => String(r[0]) === id || String(r[10] || '').split(',').indexOf(id) >= 0);
}

/* ---------------- 담당자 기능 (ID + 비밀번호) ---------------- */
function admin_(d) {
  const u = user_(d.u); if (!u) return { ok: false, error: 'nouser' };
  const cache = CacheService.getScriptCache(), ck = 'fail_' + u.uid, fails = +(cache.get(ck) || 0);
  if (fails >= 8) return { ok: false, error: 'locked' };
  if (hash_(u.salt, d.pw) !== u.hash) { cache.put(ck, String(fails + 1), 600); return { ok: false, error: 'pw' }; }
  const ss = SpreadsheetApp.openById(u.sheetId);
  if (d.action === 'login') return { ok: true, uid: u.uid, set: u.set, events: withCnt_(events_(u), ss), sheet: ss.getUrl(), folder: 'https://drive.google.com/drive/folders/' + u.fid };
  if (d.action === 'set_save') {
    const s = d.set || {}; const set = { o: String(s.o || '').slice(0, 60), n: String(s.n || '').slice(0, 30), c: String(s.c || '').slice(0, 20), m: String(s.m || '').slice(0, 80), g: u.set.g || '', l: Array.isArray(s.l) ? s.l.slice(0, 2) : [] };
    users_().getRange(u.row, 3, 1, 2).setValues([[set.o, set.n]]);
    users_().getRange(u.row, 10).setValue(JSON.stringify(set));
    if (d.npw) { if (String(d.npw).length < 6) return { ok: false, error: 'input' }; const salt = rand_(16); users_().getRange(u.row, 8, 1, 2).setValues([[hash_(salt, d.npw), salt]]); }
    return { ok: true };
  }
  if (d.action === 'id_change') {   // 담당자 ID 바꾸기: 예전 ID는 별칭으로 남겨 이미 보낸 링크도 계속 열림
    const nid = String(d.nid || '').trim().toLowerCase();
    if (!/^[a-z0-9]{4,12}$/.test(nid)) return { ok: false, error: 'idbad' };
    if (nid === u.uid) return { ok: true, uid: nid };
    if (idTaken_(nid)) return { ok: false, error: 'idtaken' };
    const sh = users_(), olds = String(sh.getRange(u.row, 11).getValue() || '').split(',').filter(Boolean);
    olds.push(u.uid); sh.getRange(u.row, 1).setValue(nid); sh.getRange(u.row, 11).setValue(olds.join(','));
    try { const f = DriveApp.getFolderById(u.fid); if (f.getName().indexOf('(' + u.uid + ')') >= 0) f.setName(fname_(u.set, nid)); } catch (_) {}
    return { ok: true, uid: nid };
  }
  if (d.action === 'ev_save') {
    const v = d.item || {}; if (!v.t || !v.e) return { ok: false, error: 'input' };
    const item = { id: String(v.id || ('e' + Date.now())), t: String(v.t).slice(0, 80), k: String(v.k || '수당').slice(0, 20), a: v.a === '' || v.a == null ? '' : Math.max(0, Math.round(+v.a) || 0),
      x: v.x || '', e: String(v.e).slice(0, 10), y: +v.y || new Date().getFullYear(), p: String(v.p || '').slice(0, 200), f: !!v.f, on: v.on !== false,   // f: 교통비 안내 표시
      tg: Math.max(0, parseInt(v.tg, 10) || 0) || '' };   // tg: 대상 인원(다 모이면 메일 알림)
    const old = events_(u).find(x => x.id === item.id);
    item.n = old && old.n ? old.n : nextSeq_(ss);
    item.dn = old && old.dn && old.tg === item.tg ? old.dn : '';   // dn: 완료 알림 보낸 시각(대상 인원을 바꾸면 다시 알림)
    const cnt = (counts_(ss)[item.id] || 0); if (item.tg && cnt >= item.tg && !item.dn) item.dn = new Date().toISOString();   // 이미 다 모인 상태로 저장하면 메일 없이 완료 처리   // 링크 일련번호: 한 번 정하면 바뀌지 않고, 지운 번호도 다시 쓰지 않음
    const sh = evSheet_(ss), n = sh.getLastRow() - 1;
    const ids = n > 0 ? sh.getRange(2, 1, n, 1).getValues().map(r => String(r[0])) : [];
    const row = [item.id, item.t, item.on ? '진행' : '닫힘', item.e, JSON.stringify(item)], i = ids.indexOf(item.id);
    if (i >= 0) sh.getRange(i + 2, 1, 1, 5).setValues([row]); else sh.appendRow(row);
    return { ok: true, item: Object.assign({}, item, { cnt }) };
  }
  if (d.action === 'ev_delete') {
    const sh = evSheet_(ss), n = sh.getLastRow() - 1;
    const i = n > 0 ? sh.getRange(2, 1, n, 1).getValues().map(r => String(r[0])).indexOf(String(d.id)) : -1;
    if (i >= 0) sh.deleteRow(i + 2);
    return { ok: true };
  }
  if (d.action === 'resp_list') {
    const r = respSheet_(ss), n = r.getLastRow() - 1;
    const v = n > 0 ? r.getRange(2, 1, n, HEAD.length).getDisplayValues() : [];
    return { ok: true, items: v.filter(x => x[2]).map(x => ({ at: x[0], t: x[1], name: x[2], org: x[3], tel: x[6], rrn: x[8], addr: x[9], bank: x[10], acct: x[11], k: x[12], a: x[13], pdf: x[16], st: x[17], ev: x[19] })) };
  }
  if (d.action === 'resp_pdf') {   // 지급서식용: 내 응답 시트에 기록된 동의서 PDF만 내려줌
    const url = String(d.url || ''), id = (url.match(/[-\w]{25,}/) || [])[0];
    const r = respSheet_(ss), n = r.getLastRow() - 1;
    const links = n > 0 ? r.getRange(2, 17, n, 1).getValues().map(x => String(x[0])) : [];
    if (!id || links.indexOf(url) < 0) return { ok: false, error: 'nofile' };
    return { ok: true, pdf: Utilities.base64Encode(DriveApp.getFileById(id).getBlob().getBytes()) };
  }
  return { ok: false, error: 'action' };
}

/* ---------------- 응답자 제출 ---------------- */
function submit_(d) {
  const u = user_(d.u); if (!u) return { ok: false, error: 'nouser' };
  const ev = events_(u).find(v => v.id === String(d.ev));
  if (!ev || !ev.on || ev.e < today_()) return { ok: false, error: 'closed' };
  const ss = SpreadsheetApp.openById(u.sheetId);
  let link = '';
  if (d.pdf) {
    const root = DriveApp.getFolderById(u.fid);
    const dir = pick_(pick_(root, PDFDIR), String(ev.t).replace(/[\\/:*?"<>|]/g, '_').slice(0, 60));
    link = dir.createFile(Utilities.newBlob(Utilities.base64Decode(d.pdf), 'application/pdf', String(d.fileName || '동의서.pdf').slice(0, 120))).getUrl();
  }
  const k = ev.k + (ev.x ? '(' + ev.x + ')' : '');
  respSheet_(ss).appendRow([new Date(), ev.t, d.name, d.org, d.dept, d.pos, d.tel, d.mail, d.rrn, d.addr, d.bank, d.acct, k,
    ev.a === '' ? '추후 기재' : Number(ev.a), d.c1 ? '동의' : '미동의', d.c2 ? '동의' : '미동의', link, '접수', '', ev.id]);
  try { checkDone_(u, ev, ss); } catch (_) {}   // 대상 인원이 다 모이면 담당자에게 메일 (실패해도 제출은 성공)
  return { ok: true };
}

/* ---------------- 제출 현황 · 완료 메일 ---------------- */
function counts_(ss) {   // 행사별 제출 인원 (같은 사람이 다시 내면 한 명)
  const r = respSheet_(ss), n = r.getLastRow() - 1, out = {}, seen = {};
  if (n < 1) return out;
  r.getRange(2, 1, n, 20).getDisplayValues().forEach(x => {
    const ev = x[19], who = String(x[8]).replace(/\D/g, '') || String(x[2]).replace(/\s/g, '');
    if (!ev || !who) return; const key = ev + '|' + who; if (seen[key]) return; seen[key] = 1; out[ev] = (out[ev] || 0) + 1;
  });
  return out;
}
function withCnt_(evs, ss) { const c = counts_(ss); return evs.map(v => Object.assign({}, v, { cnt: c[v.id] || 0 })); }
function checkDone_(u, ev, ss) {
  if (!ev.tg || ev.dn) return;
  const cnt = counts_(ss)[ev.id] || 0; if (cnt < ev.tg) return;
  const sh = evSheet_(ss), n = sh.getLastRow() - 1;
  const ids = sh.getRange(2, 1, n, 1).getValues().map(r => String(r[0])), i = ids.indexOf(ev.id); if (i < 0) return;
  const keep = Object.assign({}, ev, { dn: new Date().toISOString() });
  sh.getRange(i + 2, 5).setValue(JSON.stringify(keep));   // 먼저 표시해 두어 메일이 두 번 가지 않게
  const to = String(users_().getRange(u.row, 5).getValue() || u.set.g || u.set.m || '').trim(); if (!to) return;
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const site = 'https://lab-workspace-public.pages.dev/consent/', link = site + '?u=' + u.uid + '-' + ev.n;
  MailApp.sendEmail({ to, name: '동의서 수집 알림', subject: `[동의서 수집 완료] ${ev.t} — ${cnt}명 모두 제출`,
    htmlBody: `<div style="font-family:sans-serif;font-size:15px;line-height:1.7;color:#13283d">
      <p><b>${esc(u.set.n || '')}</b>님, <b>「${esc(ev.t)}」</b> 동의서가 대상 인원 <b>${ev.tg}명</b> 모두 제출되었습니다. (현재 ${cnt}명)</p>
      <p>
        <a href="${ss.getUrl()}" style="display:inline-block;margin:4px 6px 4px 0;padding:9px 16px;background:#17324d;color:#fff;border-radius:8px;text-decoration:none">응답 시트 열기</a>
        <a href="${site}sudang.html" style="display:inline-block;margin:4px 6px 4px 0;padding:9px 16px;background:#0f8b8d;color:#fff;border-radius:8px;text-decoration:none">수당 지급서식 만들기</a>
      </p>
      <p style="color:#5a6b7b;font-size:13px">더 이상 받지 않으려면 관리 화면에서 이 행사를 [닫기] 하세요.<br>행사 링크: ${link}</p>
      <p style="color:#8a97a3;font-size:12px">© DS2IXY. ALL RIGHTS RESERVED</p></div>` });
}

/* ---------------- 도우미 ---------------- */
function users_() {
  const ss = SpreadsheetApp.getActive(); let sh = ss.getSheetByName(USERS);
  if (sh) { if (!sh.getRange(1, 11).getValue()) sh.getRange(1, 11).setValue(UH[10]).setFontWeight('bold').setBackground('#17324d').setFontColor('#fff'); return sh; }
  sh = ss.insertSheet(USERS, 0);
  sh.getRange(1, 1, 1, UH.length).setValues([UH]).setFontWeight('bold').setBackground('#17324d').setFontColor('#fff');
  sh.setFrozenRows(1); sh.getRange('A:A').setNumberFormat('@'); sh.getRange('F:K').setNumberFormat('@');
  return sh;
}
function user_(uid) {
  if (!uid || !/^[a-z0-9]{4,12}$/.test(String(uid))) return null;
  const sh = users_(), n = sh.getLastRow() - 1; if (n < 1) return null;
  const v = sh.getRange(2, 1, n, UH.length).getValues(), id = String(uid);
  let i = v.findIndex(r => String(r[0]) === id); if (i < 0) i = v.findIndex(r => String(r[10] || '').split(',').indexOf(id) >= 0);   // 예전 ID로도 찾기
  if (i < 0) return null;
  const r = v[i]; let set = {}; try { set = JSON.parse(r[9]); } catch (_) {}
  return { uid: String(r[0]), row: i + 2, fid: r[5], sheetId: r[6], hash: r[7], salt: r[8], set };
}
function events_(u) {
  const ss = SpreadsheetApp.openById(u.sheetId), sh = evSheet_(ss), n = sh.getLastRow() - 1; if (n < 1) return [];
  const rows = sh.getRange(2, 1, n, 5).getValues(), out = [];
  rows.forEach((r, i) => { try { const v = JSON.parse(r[4]); v.on = r[2] !== '닫힘';
    if (!v.n) { v.n = nextSeq_(ss); const keep = Object.assign({}, v); delete keep.on; sh.getRange(i + 2, 5).setValue(JSON.stringify(Object.assign(keep, { on: v.on }))); }   // 예전 행사에 번호 붙이기
    out.push(v); } catch (_) {} });
  return out;
}
function nextSeq_(ss) {   // 행사목록 탭 G1에 마지막 번호 보관
  const sh = evSheet_(ss), c = sh.getRange('G1'); const n = (parseInt(c.getValue(), 10) || 0) + 1;
  c.setValue(n); sh.getRange('F1').setValue('마지막 링크번호'); return n;
}
function respSheet_(ss) {
  let sh = ss.getSheetByName(RESP); if (sh) return sh;
  sh = ss.insertSheet(RESP, 0);
  sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold').setBackground('#17324d').setFontColor('#fff');
  sh.setFrozenRows(1);
  ['G:G', 'I:I', 'L:L', 'T:T'].forEach(a => sh.getRange(a).setNumberFormat('@'));
  sh.getRange('N:N').setNumberFormat('#,##0'); sh.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
  sh.getRange(2, 18, 999, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['접수', '확인', '보완요청', '지급완료'], true).build());
  return sh;
}
function evSheet_(ss) {
  let sh = ss.getSheetByName(EVTS); if (sh) return sh;
  sh = ss.insertSheet(EVTS);
  sh.getRange(1, 1, 1, 5).setValues([['행사ID', '행사명', '상태(진행/닫힘)', '마감일', '데이터 (직접 수정하지 마세요)']]).setFontWeight('bold').setBackground('#17324d').setFontColor('#fff');
  sh.setFrozenRows(1); sh.getRange('A:E').setNumberFormat('@');
  return sh;
}
function pick_(parent, name) { const it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); }
function hash_(salt, pw) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + String(pw || ''), Utilities.Charset.UTF_8)); }
function rand_(n) { const c = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < n; i++) s += c[Math.floor(Math.random() * c.length)]; return s; }
function today_() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** 설치 후 한 번 실행: 탭 만들기 + Drive·시트 권한 승인 + 담당자 폴더 만들기 */
function setup() { users_(); Logger.log('오늘 보낼 수 있는 메일: ' + MailApp.getRemainingDailyQuota() + '통'); Logger.log('담당자 폴더 위치: ' + home_().getName() + ' — ' + home_().getUrl()); }
