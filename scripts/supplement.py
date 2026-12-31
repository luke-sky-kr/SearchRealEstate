#!/usr/bin/env python3
"""보강 조사 — 새로 추가한 단지 하나만 받아 최신 스냅샷에 합친다.

왜 필요한가:
  단지를 추가하고 전체 조사를 다시 돌리면 조사일 축에 점이 하나 더 생기고, 며칠 간격
  비교라 기존 단지의 신규·소멸이 왜곡된다. 새 단지만으로 스냅샷을 따로 만들면 이번엔
  기존 단지가 통째로 결측인 조사일이 생긴다. 그래서 최신 조사에 끼워 넣는다.
  그 단지는 직전 조사에 없었으므로 link_snapshots가 '신규'가 아니라 '편입'으로 센다.

무엇을 하는가:
  1. 최신 스냅샷이 MAX_AGE_DAYS 이내이고 그 단지가 아직 없는지 확인한다.
     오래된 스냅샷에 오늘 시세를 끼우면 날짜가 거짓말이 된다 — 그때는 전체 조사를 한다.
  2. 임시 폴더(_partial_ 접두어)에 받고, 끝까지 받은 뒤에만 스냅샷의 수집 폴더에 합친다.
     폴더가 곧 스냅샷의 완전한 원본이므로 백업·삭제·재적재가 그대로 통한다.
     실제 수집 시각은 폴더의 supplements.json 에 남긴다.
  3. 적재 → dedup → 정합성 → 물건 연결 → 대시보드 → 백업.

사용: python3 scripts/supplement.py <단지번호>     (단지는 config/complexes.json 에 있어야 한다)
"""
import json, os, shutil, sqlite3, sys, time, traceback
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)

import backup, build_dashboard, collect_naver, dedup, ingest, integrity, link_snapshots  # noqa: E402

DB = os.path.join(ROOT, "data", "monitor.db")
MAX_AGE_DAYS = 3


def _read(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def _write(path, obj):
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(path + ".tmp", path)


def check(no):
    """보강할 수 있으면 (sid, 수집 폴더, None), 아니면 (sid, None, 이유)."""
    con = sqlite3.connect(DB)
    try:
        r = con.execute("SELECT snapshot_id, collected_at, source_dir FROM snapshots "
                        "ORDER BY snapshot_id DESC LIMIT 1").fetchone()
        if not r:
            return None, None, "아직 조사가 없습니다. 전체 조사를 먼저 실행하세요."
        sid, at, src = r
        if con.execute("SELECT 1 FROM raw_articles WHERE snapshot_id=? AND complex_no=? LIMIT 1",
                       (sid, str(no))).fetchone():
            return sid, None, "이 단지는 최신 조사에 이미 들어 있습니다."
    finally:
        con.close()
    at_dt = datetime.fromisoformat(at)
    age = (datetime.now(at_dt.tzinfo) - at_dt).total_seconds() / 86400
    if age > MAX_AGE_DAYS:
        return sid, None, (f"최신 조사가 {age:.0f}일 전이라 오늘 시세를 끼워 넣을 수 없습니다. "
                           "전체 조사를 실행하면 새 단지도 함께 들어갑니다.")
    folder = os.path.join(ROOT, "naver_data", os.path.basename(src or ""))
    if not src or not os.path.isdir(folder):
        return sid, None, "최신 조사의 수집 폴더가 없어 합칠 수 없습니다. 전체 조사를 실행하세요."
    return sid, folder, None


def run(no):
    no = str(int(no))
    name = next((n for n, k in collect_naver.load_complexes().items() if str(k) == no), None)
    if not name:
        raise SystemExit(f"단지 {no}가 조사 대상 목록(config/complexes.json)에 없습니다.")
    sid, folder, why = check(no)
    if why:
        raise SystemExit(why)

    print(f"[1/6] 매물 수집 — {name} ({no})", flush=True)
    tmp = os.path.join(ROOT, "naver_data", f"_partial_add{no}_{time.strftime('%Y-%m-%dT%H%M%S')}")
    os.makedirs(tmp)
    collect_naver._collect(tmp, {name: int(no)})     # 실패하면 '_' 폴더로 남아 적재되지 않는다
    if not any(_read(os.path.join(tmp, f"{no}_{tt}.json"), [])
               for tt in collect_naver.TRADE_TYPES):
        shutil.rmtree(tmp)
        raise SystemExit("이 단지에 매매·전세 매물이 한 건도 없습니다. 다음 전체 조사에서 다시 확인합니다.")

    print(f"\n[2/6] 최신 조사 #{sid}에 합치기", flush=True)
    for tt in collect_naver.TRADE_TYPES:
        shutil.move(os.path.join(tmp, f"{no}_{tt}.json"), os.path.join(folder, f"{no}_{tt}.json"))
    for f in ("counts.json", "complexes.json"):
        _write(os.path.join(folder, f), {**_read(os.path.join(folder, f), {}),
                                         **_read(os.path.join(tmp, f), {})})
    sup = os.path.join(folder, "supplements.json")
    _write(sup, _read(sup, []) + [{"complex_no": no, "name": name,
                                   "collected_at": datetime.now().astimezone().isoformat(timespec="seconds")}])
    shutil.rmtree(tmp)

    con = sqlite3.connect(DB)
    with con:                                         # 전부 들어가거나 하나도 안 들어간다
        con.execute("INSERT INTO complexes(complex_no, name) VALUES (?,?) "
                    "ON CONFLICT(complex_no) DO UPDATE SET name=excluded.name", (no, name))
        ingest.load_rows(con.cursor(), sid, folder, only={no})
    con.close()

    print("\n[3/6] 중복 판정", flush=True)
    dedup.run(sid)
    verdicts = os.path.join(ROOT, "data", f"verdicts_{sid}.json")
    if os.path.exists(verdicts):                      # dedup.run이 AI 판정을 지우므로 되살린다
        dedup.apply_ai_verdicts(sid, verdicts)

    print("\n[4/6] 정합성 진단", flush=True)
    status = integrity.run(sid, os.path.join(folder, "counts.json"))
    print("\n[5/6] 조사일 간 물건 연결", flush=True)
    link_snapshots.run()
    print("\n[6/6] 대시보드·백업", flush=True)
    build_dashboard.main()
    try:
        backup.run(sid)
    except Exception as e:
        traceback.print_exc()
        print(f"⚠ 백업 실패: {e} — python3 scripts/backup.py 로 다시 시도하세요.")
    print(f"\n{name} 보강 완료 · 조사 #{sid} · 정합성 {status}")
    return 0 if status != "missing" else 1


if __name__ == "__main__":
    if len(sys.argv) != 2 or not sys.argv[1].isdigit():
        print(__doc__)
        sys.exit(1)
    sys.exit(run(sys.argv[1]))
