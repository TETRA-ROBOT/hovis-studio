# 🤖 HerkuleX 놀이터 (HerkuleX Playground)

HerkuleX 스마트 서보를 **돌리고, 불 켜고, 춤을 가르치는** 어린이·초보자용 데스크톱 앱이에요.
서보가 없어도 **가상 서보**로 똑같이 연습할 수 있어요.

![놀기 화면](docs/screenshots/3-play.png)

| 놀기 | 동작 만들기 | 돌보기 | 📚 배우기 | 🔬 연구실 (전문가) |
|---|---|---|---|---|
| 다이얼을 돌려 서보 움직이기, LED 색, 힘주기/쉬기, 바퀴 모드, 인사·끄덕·춤 | 손(또는 다이얼)으로 자세 잡고 📸 찰칵 → 여러 장 모아 재생·반복·저장 | 건강 검진(쉬운 말 에러 설명), ID 바꾸기, 재부팅, 전문가 도구 | 연결하기(선 그림·핀 순서·COM 포트), 전압과 전류(모델별 전압, 전원 계산기), 프로그래밍(패킷 실험실, Python·Arduino 예제) — 서보 없이도 볼 수 있어요 | 레지스터 표, 실시간 그래프, 반복 점검, 패킷 창 |

<p>
  <img src="docs/screenshots/1-connect.png" width="32%" alt="시작 화면" />
  <img src="docs/screenshots/4-teach.png" width="32%" alt="동작 만들기" />
  <img src="docs/screenshots/5-care.png" width="32%" alt="돌보기 (전문가 모드)" />
</p>

## 내려받기 ⬇️

