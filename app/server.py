#!/usr/bin/env python3
"""매물 모니터 데스크톱 앱 — 로컬 서버.

Claude 없이 PC에서 조사를 돌리고 대시보드를 본다. 표준 라이브러리만 쓴다.

  python3 app/server.py            서버만 띄운다 (http://127.0.0.1:8765)
  python3 app/server.py --open     이미 떠 있으면 창만 열고, 아니면 띄운 뒤 창을 연다
                                   (바탕화면 바로가기가 이것을 부른다)

설계 메모:
  - 127.0.0.1에만 묶는다. 조사 버튼은 네이버에 실제 요청을 보내므로 다른 기기나
    웹페이지가 누를 수 없어야 한다: 상태를 바꾸는 요청은 서버가 시작할 때 만든
    토큰(X-NM-Token)과 Host 헤더를 확인한다 (CSRF·DNS rebinding 차단).
  - 조사는 사용자가 버튼을 누를 때만 돈다. 예약 실행은 없다(CLAUDE.md — 2026-08-29 폐기).
  - 창이 닫히고 IDLE_EXIT 동안 아무 요청이 없으면 스스로 종료한다. 그래야 WSL이
    백그라운드에서 메모리를 붙잡고 있지 않는다. 조사 중에는 종료하지 않는다.
  - 대시보드 데이터는 build_dashboard.build()를 그대로 쓴다. 매칭·평형 판정을
    여기서 다시 계산하지 않는다 — 판정의 출처는 파이프라인 하나여야 한다.
"""
import gzip, http.server, json, os, re, secrets, shutil, socket, subprocess, sys
import threading, time, urllib.parse, urllib.request
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
STATIC = os.path.join(HERE, "static")
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import build_dashboard          # noqa: E402
import drop_snapshot            # noqa: E402
import supplement               # noqa: E402

HOST, PORT = "127.0.0.1", int(os.environ.get("NM_PORT", "8765"))
DB = os.path.join(ROOT, "data", "monitor.db")
CONFIG = os.path.join(ROOT, "config", "complexes.json")
WATCH = os.path.join(ROOT, "data", "watchlist.json")
IDLE_EXIT = 25 * 60            # 초
TOKEN = secrets.token_urlsafe(24)
ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}

_last_seen = time.time()
_cache = {"key": None, "gz": None, "raw": None}
_cache_lock = threading.Lock()


# ── 조사 실행 ─────────────────────────────────────────────────────
class Survey:
    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None
        self.lines = []
        self.started = None
        self.finished = None
        self.exit = None
        self.mode = None

    @property
    def running(self):
        return self.proc is not None and self.exit is None

    def log(self, s):
        for ln in str(s).splitlines() or [""]:
            self.lines.append(ln)

    def start(self, replace=False, note="", add=None):
        """add=단지번호면 그 단지만 최신 조사에 보강한다. 아니면 전체 조사."""
        with self.lock:
            if self.running:
                raise RuntimeError("이미 조사가 진행 중입니다.")
            self.lines, self.exit, self.finished = [], None, None
            self.started = datetime.now().isoformat(timespec="seconds")
            self.mode = "add" if add else ("replace" if replace else "new")
            self.proc = True        # running 표시 — 실제 Popen은 스레드에서
        threading.Thread(target=self._run, args=(replace, note, add), daemon=True).start()

    def _run(self, replace, note, add):
        try:
            run_all = [sys.executable, "-u", os.path.join(ROOT, "run_all.py")]
            if note:
                run_all += ["--note", note]
            if add:
                code = self._exec([sys.executable, "-u",
                                   os.path.join(ROOT, "scripts", "supplement.py"), str(int(add))])
            elif replace and latest_snapshot():
                code = self._replace(run_all)
            else:
                code = self._exec(run_all)
            self.exit = code
        except SystemExit as e:           # drop_snapshot이 안전 조건으로 멈춘 경우
            self.log(f"❌ {e}")
            self.exit = 3
        except Exception as e:
            self.log(f"❌ {type(e).__name__}: {e}")
            self.exit = 4
        finally:
            self.finished = datetime.now().isoformat(timespec="seconds")
            if self.exit is None:
                self.exit = 5

    def _exec(self, cmd):
        env = dict(os.environ, PYTHONUNBUFFERED="1", PYTHONIOENCODING="utf-8")
        p = subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             env=env, text=True, encoding="utf-8", errors="replace", bufsize=1)
        self.proc = p
        for ln in p.stdout:
            self.lines.append(ln.rstrip("\n"))
        return p.wait()

    def _replace(self, run_all):
        """최근 조사 대체. 새 수집이 끝까지 성공한 뒤에만 옛 조사를 지운다 —
        먼저 지우면 수집이 막혔을 때 다시 받을 수 없는 조사일을 잃는다."""
        self.log("[1/8] 매물 수집 (네이버) — 성공하면 최근 조사를 대체합니다")
        code = self._exec([sys.executable, "-u", os.path.join(ROOT, "collect_naver.py")])
        if code:
            self.log("수집에 실패해 최근 조사는 그대로 두었습니다.")
            return code
        folder = next((m.group(1) for ln in reversed(self.lines)
                       if (m := re.search(r"수집 완료 → (.+)$", ln))), None)
        if not folder or not os.path.isdir(folder):
            raise RuntimeError("수집 폴더를 찾지 못해 최근 조사를 그대로 두었습니다")
        drop_snapshot.drop(latest_snapshot()["id"], log=self.log)
        return self._exec(run_all + ["--dir", folder])

    def state(self, since=0):
        return {"running": self.running, "mode": self.mode, "started": self.started,
                "finished": self.finished, "exit": self.exit,
                "total": len(self.lines), "lines": self.lines[since:]}


