#!/usr/bin/env python3
"""조사 1회를 끝까지 돌린다: 수집 → 적재 → dedup → 정합성 → 스냅샷 연결 → 실거래 → 대시보드 → 백업.

이 프로젝트의 시간축은 **조사일**이다. 등록일 기준으로 물량을 세면 팔리거나
내린 매물이 응답에서 빠지는 탓에 언제나 조사일에 가까운 쪽이 많아 보인다.
그래서 조사 때마다 전량을 스냅샷으로 통째 저장하고, 조사일 축에서 비교한다.
이 스크립트를 주기적으로 돌리는 것 자체가 데이터를 만드는 일이다.

사용:
  python3 run_all.py                  수집부터 전부
  python3 run_all.py --no-collect     이미 받아둔 최신 naver_data 폴더로 적재부터
  python3 run_all.py --dir <폴더>      특정 수집 폴더로 적재부터
  python3 run_all.py --note "메모"     스냅샷에 메모를 남긴다
  python3 run_all.py -h | --help      이 도움말 (수집하지 않음)
"""
import os, sys, glob, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "scripts"))

import collect_naver, ingest, dedup, integrity, link_snapshots, collect_trades, build_dashboard, backup


def latest_dir():
    dirs = [d for d in glob.glob(os.path.join(HERE, "naver_data", "*")) if os.path.isdir(d)
            and not os.path.basename(d).startswith("_")]
    if not dirs:
        raise SystemExit("naver_data에 수집 폴더가 없습니다. --no-collect 없이 실행하세요.")
    return max(dirs, key=os.path.getmtime)


def step(n, total, title):
    print(f"\n[{n}/{total}] {title}", flush=True)


def main(argv):
    if "-h" in argv or "--help" in argv:
        print(__doc__)
        return 0
    # 모르는 인자를 흘려보내면 그대로 실제 수집이 돈다. 오타 하나가 네이버 호출이 되지 않게 막는다.
    known, takes_value = {"--no-collect", "--dir", "--note"}, {"--dir", "--note"}
    i = 0
    while i < len(argv):
        if argv[i] not in known:
            raise SystemExit(f"알 수 없는 인자: {argv[i]}\n{__doc__}")
        if argv[i] in takes_value:
            if i + 1 >= len(argv):
                raise SystemExit(f"{argv[i]} 뒤에 값이 필요합니다.")
            i += 1
        i += 1

    note = ""
    if "--note" in argv:
        note = argv[argv.index("--note") + 1]
    if "--dir" in argv:
        snap_dir = argv[argv.index("--dir") + 1]
    elif "--no-collect" in argv:
        snap_dir = latest_dir()
        print(f"수집 건너뜀 — 최신 폴더 사용: {snap_dir}")
    else:
        step(1, 8, "매물 수집 (네이버)")
        snap_dir = collect_naver.main()

    t0 = time.time()
    step(2, 8, "DB 적재")
    sid = ingest.ingest(snap_dir, note or os.path.basename(snap_dir))

    step(3, 8, "중복 판정 (네이버 묶음 + 자체 2차 병합)")
    dedup.run(sid)

    step(4, 8, "정합성 진단")
    status = integrity.run(sid, os.path.join(snap_dir, "counts.json"))

    step(5, 8, "조사일 간 물건 연결")
    link_snapshots.run()

    step(6, 8, "매매 실거래 갱신 (국토교통부)")
    # 실거래는 나중에 다시 받을 수 있다. 실패해도 조사는 계속하고 끝에 알린다.
    trades_err = None
    try:
        collect_trades.refresh()
    except Exception as e:
        trades_err = e
        print(f"⚠ 실거래 갱신 실패 — 이전에 받은 실거래로 계속합니다: {e}")

    step(7, 8, "대시보드 생성")
    build_dashboard.main()

    step(8, 8, "백업 (OneDrive)")
    # 백업 실패로 조사 자체를 실패 처리하지는 않는다 — DB에는 이미 들어갔다. 대신 크게 알린다.
    backup_err = None
    try:
        backup.run(sid)
    except Exception as e:
        backup_err = e
        traceback.print_exc()

    print(f"\n{'='*58}")
    print(f"스냅샷 #{sid} 완료 · {time.time() - t0:.1f}초 · 정합성 {status}")
    if status == "missing":
        print("⚠ 수집 누락이 있습니다. 물량 수치를 쓰기 전에 수집기를 점검하세요.")
    print(f"대시보드: {os.path.join(HERE, 'dashboard', 'index.html')}")
    if trades_err:
        print(f"⚠ 실거래 갱신 실패: {trades_err} — python3 scripts/collect_trades.py 로 다시 시도하세요.")
    if backup_err:
        print(f"⚠ 백업 실패: {backup_err} — python3 scripts/backup.py 로 다시 시도하세요.")
    return 0 if status != "missing" else 1


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        print("\n❌ 파이프라인 중단", file=sys.stderr)
        sys.exit(2)
