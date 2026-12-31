"use strict";
/* ── 지표 ── */
const band = us => us.length ? { lo: us.length, hi: us.reduce((a, u) => a + u.ng, 0) } : null;
const bandTxt = b => !b ? "—" : b.lo === b.hi ? num(b.lo) : `${num(b.lo)}–${num(b.hi)}`;
const sel = (i, tt, ok = shown) => at(i, tt).filter(ok);
const only = (cx, ok = shown) => u => u.cx === cx && ok(u);
const points = (cx, tt, ok, f) => SN.map((_, i) => covered(i, cx) ? f(sel(i, tt, only(cx, ok)), i) : null);
const volPts = (cx, tt, ok) => points(cx, tt, ok, us => { const b = band(us) || { lo: 0, hi: 0 }; return { y: (b.lo + b.hi) / 2, ...b }; });
const quartPts = (cx, tt, ok, key) => points(cx, tt, ok, us => { const v = sorted(us.map(u => u[key])); return v.length < 3 ? null : { y: quant(v, .5), lo: quant(v, .25), hi: quant(v, .75), n: v.length }; });
function cuts(f) { const k = f.kept.filter(x => x.d != null); return { n: k.length, down: k.filter(x => x.d < 0).length, up: k.filter(x => x.d > 0).length }; }
/* 인하율은 두 조사 사이가 길수록 커지므로 구간 길이로 나눠 7일 기준으로 맞춘다. */
function cutPts(cx, tt, ok) {
  const out = SN.map(() => undefined);
  for (const { j, i, days } of PERIODS) {
    out[i] = null; if (!covered(i, cx) || !covered(j, cx)) continue;
    const c = cuts(flow(i, tt, only(cx, ok), j)); if (c.n >= 10) out[i] = { y: rateWeek(c.down / c.n, days), days, ...c };
  }
  return out;
}
/* 동일 물건 호가지수: 두 조사에 모두 있는 물건의 평균 변동률만 이어 붙인다. 매물 구성이
   바뀌어 중위 호가가 출렁이는 효과가 없다. ±20%를 넘는 변동은 오기·재등록으로 보고 뺀다. */
function idxPts(cx, tt, ok) {
  let v = null; const out = SN.map(() => null);
  for (let i = 0; i <= LI; i++) {
    if (!covered(i, cx)) continue;
    if (v == null) { v = 100; out[i] = { y: v, n: 0 }; continue; }
    if (!covered(i - 1, cx)) { out[i] = { y: v, n: 0 }; continue; }
    const r = flow(i, tt, only(cx, ok)).kept.filter(x => x.m.p && x.u.p).map(x => Math.log(x.u.p / x.m.p)).filter(x => Math.abs(x) < .2);
    if (r.length >= 5) v *= Math.exp(r.reduce((a, b) => a + b, 0) / r.length);
    out[i] = { y: v, n: r.length };
  }
  return SN.some((_, i) => out[i]?.n) ? out : SN.map(() => null);
}
function jeonse(cx, py) {
  const g = tt => at(LI, tt).filter(u => u.cx === cx && u.py === py && u.p), a = g("A1"), b = g("B1");
  if (a.length < 3 || b.length < 3) return null;
  const s = median(a.map(u => u.p)), j = median(b.map(u => u.p)); return { s, j, ratio: j / s, gap: s - j, na: a.length, nb: b.length };
}
const pysOf = cx => [...new Set(["A1", "B1"].flatMap(t => at(LI, t)).filter(u => u.cx === cx && u.py).map(u => u.py))].sort((a, b) => a - b);

/* ── 조각 ── */
const card = (title, sub, ...kids) => h("section", { class: "card" }, h("header", {}, h("h2", {}, title)), sub && h("p", { class: "sub" }, sub), ...kids);
const tile = (l, v, d, cls) => h("div", { class: "tile" }, h("div", { class: "l" }, l), h("div", { class: "v " + (cls || "") }, v), h("div", { class: "d" }, d || ""));
const sw = cx => h("i", { class: "sw", style: { background: cxColor(cx) } });
const drawLater = [];                    // 폭을 알아야 그릴 수 있어 화면에 붙인 뒤 그린다
function plot(fn) { const n = h("div"); drawLater.push(() => fn(n)); return n; }
const facets = fn => tts().map(tt => h("div", { class: "facet" }, S.tt === "both" && h("h3", {}, TT[tt]), plot(n => fn(n, tt))));
const cxSeries = f => vis().map(cx => ({ name: cxName(cx), color: cxColor(cx), pts: f(cx) }));
const flowRows = (tt, cxs, ok) => PERIODS.map(p => ({ ...p, r: cxs.map(cx => { const f = flow(p.i, tt, only(cx, ok), p.j); return { cx, neu: f.neu.length, gone: f.gone.length, enter: f.enter.length, bulk: bulk(p.j, p.i, cx, tt) }; }) }));
const enterNote = rows => { const e = rows.flatMap(p => p.r.filter(x => x.enter).map(x => `${md(SN[p.i].day)} ${cxName(x.cx)} ${x.enter}건`)); return e.length ? h("p", { class: "sub" }, `조사 편입(신규에서 제외): ${e.join(" · ")}`) : null; };
/* 일괄 철회·재게시 경고 */
const bulkNote = bs => bs.toReversed().map(b => h("div", { class: "note warn", role: "note" },
  h("b", {}, `⚠ ${cxName(b.cx)} ${TT[b.tt]}: 중개사 ${b.z.length}곳이 매물을 한꺼번에 ${b.dir === "out" ? "내렸습니다" : "올렸습니다"}`),
  h("div", {}, `${SN[b.j].day} → ${SN[b.i].day} 사이 이 중개사들의 매물이 ${num(b.a)}건에서 ${num(b.b)}건이 됐습니다. ${b.dir === "out" ? "소멸" : "신규"}이 거래가 아니라 광고 ${b.dir === "out" ? "철회" : "재게시"} 때문일 수 있고, 대표 호가가 바뀌어 인상·인하율과 호가지수도 틀어질 수 있습니다.`),
  h("div", {}, `이 중개사들을 빼고 세면 물건 ${num(b.rest[0])}건 → ${num(b.rest[1])}건입니다 (전체 평형).`),
  h("small", {}, `${b.z.slice(0, 6).join(", ")}${b.z.length > 6 ? ` 외 ${b.z.length - 6}곳` : ""}`)));
