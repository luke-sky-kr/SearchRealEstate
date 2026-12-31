"use strict";
/* 화면 전환, 필터, 조사 실행, 단지 관리 */
const PAGES = { overview: ["개요", pageOverview, 1], complex: ["단지 분석", pageComplex], trends: ["시장 추이", pageTrends, 1], trades: ["실거래", pageTrades], structure: ["매물 구조", pageStructure, 1], listings: ["매물 목록", pageListings, 1], survey: ["조사", pageSurvey], settings: ["단지 관리", pageSettings] };
let page = "overview", job = { running: false, total: 0 }, lines = [], polling = false, replaceMode = null, added = null;

function render() {
  if (!D) return;
  const [title, fn, scoped] = PAGES[page]; untip();
  $("page-title").textContent = title; document.title = `${title} · 매물 모니터`;
  $("meta").textContent = LI >= 0 ? `최근 조사 ${SN[LI].at.slice(0, 16).replace("T", " ")} · 누적 ${SN.length}회` : "아직 조사 기록이 없습니다";
  $("rail-last").textContent = LI >= 0 ? `최근 조사 ${ago(SN[LI].t)}` : "";
  for (const a of document.querySelectorAll("#nav a")) { a.classList.toggle("on", a.dataset.page === page); a.dataset.page === page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); }
  $("survey-cta").hidden = page === "survey"; $("tt").hidden = !scoped && page !== "complex"; $("filter-toggle").hidden = $("cxbar").hidden = !scoped;
  $("filters").hidden = !scoped || !S.filters; $("filter-toggle").classList.toggle("on", S.filters); $("filter-toggle").setAttribute("aria-expanded", String(S.filters));
  for (const b of $("tt").children) b.setAttribute("aria-pressed", String(b.dataset.tt === S.tt));
  for (const b of $("quick").children) b.setAttribute("aria-pressed", String(b.dataset.q === S.mode));
  if (scoped) { renderCx(); if (S.filters) renderTree(); }
  drawLater.length = 0;
  let out;
  if (LI < 0 && page !== "settings" && page !== "survey") out = [emptyList("조사 화면에서 첫 조사를 실행하세요.")];
  else if (scoped && !tts().some(t => sel(LI, t).length) && page !== "listings") out = [emptyList("선택한 물건이 없습니다. 위의 단지나 필터에서 볼 대상을 고르세요.")];
  else out = fn();
  $("main").replaceChildren(...out.filter(Boolean));
  for (const f of drawLater.splice(0)) f();
}
function ago(t) { const d = Math.floor((Date.now() - t) / DAY); return d <= 0 ? "오늘" : d + "일 전"; }
const pending = () => (STATUS?.complexes || []).filter(c => LI < 0 || !covered(LI, String(c.no)));
function renderCx() {
  $("cxbar").replaceChildren(...CX.map(cx => { const on = !S.hidden.has(cx), n = tts().flatMap(t => at(LI, t)).filter(u => u.cx === cx && S.sel.has(u.lk)).length; return h("button", { type: "button", "aria-pressed": String(on), title: on ? "누르면 숨깁니다" : "누르면 표시합니다", onclick: () => { on ? S.hidden.add(cx) : S.hidden.delete(cx); save(); render(); } }, sw(cx), cxName(cx), h("span", { class: "n" }, n)); }),
    ...pending().filter(c => !CX.includes(String(c.no))).map(c => h("button", { class: "pending", type: "button", onclick: () => { location.hash = "#/settings"; } }, c.name, h("span", { class: "n" }, "조사 대기"))));
}

