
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
if WAY == 'fresh':
    print(sh('install', 'new.apk')); shell(f'cmd locale set-app-locales {APP} --locales ko-KR'); say(version() == '0.6.1', 'version', version())
    sh('logcat', '-c'); start(); see('가상 서보로 바로 시작|[^"]*가상 서보로 바로 시작', 'the first screen of the Studio', 40); time.sleep(2); shot('1-first')
    tap('[^"]*가상 서보로 바로 시작', 'start'); see('토토', 'virtual servos', 40); shot('2-play')
else:
    print(sh('install', 'old.apk')); shell(f'cmd locale set-app-locales {APP} --locales ko-KR'); say(version() == '0.6.0', 'version', version())
    sh('logcat', '-c'); start()
    offer = find('새 버전 v?0.6.1', 25); say(bool(offer), 'the 0.6.0 app tells of 0.6.1 by itself'); shot('1-offer')
    if offer: tap('나중에', 'later')
    down('설정"'); tap('설정"', 'settings'); tap('3 · 0x64', 'channel 3'); shot('2-channel'); back()
    for _ in range(6): shell('input swipe 540 900 540 1900 300')
    tap('[^"가-힣]*체험 모드"', 'demo mode'); down('[^"]*탐사하며'); tap('[^"]*탐사하며', 'the map'); down('탐사 \\('); tap('탐사 \\(', 'explores'); time.sleep(40)
    shell('input swipe 540 900 540 1900 300'); shell('input swipe 540 900 540 1900 300'); time.sleep(1); shot('3-map'); tap('비상 정지', 'stop'); down('지도 저장'); tap('지도 저장', 'saves the map'); back(); time.sleep(3); back(); time.sleep(2)
    shell('input keyevent HOME'); time.sleep(3)
    before = data(); print(before); say('lite_map.bin' in before, 'a map is kept'); say('"3"' in before, 'channel 3 is kept')
    if WAY == 'file':
        print(sh('install', '-r', 'new.apk'))
    else:
        shell(f'appops set {APP} REQUEST_INSTALL_PACKAGES allow'); shell(f'am force-stop {APP}'); start()
        if not find('새 버전 v?0.6.1', 8):
            down('설정"'); tap('설정"', 'settings'); down('지금 확인'); 
            for k in range(3): # the emulators share their address, and GitHub answers only so many asks an hour
                tap('지금 확인', 'check now')
                if find('새 버전 v?0.6.1', 15): break
                print(k, [m for n in nodes() for m in re.findall(r'text="([^"]+)"', n)][:6]); tap('닫기', 'close'); time.sleep(20)
            if not see('새 버전 v?0.6.1', 'a new version', 2): sys.exit(1)
        tap('받아서 설치', 'download'); see('[^"]*받았어요', 'downloaded', 90); shot('4-downloaded'); tap('설치"', 'install')
        tap('(Update|업데이트|Install|설치)"', "Android's own question", 30); shot('5-android')
        for _ in range(40):
            if version() == '0.6.1': break
            time.sleep(2)
    say(version() == '0.6.1', 'version', version())
    after = data(); say(after == before, 'map and settings are the same files', '' if after == before else after)
    shell('input keyevent HOME'); time.sleep(2); start(); see('[^"]*가상 서보로 바로 시작', 'opens as the Studio', 40); time.sleep(2); shot('6-after')
    down('[^"]*리모컨'); tap('[^"]*리모컨', 'the remote control'); see('로봇 연결', 'its screen'); down('리모컨 설정'); tap('리모컨 설정', 'its settings')
    f = see('3 · 0x64', 'the channels'); shot('7-channel')
    sel = [n for n in nodes() if 'checked="true"' in n or 'selected="true"' in n]; print(sel)
    say(data().split('\n')[0] == before.split('\n')[0], 'the map is still there after opening')
    print(data())
    back(); down('[^"]*탐사하며'); tap('[^"]*탐사하며', 'the map screen'); time.sleep(2); shot('8-map')
log = sh('logcat', '-d'); say('FATAL EXCEPTION' not in log, 'no crash')
sys.exit(bool(bad))
