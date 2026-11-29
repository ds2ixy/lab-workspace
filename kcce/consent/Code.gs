/**
 * 수당 지급 동의서 → 구글시트 자동 저장 + 관리자 양식 목록 동기화
 * 1) 새 구글시트 만들기 → 확장 프로그램 > Apps Script
 * 2) 이 코드 전체를 붙여넣고 저장
 * 3) 배포 > 새 배포 > 유형: 웹 앱 / 실행: 나 / 액세스 권한: 모든 사용자 → 배포 (권한 승인)
 *    (이미 배포했다면: 배포 > 배포 관리 > 연필 > 버전 '새 버전' > 배포 — URL이 그대로 유지됩니다)
 * 4) 웹 앱 URL(https://script.google.com/macros/s/.../exec)을 관리자 페이지에 붙여넣기
 * 5) 관리자 페이지 왼쪽 위 '관리자 키'에 아래 ADMIN_KEY 값을 한 번 입력 → 모든 PC에서 같은 양식 목록
 */
const ADMIN_KEY = '여기에_관리자키';   // 본인만 아는 키로 바꾼 뒤 '새 버전'으로 다시 배포
const SHEET = '전체응답';
const TPL = '양식목록';
const FOLDER = '동의서 PDF';
const HEAD = ['제출일시', '과제·행사명', '성명', '소속', '부서(학과)', '직명', '휴대전화', 'e-mail',
  '주민등록번호', '자택주소', '은행명', '계좌번호', '지급항목', '금액', '개인정보 동의', '고유식별정보 동의',
  '동의서 PDF', '처리상태', '관리자 메모'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.test) return out_({ ok: true, test: true, sheet: SpreadsheetApp.getActive().getName(), keyOk: !!d.key && d.key === ADMIN_KEY });
    if (d.action) return out_(admin_(d));
    const sh = sheet_();
    let link = '';
    if (d.pdf) {
      const blob = Utilities.newBlob(Utilities.base64Decode(d.pdf), 'application/pdf', d.fileName || '동의서.pdf');
      link = folder_(d.t).createFile(blob).getUrl();
    }
    sh.appendRow([new Date(), d.t, d.name, d.org, d.dept, d.pos, d.tel, d.mail,
      d.rrn, d.addr, d.bank, d.acct, d.k, d.a === '' ? '추후 기재' : Number(d.a),
      d.c1 ? '동의' : '미동의', d.c2 ? '동의' : '미동의', link, '접수', '']);
    return out_({ ok: true });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  const id = e && e.parameter && e.parameter.id;
  if (!id) return out_({ ok: true, msg: '동의서 수집 스크립트가 동작 중입니다' });
  // 짧은 링크(?id=)용: 양식 한 건의 공개 항목만 돌려줌 (시트 주소 등은 제외)
  const sh = SpreadsheetApp.getActive().getSheetByName(TPL);
  if (!sh || sh.getLastRow() < 2) return out_({ ok: false, error: 'notfound' });
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().find(r => String(r[0]) === String(id));
  if (!v) return out_({ ok: false, error: 'notfound' });
  const t = JSON.parse(v[4]);
  const pub = {};
  ['g', 't', 'o', 'k', 'x', 'a', 'y', 'e', 'm', 'n', 'c', 'l', 'lc', 'p'].forEach(k => { if (t[k] !== undefined) pub[k] = t[k]; });
  return out_({ ok: true, item: pub });
}

/* ---------- 관리자 양식 목록 ---------- */
function admin_(d) {
  if (!ADMIN_KEY || ADMIN_KEY === '여기에_관리자키' || d.key !== ADMIN_KEY) return { ok: false, error: 'key' };
  const sh = tpl_();
  const ids = () => sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const put = t => {
    const row = [t.id, new Date(), t.t || '', t.e || '', JSON.stringify(t)];
    const i = ids().indexOf(String(t.id));
    if (i >= 0) sh.getRange(i + 2, 1, 1, 5).setValues([row]); else sh.appendRow(row);
  };
  if (d.action === 'tpl_list') {
    const v = sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
    const items = [];
    v.forEach(r => { if (r[0]) { try { items.push(JSON.parse(r[4])); } catch (_) {} } });
    return { ok: true, items };
  }
  if (d.action === 'tpl_save') { put(d.item); return { ok: true }; }
  if (d.action === 'tpl_bulk') { (d.items || []).forEach(put); return { ok: true }; }
  if (d.action === 'tpl_delete') {
    const i = ids().indexOf(String(d.id));
    if (i >= 0) sh.deleteRow(i + 2);
    return { ok: true };
  }
  return { ok: false, error: 'action' };
}

function tpl_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(TPL);
  if (sh) return sh;
  sh = ss.insertSheet(TPL);
  sh.getRange(1, 1, 1, 5).setValues([['ID', '수정일시', '과제·행사명', '링크 기한', '양식 데이터 (직접 수정하지 마세요)']])
    .setFontWeight('bold').setBackground('#17324d').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.getRange('A:E').setNumberFormat('@');
  sh.getRange('B:B').setNumberFormat('yyyy-mm-dd hh:mm');
  return sh;
}

/* ---------- 응답 시트·PDF 폴더 ---------- */
function sheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SHEET);
  if (sh) return sh;
  sh = ss.insertSheet(SHEET, 0);
  sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold').setBackground('#17324d').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  sh.getRange('G:G').setNumberFormat('@');   // 휴대전화
  sh.getRange('I:I').setNumberFormat('@');   // 주민등록번호 (앞자리 0 보존)
  sh.getRange('L:L').setNumberFormat('@');   // 계좌번호
  sh.getRange('N:N').setNumberFormat('#,##0');
  sh.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
  sh.getRange(2, 18, 999, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['접수', '확인', '보완요청', '지급완료'], true).build());
  sh.getRange(1, 1, 1000, HEAD.length).createFilter();
  return sh;
}

function folder_(title) {
  const root = DriveApp.getFileById(SpreadsheetApp.getActive().getId()).getParents().next();
  const pick = (parent, name) => { const it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); };
  const base = pick(root, FOLDER);
  return title ? pick(base, String(title).replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)) : base;
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** 처음 한 번 실행해 두면 시트 머리글과 권한 승인을 미리 끝낼 수 있습니다 */
function setup() { sheet_(); tpl_(); folder_(''); }
