// 행사 참가신청 링크(?id=이름)를 카카오톡·문자 등에 붙여넣으면
// 미리보기 제목을 "행사명 참가신청"으로, 썸네일을 행사별 이미지로 바꿔 줍니다.
// 사람이 여는 화면은 그대로이고, 미리보기 로봇이 읽는 <head>의 메타 태그만 바꿉니다.
const G = "https://script.google.com/macros/s/AKfycbyHsmnfKrPaqvL2LdpuA5TamdiN3RUr77iUlCrdIWPlUoQQzX_knFzl8AAWEDjgCzPc/exec";
const BOT = /bot|scrap|crawl|spider|preview|facebookexternalhit|kakaotalk|whatsapp|slack|discord|telegram|line\/|yeti|daum|naver|skype|embedly/i;
const W = "일월화수목금토";

function fd(s) {
  const m = String(s || "").match(/(\d+)-(\d+)-(\d+)/);
  if (!m) return null;
  const d = new Date(+m[1], m[2] - 1, +m[3]);
  return { y: +m[1], m: +m[2], d: +m[3], w: W[d.getDay()] };
}
function when(e) {
  const a = fd(e.d), b = fd(e.d2);
  if (!a) return "";
  const t = `${a.y}. ${a.m}. ${a.d}.(${a.w})${e.s ? " " + e.s : ""}`;
  if (b && e.d2 !== e.d) return `${t} ~ ${b.y !== a.y ? b.y + ". " : ""}${b.m}. ${b.d}.(${b.w})${e.en ? " " + e.en : ""}`;
  return t + (e.en ? "–" + e.en : "");
}
const place = e => [{ online: "온라인", hybrid: "온·오프라인 병행" }[e.mode], e.pl].filter(Boolean).join(" · ");

async function getEvent(id, ctx) {
  const cache = caches.default, key = new Request(`https://evcache.internal/${id}`);
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 4000);
  try {
    const r = await fetch(`${G}?id=${encodeURIComponent(id)}`, { signal: ac.signal, redirect: "follow" });
    const j = await r.json();
    const ev = j && j.ok ? j.item : null;
    ctx.waitUntil(cache.put(key, new Response(JSON.stringify(ev), { headers: { "content-type": "application/json", "cache-control": "max-age=300" } })));
    return ev;
  } catch (_) { return null; } finally { clearTimeout(t); }
}

export async function onRequest(ctx) {
  const url = new URL(ctx.request.url);

  // 썸네일 이미지: 구글 드라이브 파일을 이 주소로 대신 보내 줌 (카톡이 드라이브 주소를 못 읽는 경우 대비)
  if (url.pathname.endsWith("/og.png")) {
    const f = url.searchParams.get("f") || "";
    if (!/^[\w-]{20,}$/.test(f)) return new Response("not found", { status: 404 });
    const r = await fetch(`https://drive.google.com/thumbnail?id=${f}&sz=w1200`, { redirect: "follow", cf: { cacheTtl: 86400, cacheEverything: true } });
    if (!r.ok) return new Response("not found", { status: 404 });
    return new Response(r.body, { headers: { "content-type": r.headers.get("content-type") || "image/png", "cache-control": "public, max-age=86400" } });
  }

  const res = await ctx.next();
  const id = (url.searchParams.get("id") || "").toLowerCase();
  const ua = ctx.request.headers.get("user-agent") || "";
  if (!id || !/^[a-z0-9-]{2,41}$/.test(id) || !BOT.test(ua) || !(res.headers.get("content-type") || "").includes("text/html")) return res;

  const ev = await getEvent(id, ctx);
  if (!ev || !ev.t) return res;
  const title = `${ev.t} 참가신청`;
  const desc = [when(ev), place(ev)].filter(Boolean).join(" · ") || "행사 안내를 확인하고 참가신청하세요.";
  const dir = url.pathname.replace(/[^/]*$/, "");
  const img = ev.og && ev.og.id && !String(ev.og.id).startsWith("local:") ? `${url.origin}${dir}og.png?f=${ev.og.id}` : null;
  const set = (v) => ({ element(e) { e.setAttribute("content", v); } });

  let rw = new HTMLRewriter()
    .on("title", { element(e) { e.setInnerContent(title); } })
    .on('meta[property="og:title"]', set(title))
    .on('meta[property="og:description"]', set(desc))
    .on('meta[name="description"]', set(desc))
    .on('meta[property="og:url"]', set(url.href));
  if (img) rw = rw.on('meta[property="og:image"]', set(img));
  const out = rw.transform(res);
  const h = new Headers(out.headers); h.set("cache-control", "no-cache");
  return new Response(out.body, { status: out.status, headers: h });
}