const bulkTag = bs => bs.length > 0 && h("span", { class: "tag", style: { color: "var(--warn)" }, title: "여러 중개사가 매물을 한꺼번에 내리거나 올린 구간입니다" }, "⚠ " + BULK_NAME[bs.at(-1).dir]);
function star(u) {
  const b = h("button", { class: "star" + (WATCH.has(u.uid) ? " on" : ""), type: "button", "aria-label": "관심 물건", "aria-pressed": String(WATCH.has(u.uid)), onclick: async e => {
    e.stopPropagation(); const add = !WATCH.has(u.uid); add ? WATCH.add(u.uid) : WATCH.delete(u.uid);
    b.classList.toggle("on", add); b.setAttribute("aria-pressed", String(add));
    try { await api("/api/watchlist", { items: [...WATCH] }); } catch (err) { toast("관심 물건을 저장하지 못했습니다: " + err.message); }
  } }, "★"); return b;
}
function table(cols, rows, o = {}) {
  return h("div", { class: "tbl" + (o.tall ? " tall" : "") }, h("table", {}, h("thead", {}, h("tr", {}, cols.map(c => h("th", { class: c.l && "l", scope: "col", "aria-sort": o.sort && o.sort.key === c.k ? (o.sort.dir > 0 ? "ascending" : "descending") : null },
    o.sort && c.s ? h("button", { type: "button", onclick: () => o.onSort(c) }, c.t + (o.sort.key === c.k ? (o.sort.dir > 0 ? " ↑" : " ↓") : "")) : c.t)))),
  h("tbody", {}, rows.map(r => h("tr", { class: o.go && "go", tabindex: o.go ? 0 : null, onclick: o.go && (() => o.go(r)), onkeydown: o.go && (e => { if (e.key === "Enter" && e.target === e.currentTarget) o.go(r); }) }, cols.map(c => h("td", { class: [c.l && "l", c.cls].filter(Boolean).join(" ") }, c.v(r))))))));
}
const unitItem = (u, right, sub) => h("li", { class: "go", tabindex: 0, onclick: () => openUnit(u), onkeydown: e => { if (e.key === "Enter" && e.target === e.currentTarget) openUnit(u); } }, star(u), h("div", { class: "g" }, uName(u), h("small", {}, [TT[u.tt], pyLabel(u), sub || u.d].filter(Boolean).join(" · "))), h("div", { class: "r" }, right));
const emptyList = s => h("div", { class: "empty" }, s);