SURVEY = Survey()


# ── 데이터 ────────────────────────────────────────────────────────
def latest_snapshot():
    import sqlite3
    if not os.path.exists(DB):
        return None
    con = sqlite3.connect(DB)
    try:
        r = con.execute("SELECT snapshot_id, collected_at FROM snapshots "
                        "ORDER BY snapshot_id DESC LIMIT 1").fetchone()
    finally:
        con.close()
    return {"id": r[0], "at": r[1]} if r else None


def data_payload(accept_gzip):
    """build_dashboard.build() 결과. DB가 바뀔 때만 다시 만든다(수 초 걸린다)."""
    # WAL 모드라 커밋이 본 파일이 아니라 -wal에 먼저 쌓인다. 둘 다 봐야 바뀐 것을 안다.
    # 조사 도중에 구우면 절반만 연결된 데이터가 나가므로 그동안은 직전 결과를 준다.
    if SURVEY.running and _cache["raw"]:
        return _cache["gz"] if accept_gzip else _cache["raw"]
    key = tuple((os.path.getmtime(p), os.path.getsize(p)) if os.path.exists(p) else 0
                for p in (DB, DB + "-wal"))
    with _cache_lock:
        if _cache["key"] != key:
            raw = json.dumps(build_dashboard.build(), ensure_ascii=False,
                             separators=(",", ":")).encode("utf-8")
            _cache.update(key=key, raw=raw, gz=gzip.compress(raw, 5))
        return _cache["gz"] if accept_gzip else _cache["raw"]


def read_config():
    with open(CONFIG, encoding="utf-8") as f:
        return json.load(f)


def write_config(cfg):
    tmp = CONFIG + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, CONFIG)


# ── 단지 찾기: 번호 / 단지 URL / 지도 URL(layer 압축 파라미터) ─────────
_LZ_KEY = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$"


