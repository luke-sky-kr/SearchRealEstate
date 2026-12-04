#!/usr/bin/env python3
"""조사 결과를 OneDrive로 백업한다.

왜 필요한가:
  지나간 조사일은 다시 수집할 수 없다. 네이버는 '지금 살아 있는 매물'만 돌려주므로
  지난주 스냅샷을 잃으면 그 조사일은 영원히 결측이다. 그런데 DB·수집 원본·AI 판정은
  모두 .gitignore 대상이라(용량, 생성물) git에도 없다. 노트북 하나가 유일한 사본이다.

무엇을 어디로:
  <백업루트>/db/monitor_s<sid>_<날짜>.db   DB 스냅샷 — 최근 KEEP_DB개만 남긴다
  <백업루트>/naver_data/<수집폴더>/        수집 원본 — 원본과 다른 폴더만 복사, 지우지 않는다
  <백업루트>/data/*.json                    애매 쌍·AI 판정·확정 차단 쌍 — 덮어쓴다

  DB는 sqlite backup API로 뜬다. 파일 복사는 쓰기 도중이면 깨진 사본을 만든다.
  임시 이름으로 쓴 뒤 quick_check를 통과해야 제 이름을 준다 — 깨진 사본이 보관
  개수를 차지해 멀쩡한 옛 사본을 밀어내면 안 된다.

  수집 원본까지 두는 이유: DB가 망가져도 원본 폴더와 verdicts가 있으면
  ingest부터 다시 돌려 복원할 수 있다. DB 사본은 그보다 빠른 복원 경로다.

백업 루트:
  환경변수 NAVER_BACKUP_DIR이 있으면 그것, 없으면 /mnt/c/Users/*/OneDrive 아래
  naver-monitor-backup/ (WSL에서 Windows OneDrive 동기화 폴더).

사용: python3 scripts/backup.py          지금 DB와 전체 원본을 백업
      run_all.py가 조사 마지막 단계에서 run()을 부른다.
"""
import glob, os, re, shutil, sqlite3, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DB = os.path.join(ROOT, "data", "monitor.db")
KEEP_DB = 4


def backup_root():
    env = os.environ.get("NAVER_BACKUP_DIR")
    if env:
        return env
    cands = [d for d in glob.glob("/mnt/c/Users/*/OneDrive") if os.path.isdir(d)]
    if len(cands) != 1:
        raise RuntimeError(f"OneDrive 폴더를 하나로 특정할 수 없습니다({len(cands)}개). "
                           "NAVER_BACKUP_DIR을 지정하세요.")
    return os.path.join(cands[0], "naver-monitor-backup")


def backup_db(dest_dir, sid):
    os.makedirs(dest_dir, exist_ok=True)
    final = os.path.join(dest_dir, f"monitor_s{sid}_{time.strftime('%Y-%m-%d')}.db")
    tmp = final + ".partial"
    if os.path.exists(tmp):
        os.remove(tmp)
    src = sqlite3.connect(DB)
    dst = sqlite3.connect(tmp)
    try:
        src.backup(dst)
        ok = dst.execute("PRAGMA quick_check").fetchone()[0]
    finally:
        dst.close(); src.close()
    if ok != "ok":
        os.remove(tmp)
        raise RuntimeError(f"백업 DB 검사 실패: {ok}")
    for i in range(5):  # OneDrive가 방금 쓴 파일을 잠깐 잡고 있으면 rename이 실패한다
        try:
            os.replace(tmp, final)
            break
        except PermissionError:
            if i == 4:
                raise
            time.sleep(2)

    # 보관 개수는 스냅샷 번호 순으로 센다 (파일 수정시각은 동기화가 건드릴 수 있다)
    def sid_of(p):
        m = re.match(r"monitor_s(\d+)_", os.path.basename(p))
        return int(m.group(1)) if m else -1
    kept = sorted(glob.glob(os.path.join(dest_dir, "monitor_s*_*.db")), key=sid_of)
    for old in kept[:-KEEP_DB]:
        os.remove(old)
    return final, len(kept[-KEEP_DB:])


def _same_tree(src, dst):
    """dst가 src의 완전한 사본인가 — 파일 이름과 크기가 모두 같으면 그렇다고 본다."""
    def listing(d):
        out = {}
        for base, _, files in os.walk(d):
            for f in files:
                p = os.path.join(base, f)
                out[os.path.relpath(p, d)] = os.path.getsize(p)
        return out
    return os.path.isdir(dst) and listing(src) == listing(dst)


def backup_raw(dest_dir):
    # 폴더를 임시 이름으로 복사한 뒤 rename하지 않는다. OneDrive가 막 만든 폴더를
    # 동기화하느라 잡고 있으면 WSL에서 디렉터리 rename이 Permission denied로 실패한다
    # (2026-12-04 첫 백업에서 22번째 폴더에서 실제로 막혔다). 대신 제자리에 복사하고,
    # 다음 실행 때 파일 목록·크기를 원본과 대조해 덜 복사된 폴더를 다시 채운다.
    os.makedirs(dest_dir, exist_ok=True)
    for stale in glob.glob(os.path.join(dest_dir, "*.partial")):
        shutil.rmtree(stale, ignore_errors=True)
    copied = 0
    for src in sorted(glob.glob(os.path.join(ROOT, "naver_data", "*"))):
        name = os.path.basename(src)
        if not os.path.isdir(src) or name.startswith("_"):
            continue
        dst = os.path.join(dest_dir, name)
        if _same_tree(src, dst):
            continue
        shutil.copytree(src, dst, dirs_exist_ok=True)
        if not _same_tree(src, dst):
            raise RuntimeError(f"수집 원본 복사가 원본과 다릅니다: {dst}")
        copied += 1
    return copied


def backup_json(dest_dir):
    os.makedirs(dest_dir, exist_ok=True)
    files = glob.glob(os.path.join(ROOT, "data", "*.json"))
    for f in files:
        shutil.copy2(f, os.path.join(dest_dir, os.path.basename(f)))
    return len(files)


def run(sid=None):
    root = backup_root()
    if sid is None:
        c = sqlite3.connect(DB)
        sid = c.execute("SELECT MAX(snapshot_id) FROM snapshots").fetchone()[0]
        c.close()
    t0 = time.time()
    db_path, n_db = backup_db(os.path.join(root, "db"), sid)
    n_raw = backup_raw(os.path.join(root, "naver_data"))
    n_json = backup_json(os.path.join(root, "data"))
    print(f"  DB → {db_path} (보관 {n_db}/{KEEP_DB})")
    print(f"  수집 원본 신규 {n_raw}폴더 · 판정 파일 {n_json}개 · {time.time() - t0:.1f}초")
    return root


if __name__ == "__main__":
    run()
