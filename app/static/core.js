"use strict";
/* 데이터 모델·상태·서버 통신. 물건 매칭은 여기서 계산하지 않는다 —
   link_snapshots.py가 매긴 uid와 regroup 판정, coverage만 쓴다. */
const $ = id => document.getElementById(id);
function h(tag, props, ...kids) {           // 데이터는 전부 텍스트 노드로만 들어간다
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "style") Object.assign(n.style, v);
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter(k => k != null && k !== false));
  return n;
}
const TT = { A1: "매매", B1: "전세" }, DAY = 864e5, PY = 3.3058;
const eok = v => v == null ? "—" : Math.abs(v) < 10000 ? v.toLocaleString("ko-KR") + "만"
  : (v / 10000).toFixed(v % 10000 ? (v % 1000 ? 2 : 1) : 0) + "억";
const num = v => v == null ? "—" : Math.round(v).toLocaleString("ko-KR");
const pct = (v, d = 1) => v == null ? "—" : (v < 0 && +(v * 100).toFixed(d) ? "−" : "") + Math.abs(v * 100).toFixed(d) + "%";
const signed = (v, f = num) => v == null ? "—" : v === 0 ? "0" : (v > 0 ? "+" : "−") + f(Math.abs(v));
const tone = v => v > 0 ? "up" : v < 0 ? "down" : "mut";      // 국내 관례: 상승 빨강, 하락 파랑
const quant = (a, q) => { if (!a.length) return null; const i = (a.length - 1) * q, l = Math.floor(i); return a[l] + ((a[l + 1] ?? a[l]) - a[l]) * (i - l); };
const sorted = a => a.filter(v => v != null).sort((x, y) => x - y);
const median = a => quant(sorted(a), .5);
const ymd = s => (s || "").slice(0, 10);