def lz_decompress_uri(s):
    """lz-string decompressFromEncodedURIComponent. 네이버 지도 URL의 layer 값이 이 형식이다."""
    s = s.replace(" ", "+")
    n, reset = len(s), 32
    get = lambda i: _LZ_KEY.index(s[i]) if i < n else 0
    d = {0: 0, 1: 1, 2: 2}
    enlarge, dsize, nbits, out = 4, 4, 3, []
    st = {"val": get(0), "pos": reset, "idx": 1}

    def bits(k):
        r, p = 0, 1
        while p != (1 << k):
            res = st["val"] & st["pos"]
            st["pos"] >>= 1
            if st["pos"] == 0:
                st["pos"] = reset
                st["val"] = get(st["idx"])
                st["idx"] += 1
            r |= (1 if res > 0 else 0) * p
            p <<= 1
        return r

    t = bits(2)
    if t == 0:
        c = chr(bits(8))
    elif t == 1:
        c = chr(bits(16))
    else:
        return ""
    d[3] = c
    w = c
    out.append(c)
    while True:
        if st["idx"] > n + 1:
            return "".join(out)
        c = bits(nbits)
        if c == 0:
            d[dsize] = chr(bits(8)); dsize += 1; c = dsize - 1; enlarge -= 1
        elif c == 1:
            d[dsize] = chr(bits(16)); dsize += 1; c = dsize - 1; enlarge -= 1
        elif c == 2:
            return "".join(out)
        if enlarge == 0:
            enlarge = 1 << nbits; nbits += 1
        if c in d:
            entry = d[c]
        elif c == dsize:
            entry = w + w[0]
        else:
            return "".join(out)
        out.append(entry)
        d[dsize] = w + entry[0]; dsize += 1; enlarge -= 1
        w = entry
        if enlarge == 0:
            enlarge = 1 << nbits; nbits += 1


def parse_complex_input(text):
    text = (text or "").strip()
    if re.fullmatch(r"\d{1,9}", text):
        return int(text)
    m = re.search(r"/complex(?:es|/info)/(\d+)", text)
    if m:
        return int(m.group(1))
    q = urllib.parse.urlparse(text).query
    layer = urllib.parse.parse_qs(q).get("layer", [None])[0]
    if layer:
        try:
            for item in json.loads(lz_decompress_uri(layer)):
                cid = (item.get("params") or {}).get("complexId")
                if cid:
                    return int(cid)
        except Exception:
            pass
    m = re.search(r"complexId\D{1,6}(\d+)", text)
    if m:
        return int(m.group(1))
    raise ValueError("단지번호를 찾지 못했습니다. 지도에서 단지를 연 상태의 주소나 번호를 넣어 주세요.")


def register_complex(no, name, address=None, households=None):
    """조사 전에도 DB에 단지를 올려 대시보드에 '조사 대기'로 보이게 한다.
    added_at이 여기서 정해지므로 색 슬롯도 이때 고정된다."""
    import sqlite3
    con = sqlite3.connect(DB, timeout=10)
    try:
        with con:
            con.execute("INSERT INTO complexes(complex_no, name, address, total_households) "
                        "VALUES (?,?,?,?) ON CONFLICT(complex_no) DO UPDATE SET "
                        "address=COALESCE(excluded.address, address), "
                        "total_households=COALESCE(excluded.total_households, total_households)",
                        (str(no), name, str(address)[:120] if address else None,
                         int(households) if households else None))
    finally:
        con.close()


def verify_complex(no):
    """fin.land 단지 페이지를 한 번 열어 이름·주소·세대수를 확인한다 (요청 1회)."""
    import collect_naver as cn
    cn.open_session()
    time.sleep(cn.DELAY_SEC)
    _, url, body = cn.http_get(f"https://fin.land.naver.com/complexes/{no}")
    t = body.replace('\\"', '"')
    title = (re.findall(r"<title>(.*?)</title>", body) or [""])[0]
    name = re.search(r'"result":\{"name":"([^"]+)","type":"(A\d\d|B\d\d|C\d\d)"', t)
    addr = re.search(r'"address":\{[^}]*?"city":"([^"]*)","division":"([^"]*)"(?:,"sector":"([^"]*)")?', t)
    hh = re.search(r'"totalHouseholdNumber":(\d+)', t)
    ap = re.search(r'"useApprovalDate":"(\d{4})(\d{2})?', t)
    if not name:
        raise ValueError(f"단지 정보를 읽지 못했습니다 (번호 {no}). 번호가 맞는지 확인해 주세요.")
    out = {"no": int(no), "name": name.group(1), "title": title.split(" 시세")[0]}
    if addr:
        out["address"] = " ".join(x for x in addr.groups() if x)
    if hh:
        out["households"] = int(hh.group(1))
    if ap:
        out["year"] = int(ap.group(1))
    return out