/* ── 개요 ── */
function pageOverview() {
  const T = tts(), us = T.flatMap(t => sel(LI, t)), fs = T.map(t => flow(LI, t)), F = k => fs.flatMap(f => f[k]);
  const neu = F("neu").length, gone = F("gone").length, enter = F("enter").length, c = cuts({ kept: F("kept") }), cheap = us.filter(u => u.cheap).sort((a, b) => a.vs - b.vs);
  const down = F("kept").filter(x => x.d < 0).sort((a, b) => a.d / a.m.p - b.d / b.m.p);
  const days = dayN(LI ? (SN[LI].t - SN[LI - 1].t) / DAY : 0);
  // 시그널과 인하율은 마지막 비교 구간(3일 이상)을 7일 기준으로 환산해 판정한다.
  const P = PERIODS.at(-1), wk = P && P.j !== LI - 1 ? `${md(SN[P.j].day)} 이후 ` : "";
  // 지수 비교는 '몇 회 전'이 아니라 4주 전에 가장 가까운 조사와 한다.
  const past = SN.reduce((a, s, i) => Math.abs(SN[LI].t - s.t - 4 * WEEK) < Math.abs(SN[LI].t - SN[a].t - 4 * WEEK) ? i : a, 0), pastDays = Math.round((SN[LI].t - SN[past].t) / DAY);
  const from = SN.findIndex(s => s.t >= SN[LI].t - 12 * WEEK - DAY), ts = SN.slice(from).map(s => s.t);
  const rows = vis().flatMap(cx => T.map(tt => {
    const u = sel(LI, tt, only(cx)), sp = new Set(u.map(x => x.py)), au = tt === "A1" ? askOf(cx, p => sp.has(p)) : [], f = flow(LI, tt, only(cx)), g = P && flow(P.i, tt, only(cx), P.j), k = g ? cuts(g) : { n: 0, down: 0, up: 0 }, v = volPts(cx, tt, shown);
    return { cx, tt, b: band(u), net: f.enter.length ? null : f.neu.length - f.gone.length, pn: g && !g.enter.length ? { neu: g.neu.length, gone: g.gone.length } : null, kw: k.n >= 10 ? rateWeek(k.down / k.n, P.days) : null, k, med: median(u.map(x => x.p)), ppy: median(u.map(x => x.ppy)), v, ix: idxPts(cx, tt, shown), ag: askGap(au), pc: tt === "A1" ? pace(cx, p => sp.has(p), au) : null };
  })).filter(r => r.b);
  const warn = P ? bulks(vis(), T, [P]) : [], hitBy = r => warn.filter(b => b.cx === r.cx && b.tt === r.tt);
  const sig = [];
  for (const r of rows) {
    const nm = `${cxName(r.cx)} ${TT[r.tt]}`, net = r.pn ? r.pn.neu - r.pn.gone : 0, bk = hitBy(r), base = r.b.lo - net, nw = net && base > 0 ? perWeek(net / base, P.days) : 0;
    if (Math.abs(net) >= 3 && Math.abs(nw) >= .05) sig.push([Math.abs(nw) * 3, r.cx, `${nm} 매물 순${net > 0 ? "증" : "감"} ${Math.abs(net)}건`, `${wk}${dayN(P.days)} 동안 ${pct(Math.abs(net / base), 0)} ${net > 0 ? "늘었습니다" : "줄었습니다"}. 7일당 ${pct(Math.abs(nw), 0)} (신규 ${r.pn.neu}, 소멸 ${r.pn.gone})`, bk]);
    if (r.kw >= .1) sig.push([r.kw * 3, r.cx, `${nm} 호가 인하 7일당 ${pct(r.kw, 0)}`, `${wk}${dayN(P.days)} 동안 이어진 물건 ${r.k.n}건 중 ${r.k.down}건이 내리고 ${r.k.up}건이 올렸습니다`, bk]);
    const p = r.ix[past], q = r.ix[LI]; if (pastDays >= 14 && p && q && Math.abs(q.y / p.y - 1) >= .01) sig.push([Math.abs(q.y / p.y - 1) * 20, r.cx, `${nm} 호가지수 ${signed((q.y / p.y - 1) * 100, x => x.toFixed(1))}%`, `최근 ${pastDays}일 동안 같은 물건끼리 비교한 값입니다`, bulks([r.cx], [r.tt], PERIODS.filter(p => p.i > past))]);
  }
  sig.sort((a, b) => b[0] - a[0]);
  return [
    ...bulkNote(warn),
    h("div", { class: "tiles" },
      tile("물건 수", bandTxt(band(us)), "자체 병합 하한–네이버 묶음 상한"),
      tile(`순증감 (${days})`, signed(neu - gone), `신규 ${neu} · 소멸 ${gone}${enter ? ` · 편입 ${enter} 제외` : ""}`, tone(neu - gone)),
      tile(`호가 인하 (${days})`, c.n ? pct(c.down / c.n) : "—", `이어진 ${num(c.n)}건 중 ${c.down}건`),
      tile(`호가 인상 (${days})`, c.n ? pct(c.up / c.n) : "—", `이어진 ${num(c.n)}건 중 ${c.up}건`),
      tile("저가 후보", num(cheap.length), "같은 평형 중위보다 7% 이상 낮음")),
    card("단지 비교", "행을 누르면 단지 분석으로 갑니다. 순증감은 직전 조사 대비 실제 건수이고 조사 편입과 재묶음은 뺍니다. 인하율은 조사 간격이 달라도 비교할 수 있게 7일 기준으로 환산했습니다." + (T.includes("A1") && TAT != null ? " " + GAP_HELP + " 소진 개월수는 매물을 월평균 거래로 나눈 값이고, 둘 다 고른 평형 전체로 계산합니다." : ""), table([
      { t: "단지", l: 1, v: r => [sw(r.cx), cxName(r.cx), bulkTag(hitBy(r))] }, ...(S.tt === "both" ? [{ t: "거래", l: 1, v: r => TT[r.tt] }] : []),
      { t: "물건 수", v: r => bandTxt(r.b) }, { t: `순증감 (${days})`, v: r => r.net == null ? h("span", { class: "mut" }, "편입") : h("span", { class: tone(r.net) }, signed(r.net)) },
      { t: "인하율 (7일당)", v: r => pct(r.kw, 0) }, { t: "중위 호가", v: r => eok(r.med && Math.round(r.med / 100) * 100) }, { t: "평당 호가", v: r => r.ppy ? num(r.ppy) + "만" : "—" },
      ...(T.includes("A1") && TAT != null ? [{ t: "호가 괴리율", v: r => gapTxt(r.ag) }, { t: "소진 개월수", v: r => leftTxt(r.pc) }] : []),
      { t: "물량 추이 (12주)", v: r => spark(r.v.slice(from).map(p => p && p.y), ts, cxColor(r.cx)) }], rows, { go: r => { S.cx = r.cx; S.pk = null; location.hash = "#/complex/" + r.cx; } })),
    h("div", { class: "grid2" },
      card("이번 조사 시그널", null, sig.length ? h("ul", { class: "list" }, sig.slice(0, 7).map(s => h("li", {}, sw(s[1]), h("div", { class: "g" }, h("b", {}, s[2]), bulkTag(s[4]), h("small", {}, s[3]))))) : emptyList("눈에 띄는 변화가 없습니다.")),
      card("호가 인하 폭 상위", null, down.length ? h("ul", { class: "list" }, down.slice(0, 7).map(x => unitItem(x.u, [h("b", {}, eok(x.u.p)), h("div", { class: "down" }, `${signed(x.d, eok)} (${pct(x.d / x.m.p)})`)]))) : emptyList("호가를 내린 물건이 없습니다.")),
      card("저가 후보", "같은 단지·평형 중위 호가 대비입니다. 저층, 세 안고 매매, 수리 상태 때문일 수 있으니 설명을 확인하세요.", cheap.length ? h("ul", { class: "list" }, cheap.slice(0, 7).map(u => unitItem(u, [h("b", {}, eok(u.p)), h("div", { class: "down" }, `중위 대비 ${pct(u.vs)}`)]))) : emptyList("조건에 맞는 물건이 없습니다.")),
      integrityCard())];
}
function integrityCard() {
  const rs = D.integrity.filter(r => r.snapshot_id === SN[LI].id), L = { ok: ["ok", "정상"], wide: ["warn", "밴드 넓음"], missing: ["bad", "수집 누락"], over: ["bad", "로직 오류"] };
  return card("수집 정합성", "수집 누락은 결함이고, 밴드가 넓은 것은 층이 대역으로만 표기되는 데이터의 한계입니다.", table([{ t: "단지", l: 1, v: r => cxName(r.complex_no) }, { t: "거래", l: 1, v: r => TT[r.trade_type] || r.trade_type }, { t: "수집/표시", v: r => `${num(r.collected)}/${num(r.naver_listed)}` }, { t: "상태", l: 1, v: r => h("b", { class: L[r.status]?.[0], title: r.detail }, L[r.status]?.[1] || r.status) }], rs));
}

