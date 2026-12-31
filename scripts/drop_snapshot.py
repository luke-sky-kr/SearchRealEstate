#!/usr/bin/env python3
"""가장 최근 조사(스냅샷) 하나를 지운다 — '이번 주 조사 다시 하기'의 앞 절반.

왜 필요한가:
  같은 주에 조사를 한 번 더 하면 조사일 축에 점이 하나 더 생기고, 한 시간 간격
  비교라 신규·소멸이 0에 가깝게 찍힌다. 단지를 추가하려고 다시 조사하는 경우처럼
  '이번 주 조사를 고쳐 하고 싶다'면 더하지 말고 바꿔야 한다(2026-12-25, 한강맨션 추가).

무엇을 하는가 (최신 스냅샷만 허용):
  1. DB를 data/backups/monitor.before_drop_s<sid>_<시각>.db 로 sqlite backup API로 뜬다.
  2. 그 스냅샷의 행을 6개 테이블에서 지운다.
     최신 스냅샷이므로 다른 조사가 이것을 직전 조사(prev_snapshot_id)로 참조하지 않는다.
     그래도 참조가 있으면 지우지 않고 멈춘다.
  3. 애매 쌍·확정 차단·AI 판정 파일을 data/_superseded/ 로 옮긴다.
  4. 수집 폴더를 naver_data/_superseded_<폴더명> 으로 바꾼다 — 지우지 않는다.
     '_' 접두어 폴더는 적재 후보에서 빠진다.

사용: python3 scripts/drop_snapshot.py <snapshot_id> --yes
      snapshot_id 를 명시해야 한다(실수로 엉뚱한 조사를 지우지 않게).
"""
import os, shutil, sqlite3, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DB = os.path.join(ROOT, "data", "monitor.db")
TABLES = ["unit_events", "unit_links", "integrity_checks", "dedup_assignments",
          "raw_articles", "snapshots"]


def latest(con):
    r = con.execute("SELECT snapshot_id, collected_at, source_dir FROM snapshots "
                    "ORDER BY snapshot_id DESC LIMIT 1").fetchone()
    return r


def drop(sid, log=print):
    con = sqlite3.connect(DB)
    try:
        top = latest(con)
        if not top:
            raise SystemExit("스냅샷이 없습니다.")
        if int(sid) != top[0]:
            raise SystemExit(f"최신 스냅샷(#{top[0]})만 지울 수 있습니다. 요청: #{sid}")
        ref = con.execute("SELECT COUNT(*) FROM unit_events WHERE prev_snapshot_id=?",
                          (sid,)).fetchone()[0]
        if ref:
            raise SystemExit(f"#{sid}를 직전 조사로 참조하는 기록이 {ref}건 있어 멈춥니다.")

        bdir = os.path.join(ROOT, "data", "backups")
        os.makedirs(bdir, exist_ok=True)
        dst_path = os.path.join(bdir, f"monitor.before_drop_s{sid}_{time.strftime('%Y%m%dT%H%M%S')}.db")
        dst = sqlite3.connect(dst_path)
        con.backup(dst)
        dst.close()
        log(f"DB 백업 → {dst_path}")

        with con:
            for t in TABLES:
                n = con.execute(f"DELETE FROM {t} WHERE snapshot_id=?", (sid,)).rowcount
                log(f"  {t}: {n}행 삭제")
    finally:
        con.close()

    sup = os.path.join(ROOT, "data", "_superseded")
    os.makedirs(sup, exist_ok=True)
    for name in (f"ambiguous_{sid}.json", f"differ_{sid}.json", f"verdicts_{sid}.json"):
        p = os.path.join(ROOT, "data", name)
        if os.path.exists(p):
            shutil.move(p, os.path.join(sup, name))
            log(f"  {name} → data/_superseded/")

    src = top[2]
    if src:
        p = os.path.join(ROOT, "naver_data", os.path.basename(src))
        if os.path.isdir(p):
            q = os.path.join(ROOT, "naver_data", "_superseded_" + os.path.basename(src))
            os.rename(p, q)
            log(f"  수집 폴더 → {os.path.basename(q)}")
    log(f"스냅샷 #{sid} 삭제 완료")
    return dst_path


if __name__ == "__main__":
    if len(sys.argv) < 2 or "--yes" not in sys.argv:
        print(__doc__)
        sys.exit(1)
    drop(int(sys.argv[1]))