# ── HTTP ──────────────────────────────────────────────────────────
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
        ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json"}


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "NaverMonitor/1"

    def log_message(self, fmt, *args):     # 조용히
        pass

    # helpers
    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        try:
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass                        # 창을 닫거나 새로고침해 받을 쪽이 사라졌다

    def _host_ok(self):
        return self.headers.get("Host", "") in ALLOWED_HOSTS

    def _json_body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 1_000_000:
            raise ValueError("요청이 너무 큽니다")
        return json.loads(self.rfile.read(n) or b"{}")

    def _guard(self):
        if not self._host_ok() or self.headers.get("X-NM-Token") != TOKEN:
            self._send(403, {"error": "forbidden"})
            return False
        return True

    # GET
    def do_GET(self):
        global _last_seen
        _last_seen = time.time()
        if not self._host_ok():
            return self._send(403, {"error": "forbidden"})
        path = urllib.parse.urlparse(self.path).path
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        try:
            if path in ("/", "/index.html"):
                with open(os.path.join(STATIC, "index.html"), encoding="utf-8") as f:
                    html = f.read()
                html = html.replace("__NM_TOKEN__", TOKEN)
                return self._send(200, html, MIME[".html"], {
                    "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                                               "img-src 'self' data:; frame-ancestors 'none'"})
            if path.startswith("/static/"):
                rel = os.path.normpath(path[len("/static/"):])
                full = os.path.join(STATIC, rel)
                if rel.startswith("..") or not os.path.isfile(full):
                    return self._send(404, {"error": "not found"})
                with open(full, "rb") as f:
                    return self._send(200, f.read(), MIME.get(os.path.splitext(full)[1], "application/octet-stream"))
            if path == "/api/ping":
                return self._send(200, {"ok": True, "app": "naver-monitor"})
            if path == "/api/data":
                gz = "gzip" in (self.headers.get("Accept-Encoding") or "")
                body = data_payload(gz)
                return self._send(200, body, "application/json; charset=utf-8",
                                  {"Content-Encoding": "gzip"} if gz else None)
            if path == "/api/status":
                cfg = read_config()
                return self._send(200, {
                    "latest": latest_snapshot(), "survey": SURVEY.state(len(SURVEY.lines)),
                    "complexes": cfg.get("complexes", []),
                    "backupRoot": _backup_root(), "now": datetime.now().isoformat(timespec="seconds")})
            if path == "/api/survey":
                since = int((qs.get("since") or ["0"])[0])
                return self._send(200, SURVEY.state(since))
            if path == "/api/watchlist":
                return self._send(200, _read_watch())
            return self._send(404, {"error": "not found"})
        except Exception as e:
            return self._send(500, {"error": f"{type(e).__name__}: {e}"})

    # POST
    def do_POST(self):
        global _last_seen
        _last_seen = time.time()
        if not self._guard():
            return
        path = urllib.parse.urlparse(self.path).path
        try:
            body = self._json_body()
            if path == "/api/survey":
                SURVEY.start(replace=bool(body.get("replace")), note=str(body.get("note") or "")[:80])
                return self._send(200, SURVEY.state())
            if path == "/api/supplement":
                no = int(body["no"])
                why = supplement.check(no)[2]
                if why:
                    raise ValueError(why)
                SURVEY.start(add=no)
                return self._send(200, SURVEY.state())
            if path == "/api/complexes/lookup":
                no = parse_complex_input(body.get("input"))
                info = verify_complex(no)
                known = {int(c["no"]) for c in read_config().get("complexes", []) if c.get("no")}
                info["already"] = no in known
                info["supplementBlocked"] = supplement.check(no)[2]
                return self._send(200, info)
            if path == "/api/complexes/add":
                if SURVEY.running:
                    raise RuntimeError("조사 중에는 단지를 바꿀 수 없습니다.")
                no, name = int(body["no"]), str(body["name"]).strip()
                if not name:
                    raise ValueError("단지명이 비었습니다")
                cfg = read_config()
                cs = cfg.setdefault("complexes", [])
                for c in cs:
                    if int(c.get("no") or 0) == no:
                        c.pop("disabled", None)
                        break
                else:
                    # 설정은 이름이 키다(collect_naver.load_complexes). 동명 단지가 덮어쓰지 않게 한다.
                    if any(c["name"] == name for c in cs):
                        name = f"{name}({no})"
                    cs.append({"name": name, "no": no, "note": str(body.get("note") or "")[:120],
                               "added": datetime.now().strftime("%Y-%m-%d")})
                write_config(cfg)
                register_complex(no, name, body.get("address"), body.get("households"))
                return self._send(200, {"ok": True, "complexes": cs})
            if path == "/api/complexes/remove":
                if SURVEY.running:
                    raise RuntimeError("조사 중에는 단지를 바꿀 수 없습니다.")
                no = int(body["no"])
                cfg = read_config()
                before = len(cfg.get("complexes", []))
                cfg["complexes"] = [c for c in cfg.get("complexes", []) if int(c.get("no") or 0) != no]
                if len(cfg["complexes"]) == before:
                    raise ValueError("목록에 없는 단지입니다")
                if not cfg["complexes"]:
                    raise ValueError("마지막 단지는 뺄 수 없습니다")
                write_config(cfg)
                return self._send(200, {"ok": True, "complexes": cfg["complexes"]})
            if path == "/api/watchlist":
                items = body.get("items")
                if not isinstance(items, list):
                    raise ValueError("items 배열이 필요합니다")
                _write_watch({"items": [str(x)[:40] for x in items][:500]})
                return self._send(200, _read_watch())
            if path == "/api/shutdown":
                if SURVEY.running:
                    raise RuntimeError("조사 중에는 종료할 수 없습니다.")
                self._send(200, {"ok": True})
                threading.Timer(0.3, lambda: os._exit(0)).start()
                return
            return self._send(404, {"error": "not found"})
        except (ValueError, KeyError, RuntimeError) as e:
            return self._send(400, {"error": str(e)})
        except Exception as e:
            return self._send(500, {"error": f"{type(e).__name__}: {e}"})


def _read_watch():
    try:
        with open(WATCH, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"items": []}


def _write_watch(obj):
    tmp = WATCH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, WATCH)


def _backup_root():
    try:
        import backup
        return backup.backup_root()
    except Exception:
        return None


# ── 창 열기 ───────────────────────────────────────────────────────
BROWSERS = [
    "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
]


def open_window(url):
    """주소창 없는 앱 창(--app)으로 연다. Edge/Chrome이 없으면 기본 브라우저."""
    for b in BROWSERS:
        if os.path.exists(b):
            try:
                subprocess.Popen([b, f"--app={url}", "--window-size=1520,980"],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                 start_new_session=True)
                return
            except OSError:
                continue
    if shutil.which("explorer.exe"):
        subprocess.Popen(["explorer.exe", url])
        return
    import webbrowser
    webbrowser.open(url)


def already_running():
    try:
        with urllib.request.urlopen(f"http://{HOST}:{PORT}/api/ping", timeout=1.5) as r:
            return json.load(r).get("app") == "naver-monitor"
    except Exception:
        return False


def watchdog():
    while True:
        time.sleep(30)
        if not SURVEY.running and time.time() - _last_seen > IDLE_EXIT:
            os._exit(0)


def main(argv):
    want_open = "--open" in argv
    url = f"http://localhost:{PORT}/"
    if already_running():
        if want_open:
            open_window(url)
        print(f"이미 실행 중: {url}")
        return 0
    try:
        srv = http.server.ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError as e:
        print(f"포트 {PORT}를 열 수 없습니다: {e}", file=sys.stderr)
        return 1
    srv.daemon_threads = True
    threading.Thread(target=watchdog, daemon=True).start()
    # 첫 화면이 빨리 뜨도록 데이터를 미리 굽는다
    threading.Thread(target=lambda: data_payload(True), daemon=True).start()
    print(f"매물 모니터 실행: {url}  (창을 닫고 {IDLE_EXIT // 60}분 지나면 자동 종료)")
    if want_open:
        threading.Timer(0.4, open_window, args=(url,)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
