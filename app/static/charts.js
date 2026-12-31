"use strict";
/* SVG 차트. 색은 단지를 따라가고, 글자는 항상 글자색을 쓴다. */
function sv(tag, a, ...kids) { const n = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in a) if (a[k] != null) n.setAttribute(k, a[k]); n.append(...kids.flat().filter(Boolean)); return n; }
const txt = (x, y, s, a = {}) => sv("text", { x, y, fill: "var(--muted)", "font-size": 11, "text-anchor": "middle", ...a }, String(s));
function tip(ev, ...kids) {
  const t = $("tip"); t.replaceChildren(...kids); t.classList.add("on");
  const r = t.getBoundingClientRect(); let x = ev.clientX + 14, y = ev.clientY - r.height - 12;
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14; if (y < 8) y = ev.clientY + 16;
  t.style.left = Math.max(4, x) + "px"; t.style.top = y + "px";
}
const untip = () => $("tip").classList.remove("on");
const tr = (color, name, val) => h("div", { class: "r" }, color && h("i", { class: "sw", style: { background: color } }), h("span", {}, name), h("b", {}, val));
function ticks(lo, hi, n = 4) {
  if (!(hi > lo)) { const p = Math.abs(lo) * .05 || 1; lo -= p; hi += p; }
  const raw = (hi - lo) / n, m = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map(k => k * m).find(k => k >= raw * .999);
  const a = Math.floor(lo / st) * st, out = []; for (let v = a; v < hi + st * .999; v += st) out.push(+v.toFixed(8)); return out;
}
const wide = host => Math.max(260, host.clientWidth || 800);
const md = s => +s.slice(5, 7) + "/" + +s.slice(8, 10);

/* 조사일 축은 회차가 아니라 실제 시각에 비례한다. 모든 추이 차트가 이 두 함수를 함께 쓴다. */
function dateX(W, L, R) { const t0 = SN[0].t, t1 = SN[LI].t; return i => t1 === t0 ? (L + W - R) / 2 : L + 6 + (SN[i].t - t0) / (t1 - t0) * (W - L - R - 12); }
function dateAxis(s, X, H, B) {               // 눈금은 조사마다, 날짜 글자는 겹치지 않는 것만
  let last = Infinity;
  for (let i = LI; i >= 0; i--) {
    s.append(sv("line", { x1: X(i), x2: X(i), y1: H - B, y2: H - B + 4, stroke: "var(--axis)" }));
    if (last - X(i) > 46) { s.append(txt(X(i), H - 6, md(SN[i].day))); last = X(i); }
  }
}

/* 조사일 축 선 차트. 안 훑은 조사일(null)은 0이 아니라 결측이라 선을 끊는다.
   series: [{name,color,pts:[{y,lo?,hi?,n?}|null]}] — pts[i]는 조사일 i.
   null = 결측(선을 끊는다), undefined = 구간 비교에서 건너뛴 조사(선을 잇는다) */