/* ── 필터 트리: 단지 ▸ 동 ▸ 평형 ▸ 타입 ▸ 층 ── */
function renderTree() {
  const n = tts().reduce((a, t) => a + sel(LI, t).length, 0); $("selsum").textContent = `선택한 물건 ${num(n)}건`;
  const root = new Map(), FO = { "저층": 0, "중층": 1, "고층": 2 };
  for (const [k, v] of LEAVES) {
    let m = root;
    for (const [key, label, ord] of [[v.cx, cxName(v.cx), CX.indexOf(v.cx)], [v.dong, v.dong + "동", parseInt(v.dong) || 1e9], [v.py, `${v.py}평`, v.py], [v.ty, `${v.ty || "타입 미상"} · 공급 ${v.sup ?? "?"}㎡`, v.sup || 0], [v.fb, v.fb, FO[v.fb] ?? 9]]) {
      if (!m.has(key)) m.set(key, { label, ord, kids: new Map(), leaves: [], n: 0 }); const x = m.get(key); x.leaves.push(k); x.n += v.n; m = x.kids;
    }
  }
  const lvl = (m, path) => h("ul", {}, [...m].sort((a, b) => a[1].ord - b[1].ord).map(([key, x]) => {
    const id = path + "/" + key, on = x.leaves.filter(k => S.sel.has(k)).length, open = S.open.has(id);
    const cb = h("input", { type: "checkbox", onchange: () => { for (const k of x.leaves) cb.checked ? S.sel.add(k) : S.sel.delete(k); S.mode = "custom"; save(); render(); } }); cb.checked = on === x.leaves.length; cb.indeterminate = on > 0 && !cb.checked;
    return h("li", {}, h("div", { class: "node" + (x.n ? "" : " zero"), title: x.n ? null : "지금은 매물이 없고 과거 조사에만 있습니다" }, x.kids.size ? h("button", { class: "twist", type: "button", "aria-expanded": String(open), "aria-label": x.label + " 펼치기", onclick: () => { open ? S.open.delete(id) : S.open.add(id); renderTree(); } }, open ? "▼" : "▶") : h("span", { class: "twist" }), h("label", {}, cb, h("span", { class: "name" }, x.label), h("span", { class: "n" }, x.n))), open && x.kids.size > 0 && lvl(x.kids, id));
  }));
  $("tree").replaceChildren(lvl(root, ""));
}

/* ── 조사 ── */
const MODE = { new: "전체 조사", replace: "최근 조사 대체", add: "새 단지 보강" };
function progress() {
  let p = 0; for (const l of lines) { const m = /^\[(\d)\/(\d)\]/.exec(l); if (m) p = (m[1] - 1) / m[2]; }
  const got = new Set(lines.filter(l => /^\[수집\]/.test(l))).size, all = job.mode === "add" ? 1 : STATUS?.complexes.length || 1;
  if (p === 0 && got) p = (got - 1) / all * (job.mode === "add" ? .16 : .14); return job.running ? Math.max(.03, p) : job.exit === 0 || job.exit === 1 ? 1 : p;
}
function pageSurvey() {
  const n = STATUS?.complexes.length || 0, recent = LI >= 0 && Date.now() - SN[LI].t < 6 * DAY; if (replaceMode == null) replaceMode = false;
  const opt = (v, t, d) => h("label", { class: "opt" }, (() => { const r = h("input", { type: "radio", name: "mode", onchange: () => { replaceMode = v; } }); r.checked = replaceMode === v; r.disabled = job.running; return r; })(), h("span", {}, t, h("small", {}, d)));
  const hist = SN.map((s, i) => { const u = [...at(i, "A1"), ...at(i, "B1")], f = ["A1", "B1"].map(t => rawFlow(i, t)), k = x => f.reduce((a, y) => a + y[x].length, 0); return { i, s, b: band(u), cx: D.coverage[s.id]?.length || 0, neu: k("neu"), gone: k("gone"), en: k("enter") }; }).reverse();
  return [h("div", { class: "grid2" },
    h("section", { class: "card" }, h("h2", {}, "전체 단지 조사"), h("p", { class: "sub" }, `등록된 ${n}개 단지의 매매·전세 매물을 네이버에서 받아 데이터베이스에 쌓고 대시보드를 갱신합니다.`),
      recent && h("div", {}, h("div", { class: "note warn" }, `${SN[LI].day}에 이미 조사했습니다. 간격이 짧으면 신규와 소멸이 거의 0으로 나옵니다.`), opt(false, "새 조사일로 추가", "지금 시점을 추이에 한 점 더 찍습니다."), opt(true, "최근 조사를 대체", "수집이 끝까지 성공한 뒤에 바꿉니다. 바꾸기 전 DB는 따로 백업합니다.")),
      h("button", { class: "btn primary", type: "button", id: "run-btn", disabled: job.running, onclick: () => startJob("/api/survey", { replace: recent && replaceMode }) }, job.running ? "조사 중…" : "조사 시작")),
    h("section", { class: "card" }, h("header", {}, h("h2", {}, "진행 상황"), h("span", { class: "meta", id: "job-state" })), h("div", { class: "progress" }, h("i", { id: "job-bar" })), h("pre", { class: "console", id: "console", tabindex: 0 }))),
    card("조사 기록", null, table([{ t: "조사일", l: 1, v: r => r.s.at.slice(0, 16).replace("T", " ") }, { t: "간격", v: r => r.i ? dayN((r.s.t - SN[r.i - 1].t) / DAY) : "—" }, { t: "단지", v: r => r.cx }, { t: "물건 수", v: r => bandTxt(r.b) }, { t: "신규", v: r => r.i ? r.neu : "—" }, { t: "소멸", v: r => r.i ? r.gone : "—" }, { t: "순증감", v: r => r.i ? h("span", { class: tone(r.neu - r.gone) }, signed(r.neu - r.gone)) : "—" }, { t: "편입", v: r => r.en || "—" }], hist))].map(x => (drawLater.push(paintJob), x));
}
function paintJob() {
  const s = $("job-state"); if (!s) return;
  s.textContent = job.running ? `${MODE[job.mode] || "조사"} 진행 중` : job.finished ? `${job.exit === 0 ? "완료" : job.exit === 1 ? "완료했지만 확인이 필요합니다" : "실패"} · ${job.finished.slice(11, 16)}` : "대기";
  s.className = "meta " + (!job.finished ? "" : job.exit === 0 ? "ok" : job.exit === 1 ? "warn" : "bad");
  $("job-bar").style.width = progress() * 100 + "%"; const c = $("console"), end = c.scrollHeight - c.scrollTop - c.clientHeight < 40;
  c.textContent = lines.join("\n") || "조사를 시작하면 진행 상황이 여기에 나옵니다."; if (end) c.scrollTop = c.scrollHeight;
}
async function startJob(path, body) {
  added = body.no ? String(body.no) : null;
  try { lines = []; job = await api(path, body); lines = job.lines || []; location.hash = "#/survey"; if (page === "survey") render(); poll(); }
  catch (e) { toast(e.message); }
}
async function poll() {
  if (polling) return; polling = true; $("nav-dot").hidden = false; const cta = $("survey-cta"); cta.textContent = "조사 중…";
  let fail = 0;
  while (true) {
    try { job = await api("/api/survey?since=" + lines.length); lines.push(...job.lines); fail = 0; paintJob(); if (!job.running) break; }
    catch (e) { if (++fail > 5) break; }
    await new Promise(r => setTimeout(r, 900));
  }
  const done = () => { polling = false; $("nav-dot").hidden = true; cta.textContent = "조사 실행"; };
  if (fail) return done();
  const ok = job.exit === 0 || job.exit === 1;
  try { await load(); } catch (e) { toast("새 데이터를 불러오지 못했습니다: " + e.message); }
  done();
  if (ok && job.mode === "add" && page === "survey" && CX.includes(added)) { S.cx = added; S.pk = null; location.hash = "#/complex/" + added; } else render();
  toast(ok ? `${MODE[job.mode]}가 끝나 대시보드를 갱신했습니다.` : "조사가 실패했습니다. 조사 화면의 로그를 확인하세요.");
}