/* ── 단지 분석 ── */
function pageComplex() {
  if (!CX.includes(S.cx)) S.cx = CX[0];
  const cx = S.cx, pys = pysOf(cx); if (S.pk != null && !pys.includes(S.pk)) S.pk = null;
  const ok = u => S.pk == null || u.py === S.pk, me = only(cx, ok), info = (STATUS?.complexes || []).find(c => String(c.no) === cx);
  const hh = +(info?.households || (/([\d,]+)세대/.exec(info?.note || "") || [])[1]?.replace(",", "")) || null;
  const a = sel(LI, "A1", me), b = sel(LI, "B1", me), T = tts(), J = pys.map(p => { const g = t => sorted(at(LI, t).filter(u => u.cx === cx && u.py === p).map(u => u.p)), a = g("A1"), b = g("B1"); return { p, s: median(a), j: median(b), na: a.length, nb: b.length, ...jeonse(cx, p) }; }), j = S.pk != null ? J.find(x => x.p === S.pk) : null;
  const f = flow(LI, "A1", me), color = cxColor(cx), one = pts => [{ name: cxName(cx), color, pts }];
  const dong = [...Map.groupBy(T.flatMap(t => sel(LI, t, me)), u => u.dong)].sort((x, y) => y[1].length - x[1].length);
  const top = T.flatMap(t => sel(LI, t, me)).filter(u => u.vs != null).sort((x, y) => x.vs - y.vs).slice(0, 8);
  return [
    h("div", { class: "row", style: { marginBottom: "16px" }, role: "group", "aria-label": "단지 선택" }, CX.map(c => h("button", { class: "chip", type: "button", "aria-pressed": String(c === cx), onclick: () => { S.pk = null; location.hash = "#/complex/" + c; } }, sw(c), " ", cxName(c)))),
    h("section", { class: "card" }, h("header", {}, h("h2", {}, cxName(cx)), h("span", { class: "meta" }, [info?.note, !info && "조사 대상에서 제외됨"].filter(Boolean).join(" · ")), h("a", { class: "btn", href: `https://fin.land.naver.com/complexes/${cx}`, target: "_blank", rel: "noopener noreferrer" }, "네이버에서 보기")),
      h("div", { class: "row", style: { marginTop: "12px" }, role: "group", "aria-label": "평형 선택" }, [null, ...pys].map(p => h("button", { class: "chip", type: "button", "aria-pressed": String(p === S.pk), onclick: () => { S.pk = p; render(); } }, p == null ? "전체 평형" : p + "평")))),
    ...bulkNote(bulks([cx], T)),
    h("div", { class: "tiles" },
      tile("매매 물건", bandTxt(band(a)), hh && S.pk == null && a.length ? `${num(hh)}세대의 ${pct(a.length / hh)}` : `신규 ${f.neu.length} · 소멸 ${f.gone.length}`),
      tile("중위 매매 호가", eok(rnd(median(a.map(u => u.p)))), a.length ? `최저 ${eok(sorted(a.map(u => u.p))[0])}` : ""),
      tile("중위 전세 호가", eok(rnd(median(b.map(u => u.p)))), `전세 물건 ${bandTxt(band(b))}`),
      tile("전세가율", j?.ratio ? pct(j.ratio, 0) : "—", S.pk == null ? "평형을 고르면 나옵니다" : j?.ratio ? "호가 기준" : "매매·전세 각 3건 이상 필요"),
      tile("매매·전세 차이", j?.gap ? eok(rnd(j.gap)) : "—", "중위 호가끼리 뺀 값")),
    card("호가 추이", "조사일마다 그때 나와 있던 물건의 중위 호가와 사분위 구간입니다. " + (S.pk == null ? "평형이 섞여 있으니 평형을 골라 읽으세요." : ""), facets((n, tt) => lineChart(n, one(quartPts(cx, tt, ok, "p")), { fmt: eok, tip: p => `${eok(rnd(p.y))} (${eok(rnd(p.lo))}~${eok(rnd(p.hi))}, ${p.n}건)` }))),
    h("div", { class: "grid2" },
      card("물량 추이", "음영은 하한과 상한 사이, 선은 그 가운데 값입니다.", facets((n, tt) => lineChart(n, one(volPts(cx, tt, ok)), { zero: true, H: 220, tip: p => bandTxt(p) + "건" }))),
      card("신규와 소멸", "위가 신규, 아래가 소멸입니다. 막대 폭은 실제 조사 간격, 높이는 7일당 건수입니다.", facets((n, tt) => { const r = flowRows(tt, [cx], ok); flowChart(n, r); const e = enterNote(r); e && n.append(e); })),
      card("평형별 매매와 전세", "중위 호가와 괄호 안 물건 수입니다. 전세가율은 양쪽 모두 3건 이상일 때만 냅니다. 행을 누르면 그 평형만 봅니다.", table([{ t: "평형", l: 1, v: r => r.p + "평" }, { t: "매매", v: r => r.na ? `${eok(rnd(r.s))} (${r.na})` : "—" }, { t: "전세", v: r => r.nb ? `${eok(rnd(r.j))} (${r.nb})` : "—" }, { t: "전세가율", v: r => pct(r.ratio, 0) }, { t: "차이", v: r => eok(rnd(r.gap)) }], J, { go: r => { S.pk = r.p; render(); } })),
      card("중위 대비 낮은 호가", "같은 평형 중위와 비교합니다.", top.length ? h("ul", { class: "list" }, top.map(u => unitItem(u, [h("b", {}, eok(u.p)), h("div", { class: tone(u.vs) }, pct(u.vs))]))) : emptyList("비교할 물건이 부족합니다.")),
      card("동별 물건", null, table([{ t: "동", l: 1, v: r => r[0] + "동" }, { t: "물건", v: r => r[1].length }, { t: "최저", v: r => eok(sorted(r[1].map(u => u.p))[0]) }, { t: "최고", v: r => eok(sorted(r[1].map(u => u.p)).at(-1)) }], S.tt === "both" ? [] : dong), S.tt === "both" && emptyList("매매와 전세 가격은 섞지 않습니다. 위에서 하나를 고르세요.")))];
}
const rnd = v => v == null ? v : Math.round(v / 100) * 100;

