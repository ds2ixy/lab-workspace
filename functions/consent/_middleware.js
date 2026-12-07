// 관리자 주소(/consent/, ?u= 없음)를 카카오톡·문자 등에 붙여넣으면
// 미리보기 제목·썸네일을 "관리자용"으로 바꿔 줍니다.
// 응답자에게 보내는 행사 링크(?u=ID-번호)는 원래 썸네일 그대로 둡니다.
// 사람이 보는 화면은 바뀌지 않고, <head>의 미리보기 메타 태그만 바꿉니다.
export async function onRequest(ctx) {
  const res = await ctx.next();
  const url = new URL(ctx.request.url);
  const isPage = /\/consent\/(index\.html)?$/.test(url.pathname);
  if (!isPage || url.searchParams.has("u") || !(res.headers.get("content-type") || "").includes("text/html")) return res;

  const title = "개인정보·계좌정보 동의서 수집 (관리자용)";
  const desc = "담당자 전용 — 행사 링크 만들기, 응답 취합, 수당 지급서식(엑셀)까지 한 번에.";
  const img = `${url.origin}/consent/admin_thumb.jpg?v=2`;
  const set = (v) => ({ element(e) { e.setAttribute("content", v); } });
  const out = new HTMLRewriter()
    .on('meta[property="og:title"]', set(title))
    .on('meta[property="og:site_name"]', set("개인정보·계좌정보 동의서 수집"))
    .on('meta[property="og:description"]', set(desc))
    .on('meta[name="description"]', set(desc))
    .on('meta[property="og:image"]', set(img))
    .on('meta[name="twitter:image"]', set(img))
    .on('meta[property="og:url"]', set(`${url.origin}/consent/`))
    .transform(res);
  const h = new Headers(out.headers); h.set("cache-control", "no-cache");
  return new Response(out.body, { status: out.status, headers: h });
}