/* ── 단지 관리 ── */
function pageSettings() {
  const pv = h("div"), inp = h("input", { class: "text", placeholder: "단지번호 또는 네이버부동산 주소", "aria-label": "단지번호 또는 주소", autocomplete: "off" });
  const look = h("button", { class: "btn primary", type: "submit" }, "찾기");
  const add = async (c, now, btn) => {
    btn.disabled = true;
    try {
      STATUS.complexes = (await api("/api/complexes/add", { no: c.no, name: c.name, address: c.address, households: c.households, note: [c.address, c.households && `${c.households}세대`, c.year && `${c.year}년`].filter(Boolean).join(", ") })).complexes;
      if (now) return startJob("/api/supplement", { no: c.no });
      await load(); render(); toast(`${c.name}을(를) 추가했습니다. 다음 조사부터 포함됩니다.`);
    } catch (e) { btn.disabled = false; toast(e.message); }
  };
  const form = h("form", { class: "row", onsubmit: async e => {
    e.preventDefault(); if (!inp.value.trim()) return inp.focus(); look.disabled = true; pv.replaceChildren(h("div", { class: "note" }, "네이버에서 단지를 확인하는 중…"));
    try {
      const c = await api("/api/complexes/lookup", { input: inp.value }), why = c.supplementBlocked || (job.running && "다른 조사가 진행 중입니다.");
      pv.replaceChildren(h("div", { class: "note" }, h("b", {}, c.name), h("div", {}, [c.address, c.households && num(c.households) + "세대", c.year && c.year + "년 준공", "단지번호 " + c.no].filter(Boolean).join(" · "))),
        c.already ? h("p", { class: "sub" }, "이미 조사 대상에 있는 단지입니다.") : h("div", {}, why && h("p", { class: "sub" }, why), h("div", { class: "row" }, !why && h("button", { class: "btn primary", type: "button", onclick: ev => add(c, true, ev.currentTarget) }, "추가하고 바로 조사"), h("button", { class: "btn", type: "button", onclick: ev => add(c, false, ev.currentTarget) }, "목록에만 추가"))));
    } catch (err) { pv.replaceChildren(h("div", { class: "note bad" }, err.message)); }
    look.disabled = false;
  } }, h("div", { style: { flex: "1", minWidth: "200px" } }, inp), look);
  const wait = new Set(pending().map(c => c.no));
  return [h("div", { class: "grid2" },
    card("단지 추가", "네이버부동산에서 단지를 연 주소를 붙여 넣거나 단지번호를 입력하세요. ‘바로 조사’는 새 단지만 받아 최신 조사에 합치므로 기존 단지의 추이는 그대로입니다.", form, pv),
    card(`조사 대상 ${STATUS.complexes.length}곳`, "목록에서 빼도 지금까지 모은 데이터는 지우지 않습니다.", h("ul", { class: "list" }, STATUS.complexes.map(c => h("li", {}, sw(String(c.no)), h("div", { class: "g" }, h("b", {}, c.name), wait.has(c.no) && h("span", { class: "tag hot" }, "조사 대기"), h("small", {}, [c.note, "번호 " + c.no].filter(Boolean).join(" · "))),
      wait.has(c.no) && h("button", { class: "btn", type: "button", disabled: job.running, onclick: () => startJob("/api/supplement", { no: c.no }) }, "바로 조사"),
      h("button", { class: "btn ghost", type: "button", disabled: job.running, onclick: async () => { if (!confirm(`${c.name}을(를) 다음 조사부터 뺄까요? 지난 데이터는 남습니다.`)) return; try { STATUS.complexes = (await api("/api/complexes/remove", { no: c.no })).complexes; render(); } catch (e) { toast(e.message); } } }, "빼기")))))),
    card("앱", null, h("dl", { class: "kv" }, h("dt", {}, "백업 위치"), h("dd", {}, STATUS.backupRoot || "찾지 못했습니다. 조사 로그를 확인하세요."), h("dt", {}, "자동 종료"), h("dd", {}, "창을 닫고 25분이 지나면 서버가 스스로 꺼집니다.")), h("div", { class: "row", style: { marginTop: "14px" } }, h("button", { class: "btn", type: "button", onclick: async () => { try { await api("/api/shutdown", {}); offline("앱을 종료했습니다. 창을 닫아도 됩니다."); } catch (e) { toast(e.message); } } }, "지금 종료")))];
}