/* ── 시장 추이 ── */
const pageTrends = () => [
  ...bulkNote(bulks(vis(), tts())),
  card("동일 물건 호가지수", "첫 조사를 100으로 두고, 두 조사에 연달아 나온 같은 물건의 평균 호가 변동만 이어 붙입니다. 매물 구성이 바뀌는 효과가 없어 호가 방향을 가장 깨끗하게 보여줍니다. 새로 나온 매물의 가격 수준은 담지 않습니다.", facets((n, tt) => lineChart(n, cxSeries(cx => idxPts(cx, tt, shown)), { fmt: v => v.toFixed(1), H: 300, tip: p => `${p.y.toFixed(2)} (비교 ${p.n}건)` }))),
  card("물량 추이", "세로 막대는 하한과 상한 사이, 선은 가운데 값입니다. 조사하지 않은 날은 0이 아니라 빈칸입니다.", facets((n, tt) => lineChart(n, cxSeries(cx => volPts(cx, tt, shown)), { zero: true, H: 300, tip: p => bandTxt(p) + "건" }))),
  card("신규와 소멸", "위가 신규, 아래 옅은 막대가 소멸입니다. 막대 폭은 실제 조사 간격이고 높이는 7일당 건수라서, 간격이 달라도 높이끼리 비교할 수 있습니다. 3일이 안 되는 간격은 이웃 구간에 합칩니다. 실제 건수는 막대에 마우스를 올리면 나옵니다.", facets((n, tt) => { const r = flowRows(tt, vis(), shown); flowChart(n, r); const e = enterNote(r); e && n.append(e); })),
  card("호가 인하율", "이어진 물건 중 호가를 내린 비율을 7일 기준으로 환산한 값입니다. 3일이 안 되는 간격은 이웃 구간에 합칩니다. 물량보다 먼저 움직이는 매도 압력 지표로 봅니다. 10건 미만이면 그리지 않습니다.", facets((n, tt) => lineChart(n, cxSeries(cx => cutPts(cx, tt, shown)), { zero: true, fmt: v => pct(v, 0), tip: p => `7일당 ${pct(p.y)} (${dayN(p.days)}간 ${p.down}/${p.n}건)` }))),
  card("평당 호가", "공급면적 3.3㎡당 중위 호가(만원)입니다. 평형 구성이 바뀌면 값도 바뀌니 평형을 고정하고 읽으세요.", facets((n, tt) => lineChart(n, cxSeries(cx => quartPts(cx, tt, shown, "ppy").map(p => p && { y: p.y, n: p.n })), { H: 300, tip: p => `${num(p.y)}만 (${p.n}건)` })))];