function lineChart(host, series, o = {}) {
  series = series.filter(s => s.pts.some(Boolean));
  if (!series.length) return host.append(h("div", { class: "empty" }, o.empty || "선택한 범위에 그릴 값이 없습니다."));
  const W = wide(host), H = o.H || 270, multi = series.length > 1, L = 54, R = multi ? 118 : 18, T = 10, B = 24, fmt = o.fmt || num;
  const vals = series.flatMap(s => s.pts.filter(Boolean).flatMap(p => [p.lo ?? p.y, p.hi ?? p.y, p.y]));
  const yt = ticks(o.zero ? 0 : Math.min(...vals), Math.max(...vals)), y0 = yt[0], y1 = yt.at(-1);
  const X = dateX(W, L, R), Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const s = sv("svg", { class: "ch", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": o.label || "추이 차트" });
  for (const v of yt) s.append(sv("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "var(--grid)" }), txt(L - 8, Y(v) + 4, fmt(v), { "text-anchor": "end" }));
  dateAxis(s, X, H, B);
  const used = SN.map((_, i) => i).filter(i => series.some(g => g.pts[i] !== undefined));
  for (const g of series) {
    if (g.pts.some(p => p && p.hi != null)) {
      if (!multi) {
        for (const run of runs(g.pts)) s.append(sv("path", { fill: g.color, opacity: .15, d: "M" + run.map(i => `${X(i)},${Y(g.pts[i].hi)}`).join("L") + "L" + run.toReversed().map(i => `${X(i)},${Y(g.pts[i].lo)}`).join("L") + "Z" }));
      } else g.pts.forEach((p, i) => p && s.append(sv("line", { x1: X(i), x2: X(i), y1: Y(p.lo), y2: Y(p.hi), stroke: g.color, "stroke-width": 3, opacity: .28 })));
    }
    for (const run of runs(g.pts)) {
      if (run.length > 1) s.append(sv("path", { fill: "none", stroke: g.color, "stroke-width": 2, "stroke-linejoin": "round", d: "M" + run.map(i => `${X(i)},${Y(g.pts[i].y)}`).join("L") }));
      const e = run.at(-1); s.append(sv("circle", { cx: X(e), cy: Y(g.pts[e].y), r: 4, fill: g.color, stroke: "var(--surface)", "stroke-width": 2 }));
    }
  }
  if (multi) {
    const ls = series.map(g => { const i = g.pts.findLastIndex(Boolean); return { g, y: Y(g.pts[i].y) }; }).sort((a, b) => a.y - b.y);
    for (let k = 1; k < ls.length; k++) ls[k].y = Math.max(ls[k].y, ls[k - 1].y + 14);
    const over = ls.at(-1).y - (H - B); if (over > 0) { ls.at(-1).y -= over; for (let k = ls.length - 2; k >= 0; k--) ls[k].y = Math.min(ls[k].y, ls[k + 1].y - 14); }
    for (const l of ls) s.append(sv("rect", { x: W - R + 6, y: l.y - 4, width: 8, height: 8, rx: 2, fill: l.g.color }), txt(W - R + 18, l.y + 4, l.g.name.length > 9 ? l.g.name.slice(0, 8) + "…" : l.g.name, { "text-anchor": "start", fill: "var(--ink2)" }));
  }
  const cr = sv("line", { y1: T, y2: H - B, stroke: "var(--axis)", visibility: "hidden" }), hit = sv("rect", { x: L, y: 0, width: W - L - R, height: H, fill: "transparent" });
  hit.addEventListener("pointermove", ev => {
    const b = s.getBoundingClientRect(), px = (ev.clientX - b.left) * W / b.width; const i = used.reduce((a, j) => Math.abs(X(j) - px) < Math.abs(X(a) - px) ? j : a);
    cr.setAttribute("x1", X(i)); cr.setAttribute("x2", X(i)); cr.setAttribute("visibility", "visible");
    tip(ev, h("b", {}, SN[i].at.slice(0, 16).replace("T", " ")), ...series.toSorted((a, b) => (b.pts[i]?.y ?? -1e9) - (a.pts[i]?.y ?? -1e9)).map(g => { const p = g.pts[i]; return tr(g.color, g.name, p ? (o.tip ? o.tip(p) : fmt(p.y)) : "값 없음"); }));
  });
  hit.addEventListener("pointerleave", () => { cr.setAttribute("visibility", "hidden"); untip(); });
  s.append(cr, hit); host.append(s);
}
function runs(pts) { const out = []; let r = []; pts.forEach((p, i) => { if (p) r.push(i); else if (p !== undefined && r.length) { out.push(r); r = []; } }); if (r.length) out.push(r); return out; }

/* 신규(위)·소멸(아래) 누적 막대. rows = [{j,i,days,r:[{cx,neu,gone,enter}]}]
   막대 폭은 실제 구간(j 조사 ~ i 조사), 높이는 7일당 건수라서 넓이가 실제 건수에 비례한다. */
function flowChart(host, rows) {
  const W = wide(host), H = 250, L = 54, R = 18, T = 10, B = 24;
  if (!rows.length) return host.append(h("div", { class: "empty" }, "비교할 만큼(3일 이상) 떨어진 조사가 없습니다."));
  const sum = (p, k) => perWeek(p.r.reduce((a, x) => a + x[k], 0), p.days), yt = ticks(-Math.max(1, ...rows.map(p => sum(p, "gone"))), Math.max(1, ...rows.map(p => sum(p, "neu"))));
  const X = dateX(W, L, R), Y = v => T + (yt.at(-1) - v) / (yt.at(-1) - yt[0]) * (H - T - B);
  const s = sv("svg", { class: "ch", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "구간별 신규와 소멸 (7일당)" });
  for (const v of yt) s.append(sv("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: v ? "var(--grid)" : "var(--axis)" }), txt(L - 8, Y(v) + 4, num(Math.abs(v)), { "text-anchor": "end" }));
  dateAxis(s, X, H, B);
  for (const p of rows) {
    const x0 = X(p.j), w = X(p.i) - x0, box = { x: x0 + 1, width: Math.max(1, w - 2) }; let a = 0, b = 0, na = 0, nb = 0;
    for (const x of p.r) {
      const u = perWeek(x.neu, p.days), d = perWeek(x.gone, p.days); na += x.neu; nb += x.gone;
      if (u) { s.append(sv("rect", { ...box, y: Y(a + u), height: Math.max(1, Y(a) - Y(a + u) - 1), fill: cxColor(x.cx) })); a += u; }
      if (d) { s.append(sv("rect", { ...box, y: Y(-b) + 1, height: Math.max(1, Y(-b - d) - Y(-b) - 1), fill: cxColor(x.cx), opacity: .5 })); b += d; }
    }
    const bk = p.r.flatMap(x => x.bulk || []);
    if (bk.length) s.append(txt(x0 + w / 2, T + 10, "⚠", { fill: "var(--warn)", "font-size": 14 }));
    const hit = sv("rect", { x: x0, width: w, y: 0, height: H, fill: "transparent" });
    hit.addEventListener("pointermove", e => tip(e, h("b", {}, `${SN[p.j].day} → ${SN[p.i].day} (${dayN(p.days)})`), tr(null, "실제 건수", `신규 ${na} · 소멸 ${nb} · 순 ${signed(na - nb)}`), tr(null, "7일당", `신규 ${num(a)} · 소멸 ${num(b)}`),
      ...p.r.filter(x => x.neu || x.gone || x.enter).map(x => tr(cxColor(x.cx), cxName(x.cx), x.enter ? `편입 ${x.enter}` : `+${x.neu} −${x.gone}`)),
      ...bk.map(b => tr(null, `⚠ ${cxName(b.cx)}`, `중개사 ${b.z.length}곳 ${BULK_NAME[b.dir]}`))));
    hit.addEventListener("pointerleave", untip); s.append(hit);
  }
  host.append(s);
}
function dots(host, us, color) {
  const W = wide(host), H = 200, L = 46, R = 8, T = 8, B = 22, xs = us.map(u => Date.parse(u.expo)), hi = SN[LI].t, lo = Math.min(...xs, hi - 30 * DAY);
  const ps = us.map(u => u.p), yt = ticks(Math.min(...ps), Math.max(...ps)), X = t => L + (t - lo) / (hi - lo) * (W - L - R), Y = v => T + (yt.at(-1) - v) / (yt.at(-1) - yt[0]) * (H - T - B);
  const s = sv("svg", { class: "ch", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "등록일별 호가" });
  for (const v of yt) s.append(sv("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "var(--grid)" }), txt(L - 6, Y(v) + 4, eok(v), { "text-anchor": "end" }));
  for (const f of [0, .5, 1]) s.append(txt(X(lo + (hi - lo) * f), H - 5, md(new Date(lo + (hi - lo) * f).toISOString()), { "text-anchor": ["start", "middle", "end"][f * 2] }));
  us.forEach((u, i) => {
    const c = sv("circle", { cx: X(xs[i]), cy: Y(u.p), r: 4, fill: color, "fill-opacity": .7, stroke: "var(--surface)", style: "cursor:pointer" });
    c.addEventListener("pointermove", e => tip(e, h("b", {}, uName(u)), tr(null, "호가", eok(u.p)), tr(null, "등록일", u.expo), tr(null, "평형", pyLabel(u))));
    c.addEventListener("pointerleave", untip); c.addEventListener("click", () => openUnit(u)); s.append(c);
  });
  host.append(s);
}
function hist(host, us, color) {
  const ps = us.map(u => u.p), e = ticks(Math.min(...ps), Math.max(...ps) + 1, 9), st = e[1] - e[0], bins = e.slice(0, -1).map(a => { const x = us.filter(u => u.p >= a && u.p < a + st); return { a, n: x.length, raw: x.reduce((q, u) => q + u.n, 0) }; });
  const W = wide(host), H = 180, L = 34, R = 8, T = 8, B = 22, yt = ticks(0, Math.max(...bins.map(b => b.raw)), 3), w = (W - L - R) / bins.length, Y = v => T + (1 - v / yt.at(-1)) * (H - T - B);
  const s = sv("svg", { class: "ch", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "호가 구간별 매물 수" });
  for (const v of yt) s.append(sv("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "var(--grid)" }), txt(L - 6, Y(v) + 4, num(v), { "text-anchor": "end" }));
  const ev = Math.ceil(44 / w);
  bins.forEach((b, i) => {
    const x = L + i * w + 1, bw = Math.min(w - 2, 34); s.append(sv("rect", { x, width: bw, y: Y(b.raw), height: Y(0) - Y(b.raw), fill: color, opacity: .3 }), sv("rect", { x, width: bw, y: Y(b.n), height: Y(0) - Y(b.n), fill: color }));
    if (i % ev === 0) s.append(txt(x, H - 5, eok(b.a), { "text-anchor": "start" }));
    const q = sv("rect", { x, width: w, y: 0, height: H, fill: "transparent" }); q.addEventListener("pointermove", ev2 => tip(ev2, h("b", {}, `${eok(b.a)}~${eok(b.a + st)}`), tr(null, "물건", b.n + "건"), tr(null, "원시 매물", b.raw + "건"))); q.addEventListener("pointerleave", untip); s.append(q);
  });
  host.append(s);
}
/* vals[k]의 시각이 ts[k]다. 여기서도 가로 간격은 실제 날짜를 따른다. */
function spark(vals, ts, color) {
  const v = vals.filter(x => x != null); if (v.length < 2) return h("span", { class: "mut" }, "—");
  const lo = Math.min(...v), hi = Math.max(...v), P = vals.map((x, i) => x == null ? null : [3 + (ts[i] - ts[0]) / (ts.at(-1) - ts[0]) * 84, 21 - (hi > lo ? (x - lo) / (hi - lo) : .5) * 18]);
  return sv("svg", { width: 90, height: 24, "aria-hidden": "true", style: "vertical-align:middle" }, runs(P).map(r => sv("path", { d: "M" + r.map(i => P[i].join()).join("L"), fill: "none", stroke: color, "stroke-width": 2 })), sv("circle", { cx: P.findLast(Boolean)[0], cy: P.findLast(Boolean)[1], r: 2.5, fill: color }));
}

/* ── 실거래 차트: 가로축은 계약일. 두 차트가 같은 축을 써서 위아래로 맞춰 읽는다. ── */
function monthX(W, L, R, months) {
  const k1 = monthKey(TAT) + 1, k0 = k1 - months, t0 = monthAt(k0), t1 = monthAt(k1);
  return { k0, k1, t0, t1, X: t => L + (t - t0) / (t1 - t0) * (W - L - R) };
}
const ym = k => `${Math.floor(k / 12)}.${String(k % 12 + 1).padStart(2, "0")}`;
function monthAxis(s, m, H) {
  const w = m.X(monthAt(m.k0 + 1)) - m.X(m.t0), step = [1, 2, 3, 6, 12].find(n => n * w >= 52) || 12;
  for (let k = m.k0; k < m.k1; k++) if ((k - m.k0) % step === 0) s.append(txt(m.X(monthAt(k)) + w / 2, H - 6, ym(k)));
}
/* 점 = 실거래, 선과 음영 = 조사일별 중위 호가와 사분위. ask: [{y,lo,hi,n}|null] — ask[i]는 조사일 i */
function tradeChart(host, ts, ask, o) {
  const W = wide(host), H = 300, L = 60, R = 14, T = 10, B = 24, m = monthX(W, L, R, o.months), key = o.key, fmt = o.fmt;
  ts = ts.filter(t => t[key] != null && t.t >= m.t0); const line = ask.map((p, i) => p && SN[i].t >= m.t0 ? p : null);
  const vals = [...ts.map(t => t[key]), ...line.filter(Boolean).flatMap(p => [p.lo, p.hi])];
  if (!vals.length) return host.append(h("div", { class: "empty" }, "이 기간에 실거래와 호가가 없습니다."));
  const yt = ticks(Math.min(...vals), Math.max(...vals)), Y = v => T + (yt.at(-1) - v) / (yt.at(-1) - yt[0]) * (H - T - B), X = m.X;
  const s = sv("svg", { class: "ch", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "계약일별 실거래가와 조사일별 중위 호가" });
  for (const v of yt) s.append(sv("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "var(--grid)" }), txt(L - 8, Y(v) + 4, fmt(v), { "text-anchor": "end" }));
  monthAxis(s, m, H);
  for (const run of runs(line)) {
    const x = i => X(SN[i].t);
    s.append(sv("path", { fill: "var(--ink2)", opacity: .14, d: "M" + run.map(i => `${x(i)},${Y(line[i].hi)}`).join("L") + "L" + run.toReversed().map(i => `${x(i)},${Y(line[i].lo)}`).join("L") + "Z" }),
      sv("path", { fill: "none", stroke: "var(--ink2)", "stroke-width": 2, "stroke-linejoin": "round", d: "M" + run.map(i => `${x(i)},${Y(line[i].y)}`).join("L") }));
  }
  line.forEach((p, i) => { if (!p) return; const c = sv("circle", { cx: X(SN[i].t), cy: Y(p.y), r: 7, fill: "transparent" });
    c.addEventListener("pointermove", e => tip(e, h("b", {}, SN[i].day + " 조사"), tr("var(--ink2)", "중위 호가", fmt(p.y)), tr(null, "사분위", `${fmt(p.lo)}~${fmt(p.hi)}`), tr(null, "물건", p.n + "건"))); c.addEventListener("pointerleave", untip); s.append(c); });
  for (const t of ts.toReversed()) {
    const x = X(t.t), y = Y(t[key]), mark = t.off ? sv("path", { d: `M${x - 3.5},${y - 3.5}l7,7m0,-7l-7,7`, stroke: "var(--muted)", "stroke-width": 1.6, "pointer-events": "none" })
      : sv("circle", { cx: x, cy: y, r: 4, fill: t.direct ? "var(--surface)" : o.color, "fill-opacity": t.direct ? 1 : .75, stroke: t.direct ? o.color : "var(--surface)", "stroke-width": t.direct ? 1.8 : 1, "pointer-events": "none" });
    const hit = sv("circle", { cx: x, cy: y, r: 8, fill: "transparent" });
    hit.addEventListener("pointermove", e => tip(e, h("b", {}, `${t.d} 계약${t.off ? " (해제)" : ""}`), tr(null, "실거래가", eok(t.p)), tr(null, "평형", t.py ? t.py + "평" : "미상"), tr(null, "층", tFloor(t)), t.ppy && tr(null, "평당", num(t.ppy) + "만"), t.direct && tr(null, "방식", "직거래")));
    hit.addEventListener("pointerleave", untip); s.append(mark, hit);
  }
  host.append(s);
}
const tFloor = t => (t.dong ? /(\d+)\D*$/.exec(t.dong)?.[1] + "동 " : "") + (t.fl ? t.fl + "층" : "층 미상");
function tradeVolume(host, ts, o) {
  const W = wide(host), H = 180, L = 60, R = 14, T = 16, B = 24, m = monthX(W, L, R, o.months), ks = Array.from({ length: m.k1 - m.k0 }, (_, i) => m.k0 + i);
  const n = new Map(ks.map(k => [k, { ok: 0, off: 0 }])); for (const t of ts) { const c = n.get(monthKey(t.t)); if (c) t.off ? c.off++ : c.ok++; }
  const yt = ticks(0, Math.max(4, ...[...n.values()].map(c => c.ok)), 3), Y = v => T + (1 - v / yt.at(-1)) * (H - T - B);
  const s = sv("svg", { class: "ch", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "계약월별 실거래 건수" });
  for (const v of yt) s.append(sv("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "var(--grid)" }), txt(L - 8, Y(v) + 4, num(v), { "text-anchor": "end" }));
  monthAxis(s, m, H);
  for (const k of ks) {
    const c = n.get(k), x = m.X(monthAt(k)), w = m.X(monthAt(k + 1)) - x, bw = Math.min(w - 2, 40), done = monthDone(k), y = Y(c.ok);
    if (c.ok) s.append(sv("rect", { x: x + (w - bw) / 2, width: bw, y, height: Y(0) - y, fill: o.color, "fill-opacity": done ? 1 : .3, stroke: done ? null : o.color, "stroke-dasharray": done ? null : "3 2" }));
    if (!done && w >= 40) s.append(txt(x + w / 2, y - 5, "집계 중"));
    const hit = sv("rect", { x, width: w, y: 0, height: H, fill: "transparent" });
    hit.addEventListener("pointermove", e => tip(e, h("b", {}, ym(k)), tr(o.color, "거래", c.ok + "건"), c.off > 0 && tr(null, "해제(제외)", c.off + "건"), !done && h("div", { class: "mut" }, "신고 기한이 남아 더 늘 수 있습니다")));
    hit.addEventListener("pointerleave", untip); s.append(hit);
  }
  host.append(s);
}