/* ── 서버 ── */
const TOKEN = document.querySelector("meta[name=nm-token]").content;
async function api(path, body) {
  let r;
  try {
    r = await fetch(path, body ? { method: "POST", body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", "X-NM-Token": TOKEN } } : undefined);
  } catch (e) {
    offline("앱 서버와 연결이 끊겼습니다. 바탕화면의 ‘매물 모니터’를 다시 실행하세요.");
    throw new Error("앱 서버에 연결할 수 없습니다.");
  }
  if (r.status === 403) { offline("앱이 다시 시작되었습니다. 이 화면을 새로고침(F5)하세요."); throw new Error("화면을 새로고침하세요."); }
  offline(null);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || "요청이 실패했습니다.");
  return j;
}
function offline(msg) { $("offline").hidden = !msg; $("offline").textContent = msg || ""; }
function toast(msg) { const t = h("div", { class: "toast" }, msg); $("toasts").append(t); setTimeout(() => t.remove(), 5000); }

/* ── 모델 ── */
let D = null, STATUS = null, CX = [], COLOR = {}, SN = [], LI = -1, IDX, BYUID, LEAVES, FLOW, BULK, PERIODS = [], TRADES = new Map(), TAT = null, WATCH = new Set();
const cxName = cx => D.complexes[cx] || cx;
const cxColor = cx => COLOR[cx] || "var(--muted)";
const covered = (i, cx) => i >= 0 && (D.coverage[SN[i].id] || []).includes(cx);
const pyLabel = u => u.py ? u.py + "평" : "평형 미상";
const uName = u => `${cxName(u.cx)} ${u.dong}동 ${u.fi || u.fb}`;

function setData(d) {
  D = d; SN = d.snapshots.map(s => ({ ...s, t: Date.parse(s.at), day: ymd(s.at) })); LI = SN.length - 1;
  const has = new Set(Object.values(d.coverage).flat());
  CX = Object.keys(d.complexes).filter(c => has.has(c)).sort((a, b) => cxName(a).localeCompare(cxName(b), "ko"));
  // 색은 추가순으로 고정한다. 조사 대기 단지도 자리를 차지해야 나중에 색이 밀리지 않는다.
  COLOR = {};
  Object.keys(d.complexes).sort((a, b) => String(d.addedAt[a] || "").localeCompare(String(d.addedAt[b] || ""))
    || cxName(a).localeCompare(cxName(b), "ko")).forEach((c, i) => { if (i < 8) COLOR[c] = `var(--s${i + 1})`; });
  const at = new Map(SN.map((s, i) => [s.id, i]));
  IDX = new Map(); BYUID = new Map(); LEAVES = new Map(); FLOW = new Map(); BULK = new Map(); PERIODS = periods();
  for (const u of d.units) {
    u.i = at.get(u.sid); u.ppy = u.p && u.sup ? u.p / (u.sup / PY) : null;
    u.lk = [u.cx, u.dong, u.pk, u.ty, u.fb].join("\u001f");
    const k = u.i + u.tt; IDX.has(k) ? IDX.get(k).push(u) : IDX.set(k, [u]);
    if (u.uid) BYUID.has(u.uid) ? BYUID.get(u.uid).push(u) : BYUID.set(u.uid, [u]);
    // 잎은 모든 조사일에서 모은다. 최신 조사일에만 있는 잎으로 거르면 이미 다 팔린
    // 동·층의 과거 물량이 추이에서 통째로 빠져 생존 편향이 되살아난다.
    let l = LEAVES.get(u.lk);
    if (!l) LEAVES.set(u.lk, l = { cx: u.cx, dong: u.dong, pk: u.pk, py: u.py, ty: u.ty, sup: u.sup, fb: u.fb, n: 0 });
    if (u.i === LI) l.n++;
  }
  TRADES = new Map(); TAT = d.trades?.at ? Date.parse(d.trades.at) : null;
  for (const t of d.trades?.rows || []) { t.t = Date.parse(t.d); t.ppy = t.sup ? t.p / (t.sup / PY) : null; TRADES.has(t.cx) ? TRADES.get(t.cx).push(t) : TRADES.set(t.cx, [t]); }
  // 저가 후보: 같은 단지·평형·거래유형 중위보다 7% 이상 낮은 호가 (비교 대상 5건 이상)
  const g = Map.groupBy(at.size ? d.units.filter(u => u.i === LI && u.p) : [], u => u.cx + u.pk + u.tt);
  for (const us of g.values()) {
    const m = median(us.map(u => u.p));
    for (const u of us) { u.vs = us.length >= 5 ? u.p / m - 1 : null; u.cheap = u.vs != null && u.vs <= -.07; }
  }
}
const at = (i, tt) => IDX.get(i + tt) || [];
/* 조사 간격이 들쭉날쭉하면 신규·소멸·인하는 간격이 긴 쪽이 저절로 커진다. 그래서 흐름의
   '추세'는 구간의 길이로 나눠 7일당으로 읽는다. 다만 몇 분~이틀짜리 구간을 7일로 늘리면
   한두 건이 수백 건으로 부풀므로, MIN_GAP보다 짧은 조사는 건너뛰고 양 끝 조사를 직접 비교한다. */
const WEEK = 7 * DAY, MIN_GAP = 3 * DAY;
function periods() {
  const a = []; SN.forEach((s, i) => { if (!a.length || s.t - SN[a.at(-1)].t >= MIN_GAP) a.push(i); });
  // 마지막 조사가 직전 끝점에 너무 가까우면 마지막 구간을 최신 조사까지 늘린다.
  if (LI > 0 && a.at(-1) !== LI) a.length > 1 ? a[a.length - 1] = LI : a.push(LI);
  return a.slice(1).map((i, k) => ({ j: a[k], i, days: (SN[i].t - SN[a[k]].t) / DAY })).filter(p => p.days * DAY >= MIN_GAP);
}
const perWeek = (n, days) => n * 7 / days;                      // 건수: 비례 환산
const rateWeek = (r, days) => 1 - (1 - r) ** (7 / days);        // 비율: 100%를 넘지 않는 복리 환산
const dayN = d => (d < 1 ? "1일 미만" : Math.round(d) + "일");
/* 직전 조사 대비 흐름. 필터 없이 전체에서 판정하고 나서 거른다 — 먼저 거르면
   층 표기가 바뀐 같은 물건이 필터 경계를 넘으며 신규·소멸로 잘못 찍힌다. */
function rawFlow(i, tt, j = i - 1) {        // j = 비교 기준 조사. 기본은 직전 조사
  const k = `${j}>${i}${tt}`; if (FLOW.has(k)) return FLOW.get(k);
  const f = { kept: [], neu: [], gone: [], enter: [], regroup: [], base: [] }, cur = at(i, tt);
  if (i <= 0) f.base = cur;
  else {
    const prev = at(j, tt), pm = new Map(prev.map(u => [u.uid, u])), alive = new Set(cur.map(u => u.uid));
    const rg = new Set(SN.slice(j + 1, i + 1).flatMap(s => D.regroup[s.id] || []));
    for (const u of cur) {
      const m = pm.get(u.uid);
      if (m) f.kept.push({ u, m, d: u.p != null && m.p != null ? u.p - m.p : null });
      else if (rg.has(u.uid)) f.regroup.push(u);
      else (covered(j, u.cx) ? f.neu : f.enter).push(u);
    }
    f.gone = prev.filter(u => !alive.has(u.uid) && covered(i, u.cx) && !rg.has(u.uid));
  }
  FLOW.set(k, f); return f;
}
function flow(i, tt, ok = shown, j = i - 1) {
  const f = rawFlow(i, tt, j);
  return { kept: f.kept.filter(x => ok(x.u)), neu: f.neu.filter(ok), gone: f.gone.filter(ok), enter: f.enter.filter(ok), regroup: f.regroup.filter(ok) };
}

/* ── 실거래 ──
   시간축은 조사일이 아니라 계약일이다. 신고 기한이 계약 후 30일이라 월말+30일이 지나야 그 달이
   다 찬다. 그 전 달은 '집계 중'으로 표시하고 거래 속도 계산에서 뺀다. 해제된 거래는 어디서도
   세지 않고, 직거래는 건수에는 넣되 시세 기준에서는 뺀다. */
const tradesOf = (cx, py = null) => (TRADES.get(cx) || []).filter(t => py == null || t.py === py);   // 최신순
const monthAt = k => Date.UTC(Math.floor(k / 12), k % 12, 1), monthKey = ms => { const d = new Date(ms); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
const monthDone = k => TAT != null && TAT >= monthAt(k + 1) + 30 * DAY;
const REF = { days: 365, last: 5, min: 3 }, PACE = { months: 6, min: 3 };
/* 평형별 시세 기준: 최근 1년 안의 최신 5건 중위가. 거래가 드물어 기간을 짧게 자르면 대부분 비고,
   길게만 잡으면 옛 시세가 섞인다. 3건 미만이면 값을 내지 않는다. */
function refPrice(cx, py) {
  const a = tradesOf(cx, py).filter(t => py != null && !t.off && !t.direct && TAT - t.t <= REF.days * DAY).slice(0, REF.last);
  return a.length < REF.min ? null : { p: median(a.map(t => t.p)), n: a.length, from: a.at(-1).d, to: a[0].d };
}
/* 호가 괴리율: 물건마다 자기 평형의 시세 기준과 비교한 뒤 중위를 낸다. 평형 구성이 달라도 섞이지 않는다. */
function askGap(us) {
  const memo = new Map(), g = [];
  for (const u of us) { const k = u.cx + "|" + u.py; if (!memo.has(k)) memo.set(k, u.py ? refPrice(u.cx, u.py) : null); const r = memo.get(k); if (r && u.p) g.push(u.p / r.p - 1); }
  // 몇 건만 비교된 값이 단지 전체의 괴리율로 읽히지 않게, 물건의 30% 이상이 비교될 때만 낸다.
  return g.length < 3 || g.length < us.length * .3 ? null : { v: median(g), n: g.length, all: us.length };
}
/* 소진 개월수: 지금 매물 ÷ 신고가 끝난 최근 6개월의 월평균 거래 */
function pace(cx, okPy, us) {
  if (TAT == null) return null;
  let k = monthKey(TAT); while (!monthDone(k)) k--;
  const lo = monthAt(k - PACE.months + 1), hi = monthAt(k + 1), n = tradesOf(cx).filter(t => !t.off && t.t >= lo && t.t < hi && okPy(t.py)).length, m = n / PACE.months;
  return { n, m, from: k - PACE.months + 1, to: k, left: n >= PACE.min && us.length ? { lo: us.length / m, hi: us.reduce((a, u) => a + u.ng, 0) / m } : null };
}

/* 일괄 철회·재게시 감지. 여러 중개사가 광고를 한꺼번에 내리면 팔리지 않은 물건이 소멸로 찍히고,
   싼 매물이 빠지면서 대표 호가까지 오른 것처럼 보인다. 수치는 고치지 않고 경고만 붙인다.
   기준은 과거 조사 전체로 맞췄다: 한 곳의 변동은 흔하지만(25건) 3곳 이상은 2026-12-31 신현대뿐이다. */
const BULK_RULE = { brokers: 3, each: 5, left: .1, share: .1 };
function bulk(j, i, cx, tt) {
  const k = `${j}>${i}|${cx}|${tt}`; if (BULK.has(k)) return BULK.get(k);
  const out = [];
  if (D.brokers && covered(j, cx) && covered(i, cx)) {
    const cnt = n => D.brokers[SN[n].id]?.[cx + "|" + tt] || {}, A = cnt(j), B = cnt(i);
    for (const [dir, P, Q] of [["out", A, B], ["in", B, A]]) {      // in은 out을 거꾸로 본 것
      const z = Object.keys(P).filter(r => P[r] >= BULK_RULE.each && (Q[r] || 0) <= BULK_RULE.left * P[r]).sort((a, b) => P[b] - P[a]);
      const add = o => z.reduce((s, r) => s + (o[r] || 0), 0), all = Object.values(P).reduce((s, n) => s + n, 0);
      if (z.length < BULK_RULE.brokers || (add(P) - add(Q)) / all < BULK_RULE.share) continue;
      const set = new Set(z), rest = n => at(n, tt).filter(u => u.cx === cx && u.rt.some(r => !set.has(D.realtorKey[r] || r))).length;
      out.push({ dir, j, i, cx, tt, z, a: add(A), b: add(B), rest: [rest(j), rest(i)] });
    }
  }
  BULK.set(k, out); return out;
}
/* 조사 구간 ps에 걸친 경고. 단지·거래유형 단위 판정이라 평형 필터와 무관하다. */
const bulks = (cxs, tts, ps = PERIODS) => ps.flatMap(p => cxs.flatMap(cx => tts.flatMap(tt => bulk(p.j, p.i, cx, tt))));
const BULK_NAME = { out: "일괄 철회", in: "일괄 재게시" };

/* ── 상태 ── */
const STORE = "nm-app-v1";
const S = { tt: "A1", sel: new Set(), mode: "30", hidden: new Set(), open: new Set(), filters: false, theme: null,
            sort: { key: "p", dir: 1 }, chip: "all", q: "", cx: null, pk: null, limit: 200, span: 12 };
function defaults() {
  const out = new Set();
  for (const cx of CX) {
    const ls = [...LEAVES].filter(([, v]) => v.cx === cx), live = ls.filter(([, v]) => v.n);
    const pys = [...new Set((live.length ? live : ls).map(([, v]) => v.py))].sort((a, b) => a - b);
    const pick = pys.filter(p => p >= 30 && p < 40);
    const use = new Set(pick.length ? pick : [pys.find(p => p >= 30) ?? pys.at(-1)]);
    for (const [k, v] of ls) if (use.has(v.py)) out.add(k);
  }
  return out;
}
function setMode(m) { S.mode = m; S.sel = m === "30" ? defaults() : m === "all" ? new Set(LEAVES.keys()) : new Set(); }
function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ tt: S.tt, mode: S.mode, hidden: [...S.hidden], filters: S.filters, theme: S.theme,
      ...(S.mode === "custom" ? { sel: [...S.sel], known: [...LEAVES.keys()] } : {}) }));
  } catch (e) { /* 저장 불가 환경이면 이번 창에서만 유지 */ }
}
function restore() {
  let o = {}; try { o = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { /* 깨진 값은 버린다 */ }
  if (["A1", "B1", "both"].includes(o.tt)) S.tt = o.tt;
  S.hidden = new Set(o.hidden || []); S.filters = !!o.filters; S.theme = o.theme || null;
  if (o.mode === "custom" && o.sel) { S.mode = "custom"; S.sel = new Set(o.sel); extend(new Set(o.known)); }
  else setMode(o.mode || "30");
}
/* 새 조사로 생긴 잎: 같은 단지·평형을 보고 있었으면 켠다. 새 단지는 기본 평형을 켠다. */
function extend(known) {
  if (S.mode !== "custom") return setMode(S.mode);
  const on = new Set([...S.sel].filter(k => LEAVES.has(k)).map(k => LEAVES.get(k).cx + "|" + LEAVES.get(k).py));
  const seen = new Set([...known].map(k => k.split("\u001f")[0])), df = defaults();
  for (const [k, v] of LEAVES) if (!known.has(k) && (seen.has(v.cx) ? on.has(v.cx + "|" + v.py) : df.has(k))) S.sel.add(k);
}
const tts = () => S.tt === "both" ? ["A1", "B1"] : [S.tt];
const vis = () => CX.filter(c => !S.hidden.has(c));
const shown = u => S.sel.has(u.lk) && !S.hidden.has(u.cx);