/* ── 실거래 ── */
const gapTxt = g => g ? h("span", { class: tone(Math.round(g.v * 100)), title: `비교한 물건 ${g.n}/${g.all}건` }, signed(g.v * 100, x => x.toFixed(0)) + "%") : "—";
const mon = v => v >= 10 ? num(v) : v.toFixed(1), leftTxt = p => !p?.left ? "—" : mon(p.left.lo) === mon(p.left.hi) ? mon(p.left.lo) + "개월" : `${mon(p.left.lo)}–${mon(p.left.hi)}개월`;
const askOf = (cx, okPy) => at(LI, "A1").filter(u => u.cx === cx && okPy(u.py));
const GAP_HELP = "호가 괴리율은 물건마다 같은 평형의 최근 1년 실거래 중 최신 5건 중위가와 비교한 값의 중위입니다(3건 미만인 평형은 제외). 비교된 물건이 30%보다 적으면 표시하지 않습니다.";
function pageTrades() {
  if (TAT == null) return [emptyList("실거래 데이터가 없습니다. 터미널에서 python3 scripts/collect_trades.py --months 36 을 실행하세요.")];
  if (!CX.includes(S.cx)) S.cx = CX[0];
  const cx = S.cx, all = tradesOf(cx), pys = [...new Set([...all.map(t => t.py), ...askOf(cx, () => true).map(u => u.py)].filter(Boolean))].sort((a, b) => a - b);
  if (S.pk != null && !pys.includes(S.pk)) S.pk = null;
  const py = S.pk, okPy = p => py == null || p === py, ts = tradesOf(cx, py), us = askOf(cx, okPy), valid = ts.filter(t => !t.off), color = cxColor(cx);
  const ref = py == null ? null : refPrice(cx, py), g = askGap(us), pc = pace(cx, okPy, us), last = valid.find(t => !t.direct), key = py == null ? "ppy" : "p", fmt = py == null ? v => num(v) + "만" : eok;
  const ask = quartPts(cx, "A1", u => okPy(u.py), key), inSpan = ts.filter(t => monthKey(t.t) > monthKey(TAT) - S.span), off = inSpan.filter(t => t.off).length;
  const cmp = CX.map(c => { const u = askOf(c, () => true), v = tradesOf(c).filter(t => !t.off); return { cx: c, y: v.filter(t => TAT - t.t <= 365 * DAY).length, pc: pace(c, () => true, u), g: askGap(u), last: v.find(t => !t.direct) }; });
  const span = h("div", { class: "seg", role: "group", "aria-label": "기간" }, [[12, "1년"], [24, "2년"], [36, "3년"]].map(([n, l]) => h("button", { type: "button", "aria-pressed": String(S.span === n), onclick: () => { S.span = n; render(); } }, l)));
  const price = card(py == null ? "실거래와 호가 (평당가)" : `실거래와 호가 (${py}평)`, "점은 계약일의 실거래, 회색 선과 음영은 조사일마다 나와 있던 매물의 중위 호가와 사분위 구간입니다. " + (py == null ? "평형이 섞여 있어 공급면적 3.3㎡당 가격으로 그립니다. 평형을 고르면 실제 가격으로 바뀝니다." : ""),
    h("div", { class: "key" }, h("span", {}, h("i", { class: "sw", style: { background: color, borderRadius: "50%" } }), "실거래"), h("span", {}, h("i", { class: "sw", style: { border: `2px solid ${color}`, borderRadius: "50%" } }), "직거래"), h("span", {}, h("b", { class: "mut" }, "×"), "해제된 거래"), h("span", {}, h("i", { class: "sw", style: { background: "var(--ink2)", height: "3px" } }), "중위 호가")),
    plot(n => tradeChart(n, ts, ask, { months: S.span, key, fmt, color })));
  price.querySelector("header").append(span);
  return [
    h("div", { class: "row", style: { marginBottom: "12px" }, role: "group", "aria-label": "단지 선택" }, CX.map(c => h("button", { class: "chip", type: "button", "aria-pressed": String(c === cx), onclick: () => { S.pk = null; location.hash = "#/trades/" + c; } }, sw(c), " ", cxName(c)))),
    h("div", { class: "row", style: { marginBottom: "16px" }, role: "group", "aria-label": "평형 선택" }, [null, ...pys].map(p => h("button", { class: "chip", type: "button", "aria-pressed": String(p === py), onclick: () => { S.pk = p; render(); } }, p == null ? "전체 평형" : p + "평"))),
    ...bulkNote(bulks([cx], ["A1"], PERIODS.slice(-1))),
    !all.length && h("div", { class: "note warn" }, `${cxName(cx)}의 실거래가 없습니다. config/trade_areas.json의 단지 대응표에 이 단지가 있는지 확인하세요.`),
    h("div", { class: "tiles" },
      tile("최근 실거래", last ? eok(last.p) : "—", last ? [last.d, py == null && last.py && last.py + "평", tFloor(last)].filter(Boolean).join(" · ") : "거래 없음"),
      tile("시세 기준", ref ? eok(rnd(ref.p)) : "—", py == null ? "평형을 고르면 나옵니다" : ref ? `${ref.from}~${ref.to} ${ref.n}건 중위` : "최근 1년 거래 3건 미만"),
      tile("호가 괴리율", g ? signed(g.v * 100, x => x.toFixed(1)) + "%" : "—", g ? `물건 ${g.all}건 중 ${g.n}건 비교` : "비교할 거래나 물건 부족", g && tone(g.v)),
      tile("월평균 거래", pc.m.toFixed(1) + "건", `${ym(pc.from)}~${ym(pc.to)} ${pc.n}건`),
      tile("소진 개월수", leftTxt(pc), pc.left ? `매물 ${bandTxt(band(us))}건 ÷ 월평균 거래` : us.length ? "6개월 거래 3건 미만" : "매물 없음")),
    price,
    card("월별 거래량", `계약월 기준이고 해제된 거래${off ? ` ${off}건은` : "는"} 뺐습니다. 신고 기한이 계약 후 30일이라 옅은 막대(집계 중)는 더 늘 수 있습니다.`, plot(n => tradeVolume(n, ts, { months: S.span, color }))),
    card("단지 비교", GAP_HELP + " 소진 개월수는 지금 매물을 신고가 끝난 최근 6개월의 월평균 거래로 나눈 값입니다. 모든 평형을 합쳤고, 행을 누르면 그 단지를 봅니다.", table([
      { t: "단지", l: 1, v: r => [sw(r.cx), cxName(r.cx)] }, { t: "최근 1년 거래", v: r => r.y + "건" }, { t: "월평균 (6개월)", v: r => r.pc.m.toFixed(1) + "건" }, { t: "소진 개월수", v: r => leftTxt(r.pc) }, { t: "호가 괴리율", v: r => gapTxt(r.g) },
      { t: "최근 실거래", v: r => r.last ? `${eok(r.last.p)} (${[r.last.py && r.last.py + "평", r.last.d].filter(Boolean).join(", ")})` : "—" }], cmp, { go: r => { S.pk = null; location.hash = "#/trades/" + r.cx; } })),
    card("거래 내역", `${num(ts.length)}건 · 국토교통부 실거래가, ${D.trades.at.slice(0, 10)} 수집. 동은 등기가 끝난 거래만 공개됩니다.`, ts.length ? table([
      { t: "계약일", l: 1, v: t => t.d }, { t: "평형", v: t => t.py ? t.py + "평" : "—" }, { t: "전용", v: t => t.ex + "㎡" }, { t: "동·층", v: tFloor }, { t: "실거래가", v: t => t.off ? h("s", { class: "mut" }, eok(t.p)) : h("b", {}, eok(t.p)) }, { t: "평당", v: t => t.ppy ? num(t.ppy) + "만" : "—" },
      { t: "상태", l: 1, v: t => [t.off && h("span", { class: "tag", style: { color: "var(--warn)" } }, "해제 " + (t.offd || "")), t.direct && h("span", { class: "tag" }, "직거래"), !t.off && t.reg && h("span", { class: "mut" }, "등기 " + t.reg)].filter(Boolean) }], ts, { tall: ts.length > 12 }) : emptyList("거래가 없습니다."))].filter(Boolean);
}

