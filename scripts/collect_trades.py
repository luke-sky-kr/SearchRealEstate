#!/usr/bin/env python3
"""국토교통부 아파트 매매 실거래가 오픈API → trades 테이블.

사용:
  python3 scripts/collect_trades.py --set-key      인증키 등록 (입력은 화면에 보이지 않는다)
  python3 scripts/collect_trades.py --probe        1회 호출해 응답 항목만 확인 (DB 안 건드림)
  python3 scripts/collect_trades.py --months 36    최근 36개월 채우기 (첫 실행)
  python3 scripts/collect_trades.py                최근 6개월 다시 받기 (늦은 신고·해제·등기 반영)

인증키는 config/data_go_kr.key (git 제외) 또는 환경변수 DATA_GO_KR_KEY에서 읽는다.
포털의 Encoding 키와 Decoding 키 어느 쪽이든 된다.

- (구, 계약월) 하나를 끝까지 받아 totalCount와 건수가 맞을 때만 그 묶음을 저장한다.
  중간에 실패해도 다시 돌리면 된다 — 같은 거래는 새 행이 아니라 갱신이 된다.
- 응답에서 사라진 거래는 지우지 않는다. 같은 (구, 계약월)의 다른 행보다
  last_seen_at이 오래된 행이 그것이다.
"""
import argparse, getpass, json, os, re, sqlite3, sys, time
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, "data", "monitor.db")
KEY_FILE = os.path.join(ROOT, "config", "data_go_kr.key")
AREAS = os.path.join(ROOT, "config", "trade_areas.json")
KST = ZoneInfo("Asia/Seoul")
BASE = "https://apis.data.go.kr/1613000/"
API = BASE + "RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev"
PAGE = 1000
DELAY = 0.3

EXPECTED = ["umdNm", "jibun", "aptNm", "aptSeq", "dealYear", "dealMonth", "dealDay", "excluUseAr",
            "floor", "dealAmount", "aptDong", "rgstDate", "dealingGbn", "cdealType", "cdealDay"]
KEY_COLS = ["lawd_cd", "umd_name", "jibun", "apt_name", "deal_date",
            "area_exclusive", "floor", "price_krw", "dup_seq"]
VALUE_COLS = ["apt_seq", "complex_no", "building", "registered_date", "deal_method", "canceled",
              "canceled_date", "last_seen_at", "raw_json"]
COLS = KEY_COLS + VALUE_COLS + ["first_seen_at"]
UPSERT = (f"INSERT INTO trades ({','.join(COLS)}) VALUES ({','.join(':' + c for c in COLS)}) "
          f"ON CONFLICT ({','.join(KEY_COLS)}) DO UPDATE SET "
          + ",".join(f"{c}=excluded.{c}" for c in VALUE_COLS))


class ApiError(Exception):
    """fatal=True면 다시 불러도 소용없는 오류(인증키·한도)."""
    def __init__(self, msg, fatal=False):
        super().__init__(msg)
        self.fatal = fatal


# ── 인증키 ────────────────────────────────────────────────────
def set_key():
    key = getpass.getpass("공공데이터포털 인증키 (붙여넣어도 화면에 안 보입니다): ").strip()
    if len(key) < 20 or re.search(r"\s", key):
        raise SystemExit("인증키 모양이 아닙니다. 저장하지 않았습니다.")
    fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(key + "\n")
    os.chmod(KEY_FILE, 0o600)
    print(f"저장했습니다 → {os.path.relpath(KEY_FILE, ROOT)} ({len(key)}자, git 제외)")


def load_key():
    key = os.environ.get("DATA_GO_KR_KEY", "").strip()
    if not key and os.path.exists(KEY_FILE):
        with open(KEY_FILE) as f:
            key = f.read().strip()
    if not key:
        raise SystemExit("인증키가 없습니다. python3 scripts/collect_trades.py --set-key 로 등록하세요.")
    # Encoding 키는 이미 %로 인코딩돼 있다. 한 번 더 하면 등록되지 않은 키가 된다.
    return key if "%" in key else urllib.parse.quote(key, safe="")


# ── 호출 ──────────────────────────────────────────────────────
def parse_response(body):
    """응답 XML → (항목 dict 목록, totalCount). 정상 코드가 아니면 ApiError."""
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        raise ApiError("XML이 아닌 응답을 받았습니다.")
    code = (root.findtext(".//resultCode") or root.findtext(".//returnReasonCode") or "").strip()
    if code not in ("000", "00"):
        msg = (root.findtext(".//returnAuthMsg") or root.findtext(".//resultMsg")
               or root.findtext(".//errMsg") or "").strip()
        raise ApiError(f"API 오류 {code or '(코드 없음)'} {msg}",
                       fatal=code in ("20", "22", "30", "31", "32"))
    total = root.findtext(".//totalCount")
    if total is None:
        raise ApiError("응답에 totalCount가 없습니다.")
    items = [{c.tag: (c.text or "").strip() for c in it} for it in root.iter("item")]
    return items, int(total)


