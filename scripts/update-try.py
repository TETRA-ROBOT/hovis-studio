
import os, re, subprocess, sys, time
WAY = sys.argv[1]; APP = 'io.github.tetrarobot.hovis'; bad = 0
os.makedirs('shots', exist_ok=True)
def sh(*a): return subprocess.run(['adb', *a], capture_output=True, text=True).stdout
def shell(c): return sh('shell', c)
def say(ok, what, more=''):
    global bad; bad += not ok; print('ok  ' if ok else 'FAIL', what, more, flush=True); return ok
def shot(n): open(f'shots/{WAY}-{n}.png', 'wb').write(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True).stdout)
def nodes():
    shell('uiautomator dump /sdcard/ui.xml'); return re.findall(r'<node [^>]*>', shell('cat /sdcard/ui.xml'))
def find(p, sec=20):
    end = time.time() + sec
    while time.time() < end:
        for n in nodes():
            if re.search(r'(text|content-desc)="' + p, n):
                a, b, c, d = map(int, re.search(r'bounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]"', n).groups())
                if c > a and d > b: return n, (a + c) // 2, (b + d) // 2
        time.sleep(.5)
def see(p, what, sec=20):
    f = find(p, sec); ok = say(bool(f), what)
    if not ok: print(sorted({m for n in nodes() for m in re.findall(r'(?:text|content-desc)="([^"]+)"', n)})[:60])
    return f
def tap(p, what, sec=20):
    f = see(p, what, sec)
    if f: shell(f'input tap {f[1]} {f[2]}'); time.sleep(1.5)
    return f
def down(p, n=8):
    for _ in range(n):
        if find(p, 2): return
        shell('input swipe 540 1700 540 1100 600'); time.sleep(.8)
def back(): shell('input keyevent BACK'); time.sleep(1.5)
def version(): return re.search(r'versionName=(\S+)', shell(f'dumpsys package {APP}')).group(1)
def data():
    return shell(f'cd /data/data/{APP} && sha256sum files/lite_map.bin 2>/dev/null; grep -oE "name=\\"[a-zA-Z_]+\\"[^/]*value=\\"[^\\"]*\\"" shared_prefs/hovis.xml | grep -v -i update | sort')
def start(): shell(f'am start -W -n {APP}/.MainActivity'); time.sleep(3)
sh('root'); time.sleep(3); sh('wait-for-device')

URL = 'https://api.github.com/repos/TETRA-ROBOT/hovis-studio/releases/latest'
def rate(): print('GitHub, asked without a name:', re.findall(r'(?i)(HTTP/\S+ \d+|x-ratelimit-(?:limit|remaining): \d+)', subprocess.run(['curl', '-sSI', URL], capture_output=True, text=True).stdout), flush=True)
print(sh('install', 'old.apk')); shell(f'cmd locale set-app-locales {APP} --locales ko-KR'); shell(f'appops set {APP} REQUEST_INSTALL_PACKAGES allow')
rate(); start(); ok = bool(find('새 버전 v?0.6.1', 25)); print('offer by itself:', ok, flush=True); rate()
if not ok:
    down('설정"'); tap('설정"', 'settings'); down('지금 확인'); tap('지금 확인', 'check now'); ok = bool(see('새 버전 v?0.6.1', 'a new version', 20)); rate()
if not ok: sys.exit(1)
shot('1-offer'); tap('받아서 설치', 'download'); see('[^"]*받았어요', 'downloaded', 60); shot('2-downloaded'); tap('설치"', 'install'); time.sleep(3); shot('3-android')
tap('(Update|업데이트|Install|설치)"', "Android's own question", 20)
for _ in range(20):
    if version() == '0.6.1': break
    time.sleep(2)
say(version() == '0.6.1', 'version', version()); shot('4-done')
shell('input keyevent HOME'); time.sleep(1); start(); see('[^"]*가상 서보로 바로 시작', 'opens as the Studio', 40); shot('5-after')
say('FATAL EXCEPTION' not in sh('logcat', '-d'), 'no crash'); sys.exit(bool(bad))