/* ── 매물 구조 ── */
function pageStructure() {
  const per = (fn, min) => tts().map(tt => h("div", { class: "facet" }, S.tt === "both" && h("h3", {}, TT[tt]), h("div", { class: "panels" }, vis().map(cx => { const us = sel(LI, tt, only(cx)).filter(u => u.p && u.expo); return us.length >= min && h("div", {}, h("h3", {}, sw(cx), ` ${cxName(cx)} ${us.length}건`), plot(n => fn(n, us, cxColor(cx)))); }))));
  const B = [["7일 이내", 7], ["8~30일", 30], ["31~60일", 60], ["61~90일", 90], ["90일 초과", 1e9]];
  const dom = tts().flatMap(tt => vis().map(cx => ({ cx, tt, us: sel(LI, tt, only(cx)).filter(u => u.expo) }))).filter(r => r.us.length).map(r => { const age = r.us.map(u => { const f = BYUID.get(u.uid)?.[0] || u; return Math.max(0, Math.floor((SN[LI].t - Math.min(Date.parse(u.expo), Date.parse(f.expo || u.expo), SN[f.i].t)) / DAY)); }); let p = -1; return { ...r, med: median(age), n: B.map(([, m]) => { const k = age.filter(a => a > p && a <= m).length; p = m; return k; }) }; });
  const jr = vis().flatMap(cx => pysOf(cx).map(p => ({ cx, p, ...jeonse(cx, p) })).filter(r => r.ratio)).sort((a, b) => b.ratio - a.ratio);
  return [
    card("호가 분포", "옅은 막대는 중복을 포함한 원시 매물, 진한 막대는 중복을 묶은 물건입니다.", per(hist, 2)),
    card("등록일과 호가", "점 하나가 물건 하나입니다. 지금 살아 있는 매물만 보이므로 과거로 갈수록 실제보다 적습니다. 물량 증감은 시장 추이에서 읽으세요.", per(dots, 1)),
    h("div", { class: "grid2" },
      card("전세가율 순위", "중위 전세 호가 ÷ 중위 매매 호가입니다. 필터와 상관없이 모든 평형을 봅니다.", jr.length ? table([{ t: "단지", l: 1, v: r => [sw(r.cx), cxName(r.cx)] }, { t: "평형", v: r => r.p + "평" }, { t: "전세가율", v: r => h("b", {}, pct(r.ratio, 0)) }, { t: "매매", v: r => eok(rnd(r.s)) }, { t: "전세", v: r => eok(rnd(r.j)) }, { t: "차이", v: r => eok(rnd(r.gap)) }], jr) : emptyList("양쪽 모두 3건 이상인 평형이 없습니다.")),
      card("매물 체류기간", "조사에서 처음 관측된 날(또는 그때의 등록일)부터 센 날수입니다. 네이버 등록일은 재등록하면 새로 잡혀서 쓰지 않습니다. 조사를 시작하기 전이나 단지를 넣기 전부터 있던 물건은 실제보다 짧게 나옵니다.", h("div", { class: "key" }, B.map((b, i) => h("span", {}, h("i", { class: "sw", style: { background: `var(--o${i + 1})` } }), b[0]))),
        h("div", { class: "bargrid" }, dom.flatMap(r => [h("span", {}, cxName(r.cx) + (S.tt === "both" ? " " + TT[r.tt] : "")), h("div", { class: "bar", onpointermove: e => tip(e, h("b", {}, cxName(r.cx)), ...B.map((b, i) => tr(`var(--o${i + 1})`, b[0], `${r.n[i]}건`))), onpointerleave: untip }, r.n.map((k, i) => k > 0 && h("i", { style: { flex: String(k), background: `var(--o${i + 1})` } }))), h("span", { class: "mut" }, `중위 ${Math.round(r.med)}일`)]))))];
}

/* ── 매물 목록 ── */
const LCOL = [
  { k: "w", t: "", l: 1, v: r => r.gone ? "" : star(r.u) }, { k: "cx", t: "단지", l: 1, s: r => cxName(r.u.cx), v: r => [sw(r.u.cx), cxName(r.u.cx)] }, { k: "tt", t: "거래", l: 1, s: r => r.u.tt, v: r => TT[r.u.tt] },
  { k: "dong", t: "동", s: r => parseInt(r.u.dong) || 1e9, v: r => r.u.dong }, { k: "py", t: "평형", s: r => r.u.py, v: r => pyLabel(r.u) }, { k: "ty", t: "타입", l: 1, s: r => r.u.ty, v: r => r.u.ty || "—" }, { k: "fi", t: "층", s: r => r.u.fb, v: r => r.u.fi || r.u.fb },
  { k: "p", t: "호가", s: r => r.u.p, v: r => h("b", {}, eok(r.u.p)) }, { k: "d", t: "변동", s: r => r.d, v: r => r.gone ? h("span", { class: "tag" }, "소멸") : r.neu ? h("span", { class: "tag hot" }, "신규") : r.d ? h("span", { class: tone(r.d) }, signed(r.d, eok)) : "—" },
  { k: "vs", t: "중위 대비", s: r => r.u.vs, v: r => r.gone || r.u.vs == null ? "—" : h("span", { class: tone(Math.round(r.u.vs * 100)) }, pct(r.u.vs, 0)) }, { k: "ppy", t: "평당", s: r => r.u.ppy, v: r => r.u.ppy ? num(r.u.ppy) : "—" },
  { k: "n", t: "매물", s: r => r.u.n, v: r => r.u.n }, { k: "expo", t: "등록일", s: r => r.u.expo, v: r => r.u.expo || "—" }, { k: "desc", t: "설명", l: 1, cls: "desc", v: r => r.u.d }];