/* ── 시작 ── */
async function load() {
  const known = LEAVES && new Set(LEAVES.keys()), [d, st, w] = await Promise.all([api("/api/data"), api("/api/status"), api("/api/watchlist")]);
  setData(d); STATUS = st; WATCH = new Set(w.items); known ? extend(known) : restore(); save();
}
function route() { const [, p, a] = location.hash.split("/"); page = PAGES[p] ? p : "overview"; if ((p === "complex" || p === "trades") && a) S.cx = a; closeUnit(); render(); scrollTo(0, 0); }
function theme() { const dark = S.theme ? S.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches; document.documentElement.dataset.theme = dark ? "dark" : "light"; $("theme").textContent = dark ? "밝은 화면" : "어두운 화면"; return dark; }
$("theme").onclick = () => { S.theme = theme() ? "light" : "dark"; theme(); save(); };
$("tt").onclick = e => { const t = e.target.dataset.tt; if (t) { S.tt = t; save(); render(); } };
$("filter-toggle").onclick = () => { S.filters = !S.filters; save(); render(); };
$("quick").onclick = e => { const q = e.target.dataset.q; if (q) { setMode(q); save(); render(); } };
$("drawer-close").onclick = $("scrim").onclick = closeUnit;
addEventListener("keydown", e => { if (e.key === "Escape") closeUnit(); });
addEventListener("hashchange", route);
let rz, lastW = innerWidth; addEventListener("resize", () => { if (innerWidth === lastW) return; lastW = innerWidth; clearTimeout(rz); rz = setTimeout(() => { if (page !== "settings") render(); }, 150); });
setInterval(() => { if (!polling) api("/api/ping").catch(() => {}); }, 60000);   // 창이 열려 있는 동안 서버가 유휴 종료하지 않게
(async () => {
  theme();
  try { await load(); } catch (e) { $("main").replaceChildren(h("div", { class: "note bad" }, "데이터를 불러오지 못했습니다: " + e.message)); return; }
  theme(); route(); const s = await api("/api/survey").catch(() => null); if (s) { job = s; lines = s.lines; if (s.running) poll(); paintJob(); }
})();