**[GitHub Releases](https://github.com/TETRA-ROBOT/herkulex-playground/releases/latest)** 에서 내 컴퓨터에 맞는 파일을 받으세요.

| 컴퓨터 | 파일 |
|---|---|
| Windows (설치) | `HerkuleX.Playground-Setup-버전.exe` |
| Windows (설치 없이 실행) | `HerkuleX.Playground-Portable-버전.exe` |
| Ubuntu (설치) | `herkulex-playground_버전_amd64.deb` |
| Ubuntu (설치 없이 실행) | `HerkuleX.Playground-버전-x86_64.AppImage` |

## 처음 시작하기 (Windows)

### 설치 파일로
[Releases](https://github.com/TETRA-ROBOT/herkulex-playground/releases/latest) 에서 받은 `HerkuleX.Playground-Setup-*.exe` 를 실행해 설치하거나, 설치 없이 `HerkuleX.Playground-Portable-*.exe` 를 바로 실행하세요.
서명하지 않은 설치 파일이라 SmartScreen 이 "Windows의 PC 보호" 를 띄우면 **추가 정보 → 실행** 을 누르세요.

### 소스로
```powershell
npm ci
npm run start:sim     # 바로 가상 서보로 시작
npm start             # 시작 화면부터
npm run dist:win      # dist\HerkuleX Playground-Setup-*.exe, *Portable*.exe
```

### 진짜 서보를 연결할 때
1. USB-시리얼 변환기(FTDI, CP210x, CH340 등)를 꽂고 **장치 관리자 → 포트(COM & LPT)** 에 `COM3` 같은 포트가 보이는지 확인해요.
   CH340 / CP210x 는 드라이버 설치가 필요할 수 있어요.
2. COM 포트는 한 프로그램만 열 수 있어요. **HerkuleX Manager**, 아두이노 IDE 같은 프로그램은 먼저 닫아 주세요.
3. 앱에서 **진짜 서보와 놀기 → 선 고르기 → 친구 찾기**.

## 처음 시작하기 (Ubuntu)

### 설치 파일로
[Releases](https://github.com/TETRA-ROBOT/herkulex-playground/releases/latest) 에서 `.deb` 를 받아 설치해요.
```bash
sudo apt install ./herkulex-playground_*_amd64.deb
```
앱 메뉴에서 **HerkuleX Playground** 를 실행하세요.
AppImage 를 쓸 때는 Ubuntu 24.04 의 보안 정책 때문에 `--no-sandbox` 를 붙여야 해요:
`chmod +x HerkuleX*.AppImage && ./HerkuleX*.AppImage --no-sandbox`

### 소스로
```bash
npm install
npm run start:sim     # 바로 가상 서보로 시작
npm start             # 시작 화면부터
```
> Linux 개발 실행은 `scripts/start.js` 가 `--no-sandbox` 를 붙여요. npm 으로 받은 Electron 에는 Ubuntu 24.04 가
> 요구하는 AppArmor 프로필이 없기 때문이에요. .deb 로 설치한 앱은 프로필이 함께 설치되어 샌드박스를 그대로 써요.

### 진짜 서보를 연결할 때
1. USB-시리얼 변환기(FTDI, CP210x, CH340 등)에 서보 신호선을 연결하고 **서보 전원(7~12V)** 을 켜요.
2. Linux 는 시리얼 포트 권한이 필요해요. 처음 한 번만, 어른이 터미널에서:
   ```bash
   sudo usermod -aG dialout $USER   # 그 다음 로그아웃 → 다시 로그인
   ```
3. 앱에서 **진짜 서보와 놀기 → 선 고르기 → 친구 찾기**.
   못 찾으면 앱이 확인할 것들을 알려줘요 (전원, TX/RX 방향, 통신 속도 57600, 전체 범위 찾기).

### 서보마다 통신 속도가 다를 때 🌈
한 줄(체인)에 연결된 서보는 **모두 같은 통신 속도**여야 같이 움직일 수 있어요.
시작 화면에서 **🌈 모든 통신 속도로 찾기** 를 켜면 57600 ~ 1,000,000 bps 를 전부 돌며 찾아요.
속도가 섞여 있으면 어떤 서보가 어떤 속도인지 보여 주고,
- **모두 ○○bps 로 맞추기**: 다른 속도의 서보들을 한 속도로 바꾼 뒤(EEP 저장 + 재부팅) 바로 연결하거나
- **○○bps 친구들하고만 놀기**: 지금 속도 그대로 일부만 연결할 수 있어요.

> 1,000,000 bps 는 0x02 시리즈(DRS-0102/0402/0602)만 지원해요. HerkuleX Manager 는 666,666 bps 까지만 다뤄서
> 1 Mbps 로 설정된 서보는 Manager 에서 보이지 않아요.

## 📚 배우기 탭
연결하기 전에도 위쪽의 **📚 배우기** 를 누르면 볼 수 있어요. 세 가지 짧은 수업마다 아이용 설명과 **🧑‍🔧 어른용 자세히** 가 있어요.

| 수업 | 내용 |
|---|---|
| 1. 🔌 연결하기 | 준비물, 선 연결 그림(TX/RX 엇갈림), 핀 순서 1 GND · 2 VDD · 3 TXD · 4 RXD, 데이지 체인(ID·속도), COM 포트 찾기, 켜는 순서 |
| 2. ⚡ 전압과 전류 | 모델별 전압 범위, 전원 계산기(서보 수 × 전류, 커넥터 3 A), 움직일 때 전압이 내려가는 이유, Min/Max Voltage·온도 설정, 돌보기 건강 검진과의 연결 |
| 3. 💻 프로그래밍 | 패킷 구조와 체크섬, 앱의 `protocol.js` 로 바이트를 보여 주는 패킷 실험실(연결돼 있으면 바로 보내기), herkulex_buddy(Python)·Arduino 예제, 🔬 패킷 창 안내 |

숫자는 모두 공식 매뉴얼(DRS-0101/0201, 0401, 0402, 0601, 0602, Arduino 라이브러리 문서)에서 가져왔고,
페이지는 `src/core/lessons.js` 주석에 적혀 있어요. 매뉴얼에 없는 값(예: 정지 전류)은 넣지 않았어요.

<p>
  <img src="docs/screenshots/11-learn-connect.png" width="32%" alt="배우기 - 연결하기" />
  <img src="docs/screenshots/12-learn-power.png" width="32%" alt="배우기 - 전압과 전류" />
  <img src="docs/screenshots/13-learn-code.png" width="32%" alt="배우기 - 프로그래밍" />
</p>

## 단축키
| 키 | 동작 |
|---|---|
| `Space` | 모두 멈춰! (어느 화면에서든) |
| `Enter` | 동작 만들기 화면에서 📸 찰칵 |
| `←` `→` | 다이얼에 포커스가 있을 때 5°씩 |

## 동작 파일 (.json)
저장한 동작은 `문서/HerkuleX Playground/` 에 들어가요. 형식은 ROS2 패키지
[`herkulex_buddy`](https://github.com/TETRA-ROBOT/herkulex_buddy) 와 같아서, 앱에서 만든 춤을 로봇에서 그대로 재생할 수 있어요:
```bash
cp ~/Documents/HerkuleX\ Playground/나의\ 춤.json ~/buddy_motions/
ros2 service call /buddy/play_motion herkulex_buddy_interfaces/srv/PlayMotion "{name: '나의 춤'}"
```

## 전문가 모드
설정(⚙️) → 전문가 모드 → 어른 확인(곱셈 문제)을 통과하면 **돌보기** 탭에 도구가 나타나고 **🔬 연구실** 탭이 생겨요.

**돌보기 탭**
- PID 게인 읽기/쓰기 (RAM = 지금만, EEP = 전원을 꺼도 기억)
- 레지스터 직접 읽기/쓰기
- 통신 속도 변경 (바꾼 뒤엔 앱도 그 속도로 다시 연결)
- 공장 초기화 — **ID 유지 / 통신 속도 유지** 를 고를 수 있어요 (Manager 의 ID Skip / Baud Skip)

**🔬 연구실 탭** — 휴림에이텍 로봇사업부의 HerkuleX Manager 1.4 를 분석해서 필요한 기능을 옮겨 왔어요.

| 패널 | 하는 일 | Manager 에서는 |
|---|---|---|
| 📋 레지스터 표 | EEP/RAM 전체를 이름·설명과 함께 표로 보고 바로 고치기, 자동 새로고침, **RAM → EEP 저장**, Status Error / Detail 비트 표시와 **Clear** | 상세속성설정, 상태바 |
| 📈 그래프 | 목표·궤적·실제 위치, 속도, PWM, 전압, 온도를 최근 10초 실시간 그래프로 (20~100ms 주기). 시험 동작 A→B→C→B→A, 위치 제어 / 무한 회전, S_JOG / I_JOG, 힘주기·브레이크·쉬기 | 동작그래프 |
| 🏋️ 반복 점검 | 여러 서보를 A→B→C→B→A 로 계속 움직이며 허용 오차 안에 도착했는지 확인. 보낸/받은 패킷, 패킷 손실, 도착/못 도착한 동작, 동작당 시간, 최대 오차, **CSV 기록 저장** | 서보모터점검 (Aging) |
| 🖥️ 패킷 창 | 주고받는 모든 패킷을 `FF FF [size] id (cmd) {cs1 cs2} data` 형식으로 보기, 주기적인 상태 패킷 숨기기, 보낸/받은 것만 보기, 저장. 완성된 패킷 또는 ID·명령·데이터만 넣어 보내기(크기·체크섬 자동, 254 = 모두에게) | 디버그 창, Broadcast |

<p>
  <img src="docs/screenshots/7-lab-registers.png" width="49%" alt="연구실 - 레지스터 표" />
  <img src="docs/screenshots/8-lab-graph.png" width="49%" alt="연구실 - 그래프" />
  <img src="docs/screenshots/9-lab-aging.png" width="49%" alt="연구실 - 반복 점검" />
  <img src="docs/screenshots/10-lab-console.png" width="49%" alt="연구실 - 패킷 창" />
</p>

Manager 에 있지만 옮기지 않은 것: **구동프로그램(펌웨어) 업데이트** — 부트로더 프로토콜이 공개되어 있지 않고,
잘못되면 서보를 못 쓰게 될 수 있어서 넣지 않았어요. 펌웨어 업데이트는 HerkuleX Manager 로 하세요.

---

## 개발자용

### 구조
```
src/
├── core/                 # 순수 Node 모듈 — Electron 없이 테스트됨, Windows 에서도 그대로 동작
│   ├── protocol.js       # 패킷 만들기/읽기 (C++ herkulex_driver 와 바이트 단위로 동일)
│   ├── models.js         # 모델별 각도 변환표
│   ├── status.js         # LED 색, 에러 비트 → 코드 (문장은 renderer 의 i18n 에서)
│   ├── serial-bus.js     # node-serialport, 요청을 한 줄로 세우는 큐 (폴링과 명령이 섞이지 않게)
│   ├── sim-bus.js        # 패킷을 진짜로 해석하는 가상 서보 (체크섬·ACK 정책·EEP/RAM·재부팅)
│   ├── servo-client.js   # 높은 수준 API: scan, move, color, torque, changeId, gains, 레지스터 표, RAM→EEP ...
│   ├── registers.js      # EEP/RAM 레지스터 이름표 (시리즈별), 값 읽기/쓰기 변환
│   ├── aging.js          # 반복 점검 (A→B→C→B→A, 허용 오차, 통계, CSV)
│   ├── lessons.js        # 배우기 탭: 매뉴얼 수치(페이지 주석), 전원 계산기, 예제 패킷 설명
│   └── motion.js         # 기본 동작 생성(Python 과 동일 규칙), 검증, 재생기
├── main/                 # Electron main: 시리얼은 여기서만 다룸
│   ├── main.js           # 창, IPC 등록 (허용 목록에 있는 메서드만)
│   ├── servo-service.js  # 버스·폴링(100ms)·동작 재생·그래프 샘플링·패킷 기록·모든 속도 찾기 소유
│   ├── files.js          # 설정/동작 파일 (Electron 경로 API → OS 독립)
│   └── preload.js        # contextBridge: window.playground.call / files / on
└── renderer/             # 번들러 없는 ES 모듈 + CSS, CSP 로 외부 리소스 차단
    ├── js/i18n.js        # 한국어/English 문장 전부 (언어 추가 = 블록 하나 추가)
    ├── js/screens/       # connect, play, teach, care(+expert), learn(connect, power, code), lab(registers, graph, aging, console)
    └── js/widgets/       # dial(SVG), servo-card, mascot, meters
```

### 테스트
```bash
npm test                 # 프로토콜(C++ 캡처 벡터), 가상 서보, 클라이언트, 동작(Python 과 동일한지), 연구실(실제 DRS-0602 덤프), 배우기(매뉴얼 예제 패킷)
npm run screenshot       # 가상 서보로 모든 화면을 headless 로 돌며 screenshots/*.png 저장
```
`test/protocol_vectors.json` 은 C++ `herkulex_driver` 를 pty 에 연결해 캡처한 패킷이에요.
Python 패키지도 같은 파일로 테스트하므로 세 구현이 어긋나면 바로 드러나요.

### 배포
```bash
npm run icons            # build/icon.png 다시 그리기 (Pillow 필요)
npm run dist:linux       # dist/*.deb, dist/*.AppImage
npm run dist:win         # Windows 에서: dist/*Setup*.exe, *Portable*.exe
```
Windows 버전 준비 상황과 체크리스트는 [docs/WINDOWS.md](docs/WINDOWS.md) 를 보세요.

새 버전을 내려면 `package.json` 의 `version` 을 올리고 같은 이름의 태그를 푸시해요.
GitHub Actions 가 Ubuntu·Windows 설치 파일을 만들어 [Releases](https://github.com/TETRA-ROBOT/herkulex-playground/releases) 에 올려요.
```bash
git tag v0.2.0 && git push origin v0.2.0
```

## 함께 쓰면 좋은 것
- [herkulex_buddy](https://github.com/TETRA-ROBOT/herkulex_buddy) — 이 앱에서 만든 동작 파일을 ROS2·파이썬으로 재생해요.
- [HYULIM A-TECH 자료실](http://www.hovis.co.kr) — HerkuleX 매뉴얼, 3D 데이터, HerkuleX Manager.

## 라이선스
[Apache License 2.0](LICENSE). 누구나 자유롭게 쓰고, 고치고, 다시 배포할 수 있어요 (상업적 이용 포함).
배포할 때는 라이선스 사본과 저작권 표시를 함께 넣어 주세요.