function listRows() {
  const out = []; for (const tt of tts()) { const f = flow(LI, tt), del = new Map(f.kept.map(x => [x.u, x.d])), neu = new Set(f.neu); for (const u of sel(LI, tt)) out.push({ u, d: del.get(u), neu: neu.has(u) }); for (const u of f.gone) out.push({ u, gone: true }); } return out;
}
const CHIPS = [["all", "전체", r => !r.gone], ["new", "신규", r => r.neu], ["down", "호가 인하", r => r.d < 0], ["up", "호가 인상", r => r.d > 0], ["cheap", "저가 후보", r => !r.gone && r.u.cheap], ["watch", "관심", r => !r.gone && WATCH.has(r.u.uid)], ["gone", "소멸", r => r.gone]];
function filtered(all) {
  const q = S.q.trim().toLowerCase(), f = CHIPS.find(c => c[0] === S.chip)[2], c = LCOL.find(x => x.k === S.sort.key), d = S.sort.dir;
  return all.filter(r => f(r) && (!q || [cxName(r.u.cx), r.u.dong + "동", r.u.ty, r.u.d, ...r.u.rt].join(" ").toLowerCase().includes(q))).sort((a, b) => { const x = c.s(a), y = c.s(b); return x == null ? (y == null ? 0 : 1) : y == null ? -1 : (typeof x === "string" ? x.localeCompare(y, "ko") : x - y) * d; });
}
function pageListings() {
  const all = listRows(), box = h("div"), inp = h("input", { class: "text search", type: "search", placeholder: "동, 타입, 설명, 중개사 검색", "aria-label": "매물 검색", value: S.q });
  const draw = () => { const rs = filtered(all); box.replaceChildren(h("p", { class: "sub" }, `${num(rs.length)}건 · 행을 누르면 호가 이력이 열립니다.`), rs.length ? table(LCOL, rs.slice(0, S.limit), { tall: 1, sort: S.sort, onSort: c => { S.sort = { key: c.k, dir: S.sort.key === c.k ? -S.sort.dir : 1 }; draw(); }, go: r => openUnit(r.u) }) : emptyList("조건에 맞는 물건이 없습니다."), rs.length > S.limit ? h("button", { class: "btn", type: "button", onclick: () => { S.limit += 300; draw(); } }, `더 보기 (${num(rs.length - S.limit)}건 남음)`) : ""); };
  inp.addEventListener("input", () => { S.q = inp.value; draw(); }); draw();
  return [h("section", { class: "card" }, h("div", { class: "row", style: { marginBottom: "10px" } }, CHIPS.map(c => h("button", { class: "chip", type: "button", "aria-pressed": String(S.chip === c[0]), onclick: e => { S.chip = c[0]; for (const b of e.currentTarget.parentNode.querySelectorAll(".chip")) b.setAttribute("aria-pressed", String(b === e.currentTarget)); draw(); } }, c[1], h("b", {}, all.filter(c[2]).length))), inp, h("button", { class: "btn", type: "button", onclick: () => csv(filtered(all)) }, "CSV 저장")), box)];
}
function csv(rs) {
  // 설명·상호는 남이 쓴 글이다. =,+,-,@로 시작하면 엑셀이 수식으로 실행하므로 막는다.
  const q = v => { let s = String(v ?? ""); if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replaceAll('"', '""')}"`; };
  const L = [["단지", "거래", "동", "평형", "타입", "층", "방향", "호가(만원)", "변동(만원)", "상태", "평당(만원)", "매물수", "등록일", "중개사", "설명", "매물번호"], ...rs.map(({ u, d, neu, gone }) => [cxName(u.cx), TT[u.tt], u.dong, u.py, u.ty, u.fi, u.dir, u.p, d, gone ? "소멸" : neu ? "신규" : "유지", u.ppy && Math.round(u.ppy), u.n, u.expo, u.rt.join(", "), u.d, u.arts.join(" ")])];
  const a = h("a", { href: URL.createObjectURL(new Blob(["\ufeff" + L.map(r => r.map(q).join(",")).join("\r\n")], { type: "text/csv" })), download: `매물_${SN[LI].day}.csv` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ── 물건 상세 ── */
let lastFocus = null;
function openUnit(u) {
  untip(); lastFocus = document.activeElement;
  const H = u.uid ? BYUID.get(u.uid) : [u], m = new Map(H.map(x => [x.i, x])), first = H.find(x => x.p), dif = first && u.p ? u.p - first.p : 0;
  const DIR = { SS: "남", EE: "동", WW: "서", NN: "북", ES: "남동", SE: "남동", WS: "남서", SW: "남서", EN: "북동", NE: "북동", WN: "북서", NW: "북서" };
  $("drawer-title").replaceChildren(h("h2", {}, uName(u)), h("span", { class: "meta" }, `${TT[u.tt]} · ${pyLabel(u)} · 타입 ${u.ty || "—"}`));
  const c = h("div"), kv = (k, v) => [h("dt", {}, k), h("dd", {}, v)];
  $("drawer-body").replaceChildren(
    h("div", { class: "row" }, h("span", { class: "big" }, eok(u.p)), dif !== 0 && h("span", { class: tone(dif) }, `첫 관측보다 ${signed(dif, eok)}`), u.i < LI && h("span", { class: "tag" }, `${SN[u.i].day} 조사까지 관측`)),
    h("h3", {}, "호가 이력"), c,
    h("h3", {}, "물건 정보"), h("dl", { class: "kv" }, kv("층", u.fi || "—"), kv("방향", DIR[u.dir] || u.dir || "—"), kv("면적", `공급 ${u.sup ?? "?"}㎡ · 전용 ${u.ex ?? "?"}㎡`), kv("평당 호가", u.ppy ? num(u.ppy) + "만원" : "—"), kv("중위 대비", u.vs == null ? "비교 대상 부족" : pct(u.vs)), kv("묶인 호가", u.pmin === u.pmax ? eok(u.p) : `${eok(u.pmin)}~${eok(u.pmax)}`), kv("최초 등록", u.expo || "—"), kv("최근 확인", u.conf || "—"), kv("관측", `${H.length}회 (${SN[H[0].i].day}부터)`)),
    u.d && h("h3", {}, "설명"), u.d && h("p", {}, u.d),
    h("h3", {}, `중개사 ${u.rt.length}곳`), h("p", { class: "mut" }, u.rt.join(", ") || "—"),
    h("h3", {}, `네이버 매물 ${u.arts.length}건`), h("div", { class: "row" }, u.arts.slice(0, 30).map(no => h("a", { href: `https://fin.land.naver.com/articles/${no}`, target: "_blank", rel: "noopener noreferrer" }, no))));
  $("drawer").hidden = $("scrim").hidden = false; $("drawer-close").focus();
  lineChart(c, [{ name: "호가", color: cxColor(u.cx), pts: SN.map((_, i) => m.get(i)?.p ? { y: m.get(i).p } : null) }], { fmt: eok, H: 190 });
}
function closeUnit() { if ($("drawer").hidden) return; $("drawer").hidden = $("scrim").hidden = true; untip(); lastFocus?.focus?.(); }