def call(key, lawd, ym, page=1, rows=PAGE):
    q = urllib.parse.urlencode({"LAWD_CD": lawd, "DEAL_YMD": ym, "pageNo": page, "numOfRows": rows})
    req = urllib.request.Request(f"{API}?serviceKey={key}&{q}",
                                 headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return parse_response(r.read())
        except urllib.error.HTTPError as e:   # URLError보다 먼저 — 하위 클래스다
            if e.code in (401, 403):
                raise ApiError(f"HTTP {e.code} — 인증키가 틀렸거나, 이 API의 "
                               "활용신청이 아직 반영되지 않았습니다.", fatal=True)
            if e.code == 429:
                raise ApiError("HTTP 429 — 호출 한도를 넘었습니다.", fatal=True)
            err = ApiError(f"HTTP {e.code}")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            err = ApiError(f"연결 실패: {getattr(e, 'reason', e)}")
        except ApiError as e:
            if e.fatal:
                raise
            err = e
        if attempt < 2:
            time.sleep(2 * (attempt + 1))
    raise err


def fetch_month(key, lawd, ym):
    items, page = [], 1
    while True:
        got, total = call(key, lawd, ym, page)
        items += got
        time.sleep(DELAY)
        if len(items) >= total or not got:
            break
        page += 1
    if len(items) != total:
        raise ApiError(f"totalCount {total}건인데 {len(items)}건을 받았습니다.")
    return items


# ── 변환 ──────────────────────────────────────────────────────
def to_int(s):
    s = (s or "").replace(",", "").strip()
    return int(s) if s else None


def to_date(s):
    """'24.05.10' / '2024-05-10' / '20240510' → '2024-05-10'. 모르는 형식은 원문을 남긴다."""
    s = (s or "").strip()
    m = re.fullmatch(r"(\d{4}|\d{2})\D?(\d{2})\D?(\d{2})", s)
    if not m:
        return s or None
    y = m[1] if len(m[1]) == 4 else "20" + m[1]
    return f"{y}-{m[2]}-{m[3]}"


def to_row(lawd, it, now, seq2cx):
    price = to_int(it.get("dealAmount"))
    if price is None or not it.get("aptNm") or not it.get("excluUseAr"):
        raise ApiError(f"필수 항목이 빈 거래가 있습니다 (받은 항목: {', '.join(sorted(it))})")
    canceled_date = to_date(it.get("cdealDay"))
    seq = it.get("aptSeq") or None
    return dict(
        lawd_cd=lawd, umd_name=it["umdNm"], jibun=it.get("jibun", ""), apt_name=it["aptNm"],
        apt_seq=seq, complex_no=seq2cx.get(seq),
        deal_date=f"{int(it['dealYear']):04d}-{int(it['dealMonth']):02d}-{int(it['dealDay']):02d}",
        area_exclusive=float(it["excluUseAr"]), floor=to_int(it.get("floor")) or 0, price_krw=price,
        building=it.get("aptDong") or None, registered_date=to_date(it.get("rgstDate")),
        deal_method=it.get("dealingGbn") or None,
        canceled=int(bool(it.get("cdealType") or canceled_date)), canceled_date=canceled_date,
        first_seen_at=now, last_seen_at=now, raw_json=json.dumps(it, ensure_ascii=False))


def number_dups(rows):
    """값이 모두 같은 거래에 순번을 준다. 해제된 쪽을 앞에 둬야, 해제 뒤 같은 조건으로
    다시 신고된 거래가 기존 행(→해제)과 새 행(→유효)으로 제대로 갈린다."""
    groups = defaultdict(list)
    for r in rows:
        groups[tuple(r[c] for c in KEY_COLS[:-1])].append(r)
    for g in groups.values():
        g.sort(key=lambda r: (-r["canceled"], r["canceled_date"] or "", r["raw_json"]))
        for i, r in enumerate(g, 1):
            r["dup_seq"] = i
    return rows


def save(con, rows):
    """한 묶음을 한 트랜잭션으로 넣고 새로 생긴 행 수를 돌려준다."""
    count = lambda: con.execute("SELECT COUNT(*) FROM trades").fetchone()[0]
    with con:
        before = count()
        con.executemany(UPSERT, rows)
        return count() - before


# ── 실행 ──────────────────────────────────────────────────────
def recent_months(n, today=None):
    d = today or datetime.now(KST)
    i = d.year * 12 + d.month - 1
    return [f"{(i - k) // 12:04d}{(i - k) % 12 + 1:02d}" for k in range(n)]


def load_config():
    """(구·법정동, {aptSeq: 네이버 단지번호})"""
    with open(AREAS, encoding="utf-8") as f:
        cfg = json.load(f)
    seq2cx = {}
    for cx, c in cfg["complexes"].items():
        for seq in c["apt_seq"]:
            if seq in seq2cx:
                raise SystemExit(f"대응표 오류: {seq}가 {seq2cx[seq]}와 {cx} 두 단지에 걸려 있습니다.")
            seq2cx[seq] = cx
    return cfg["areas"], seq2cx


def relink(con, seq2cx):
    """대응표를 이미 저장된 거래 전체에 다시 적용한다. 바뀐 행 수를 돌려준다."""
    n = 0
    with con:
        for (seq,) in con.execute("SELECT DISTINCT apt_seq FROM trades").fetchall():
            n += con.execute("UPDATE trades SET complex_no=? WHERE apt_seq IS ? "
                             "AND complex_no IS NOT ?", (seq2cx.get(seq), seq, seq2cx.get(seq))).rowcount
    return n


def probe(key):
    lawd, ym = next(iter(load_config()[0])), recent_months(3)[-1]
    try:
        items, total = call(key, lawd, ym, rows=100)
    except ApiError as e:
        print(f"실패: {e}")
        return False
    tags = set().union(*items) if items else set()
    missing = [t for t in EXPECTED if t not in tags]
    print(f"{lawd} {ym}: 총 {total}건, 표본 {len(items)}건")
    print("  받은 항목:", ", ".join(sorted(tags)))
    print("  예상했는데 없는 항목:", ", ".join(missing) or "없음")
    return bool(items) and not missing


def collect(key, months, con, log=print, give_up=None):
    """give_up=n이면 n묶음이 연달아 실패할 때 멈춘다 (서버 장애에 오래 붙잡히지 않게)."""
    areas, seq2cx = load_config()
    failed, streak, n_new, n_all = [], 0, 0, 0
    for lawd, area in areas.items():
        dongs = set(area["dongs"])
        for ym in recent_months(months):
            tag = f"{area['name']} {ym}"
            try:
                items = fetch_month(key, lawd, ym)
                missing = set(EXPECTED) - set().union(*items) if items else set()
                if missing:
                    raise ApiError("응답 항목이 예상과 다릅니다: " + ", ".join(sorted(missing))
                                   + " 없음. --probe로 확인하세요.", fatal=True)
                now = datetime.now(KST).isoformat(timespec="seconds")
                rows = number_dups([to_row(lawd, i, now, seq2cx) for i in items
                                    if i.get("umdNm") in dongs])
                new = save(con, rows)
            except ApiError as e:
                if e.fatal:
                    raise SystemExit(f"{tag}: {e}\n여기까지 받은 것은 저장돼 있습니다.")
                log(f"  {tag}: 실패 — {e}")
                failed.append(tag)
                streak += 1
                if give_up and streak >= give_up:
                    raise SystemExit(f"{streak}묶음이 연달아 실패해 멈췄습니다. 마지막 오류: {e}")
                continue
            streak = 0
            n_new += new
            n_all += len(rows)
            log(f"  {tag}: 구 전체 {len(items)}건 중 관심 동 {len(rows)}건 (신규 {new})")
    log(f"완료: {n_all}건 확인, 신규 {n_new}건, 단지 재연결 {relink(con, seq2cx)}건, 실패 {len(failed)}개월")
    return not failed


def refresh(months=6):
    """run_all.py용. 최근 계약월을 다시 받는다. 문제가 있으면 RuntimeError —
    SystemExit을 그대로 흘리면 매물 조사까지 중단된다."""
    try:
        key = load_key()
        con = sqlite3.connect(DB, timeout=30)
        try:
            ok = collect(key, months, con, give_up=2)
        finally:
            con.close()
    except SystemExit as e:
        raise RuntimeError(str(e)) from None
    if not ok:
        raise RuntimeError("일부 계약월을 받지 못했습니다")


def main():
    ap = argparse.ArgumentParser(description="국토교통부 매매 실거래가 수집")
    ap.add_argument("--set-key", action="store_true", help="인증키 등록")
    ap.add_argument("--probe", action="store_true", help="응답 항목만 확인")
    ap.add_argument("--months", type=int, default=6, help="받을 최근 계약월 수 (기본 6)")
    a = ap.parse_args()
    if a.set_key:
        return set_key()
    if a.months < 1:
        ap.error("--months는 1 이상이어야 합니다.")
    key = load_key()
    if a.probe:
        sys.exit(0 if probe(key) else 1)
    con = sqlite3.connect(DB, timeout=30)
    try:
        ok = collect(key, a.months, con)
    finally:
        con.close()
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
