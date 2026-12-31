#!/bin/bash
# Windows 바탕화면에 '매물 모니터' 바로가기를 만든다. 한 번만 실행하면 된다(다시 실행해도 덮어쓸 뿐이다).
#   bash app/install_shortcut.sh
# 콘솔 창이 뜨지 않도록 작은 VBS가 WSL을 숨겨서 부른다. 서버는 app/server.py --open 이 띄우고,
# 이미 떠 있으면 창만 연다. 저장소 폴더를 옮기면 다시 실행한다.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd); PS=/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe
[ -n "${WSL_DISTRO_NAME:-}" ] || { echo "WSL 안에서 실행하세요."; exit 1; }
DIR=$(wslpath "$("$PS" -NoProfile -Command '$env:LOCALAPPDATA' | tr -d '\r')")/NaverMonitor
mkdir -p "$DIR"; cp app/static/icon.ico "$DIR/icon.ico"
printf 'CreateObject("WScript.Shell").Run "wsl.exe -d %s --cd ""%s"" --exec python3 app/server.py --open", 0, False\r\n' "$WSL_DISTRO_NAME" "$ROOT" > "$DIR/launch.vbs"
cat > "$DIR/install.ps1" <<'PS1'
$d = "$env:LOCALAPPDATA\NaverMonitor"
$name = -join [char[]](0xB9E4,0xBB3C,0x20,0xBAA8,0xB2C8,0xD130)   # PowerShell 5.1 encoding-safe
$l = (New-Object -ComObject WScript.Shell).CreateShortcut("$d\app.lnk")
$l.TargetPath = "$env:WINDIR\System32\wscript.exe"; $l.Arguments = "`"$d\launch.vbs`""
$l.IconLocation = "$d\icon.ico"; $l.WorkingDirectory = $d; $l.Save()
Move-Item -Force "$d\app.lnk" (Join-Path ([Environment]::GetFolderPath('Desktop')) "$name.lnk")
PS1
sed -i 's/ *# PowerShell 5.1 encoding-safe//' "$DIR/install.ps1"
"$PS" -NoProfile -ExecutionPolicy Bypass -File "$(wslpath -w "$DIR/install.ps1")"
rm "$DIR/install.ps1"
echo "바탕화면에 '매물 모니터' 바로가기를 만들었습니다."
