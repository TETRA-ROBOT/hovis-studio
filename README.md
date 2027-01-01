# HOVIS Studio

**서보 하나부터 로봇 한 대까지** 한 앱에서 해요. HerkuleX 서보를 화면 속에서 돌려 보고, 춤을 만들어 3D 로봇에 입히고, 블록으로 프로그래밍하고, HOVIS 휴머노이드(Lite·Fighter)와 로봇팔을 움직여요. 서보도 로봇도 없어도 **가상 서보와 가상 로봇**으로 모두 연습할 수 있어요. 한국어와 영어로 볼 수 있고, Windows, Ubuntu, [Android 휴대폰](docs/android.md)에서 돌아가요.

![처음 화면: 서보 하나에서 로봇 한 대까지 여섯 단계가 한 줄에 꽂힌 서보로 그려져 있어요](docs/images/home.png)

**[⬇️ 최신 버전 내려받기](../../releases/latest)** · 설치한 다음부터는 앱이 새 버전을 알려 주고 바로 업데이트해요.

위쪽 메뉴는 왼쪽에서 오른쪽으로 갈수록 어려워져요.

| 메뉴 | 하는 일 |
|---|---|
| 🏠 **처음** | 다음에 무엇을 해 볼지 여섯 단계로 알려 줘요. 해 본 단계에는 표시가 남아요. |
| 🎮 **놀이터** | 서보와 친해지는 곳. 놀기, 동작 만들기, 돌보기, 배우기, 그리고 전문가용 연구실이 있어요. ([자세히](docs/playground.md)) |
| 🛠️ **스튜디오** | 3D 로봇의 모션을 만들고 로봇(DRC-005T)에 넣어요. 조립하기, 모션, 블록 코딩, 로봇에 넣기, 영점 보정. |
| 🦾 **로봇** | 로봇 한 대를 통째로 움직여요. 관절 조절(HOVIS Lite, Arm S)과 HOVIS 관제. |

| 기능 | 설명 |
|---|---|
| 🎮 놀이터 | 다이얼을 돌리면 서보가 따라 돌아요. LED 색, 바퀴 모드, 자세를 찰칵 찍어 춤 만들기, 건강 검진, 번호 바꾸기, 그림으로 배우기까지 있어요. 가상 서보로 똑같이 연습할 수 있어요. |
| 🤖 3D 로봇에 입히기 | 놀이터에서 만든 춤을 스튜디오의 3D 로봇이 춰요. 서보 수가 맞는 로봇을 골라 주고, 관절이 못 가는 자세는 갈 수 있는 데까지만 가게 고쳐 줘요. |
| 🔧 조립하기 | 내장 가상 로봇을 단계별 3D 조립 순서로 보여줘요. 새로 붙는 부품이 파랗게 빛나고, 서보 ID 표와 초보자 안내, 시범 동작이 있어요. "이 동작으로 모션 만들기"로 시범 동작을 바로 고쳐 볼 수 있어요. |
| 🎬 모션 만들기 | 3D 로봇의 관절을 슬라이더나 마우스로 움직여 자세를 만들고, 프레임(자세 + 시간)을 이어 모션을 만들어요. 재생·반복·스크럽·좌우 대칭·기본 자세를 지원해요. |
| 📂 DR-SIM 호환 | DR-SIM 의 로봇 파일(`.dhf`)과 3D 부품(`.dat`)을 그대로 읽고, 모션 파일(`.dmt`)을 읽고 써요. DR-SIM 이 만든 `.dmt` 를 열었다 저장하면 바이트까지 똑같아요. |
| 🧩 블록 프로그래밍 | Blockly 블록으로 "모션 재생", "관절 움직이기", "기다리기", "반복" 등을 조립해 3D 로봇으로 먼저 실행해 봐요. |
| ⬇️ 로봇에 넣기 | USB 케이블로 연결한 DRC-005T 에 모션을 직접 다운로드하고, 로봇에 저장된 모션·태스크를 실행/정지해요. 힘주기·힘빼기도 돼요. |
| 🤖 진짜 로봇과 같이 움직이기 | 체크하면 3D 로봇이 먼저 실제 로봇과 같은 자세가 되고, 그다음부터 3D 로봇을 움직일 때 실제 로봇도 따라 움직여요. 처음에 자세가 많이 다르면 천천히 따라와요. 고른 모델과 다른 로봇이 연결돼 있으면 움직이지 않고 알려 줘요. |
| 🔍 로봇 찾기 | 컴퓨터에 꽂힌 포트를 하나씩 확인해서 로봇(DRC-005T)이 대답하는 포트와 통신 속도로 바로 연결해요. 상태만 물어봐서 로봇은 움직이지 않아요. |
| 🤖 진짜 로봇으로 자세 만들기 | 모션 탭의 순서 안내를 따라 연결 → 힘빼기 → 손으로 자세 잡기 → 📥 현재 자세 읽기(바로 프레임 추가) → 힘주기 를 버튼으로 해요. 읽기는 DR-SIM 의 로봇 자세 캡처와 같은 방식이에요. |
| 🧪 가상 로봇 | 로봇이 없어도 "가상 로봇"으로 연결해 다운로드 과정을 연습할 수 있어요. |
| 🎚️ 관절 조절 | 로봇 정의 파일이 있는 로봇이면 무엇이든 3D 로 보여 주고 관절을 하나씩 또는 한꺼번에 움직여요. 각도 범위를 넘는 명령은 보내지 않아요. 서보 두 개가 함께 움직이는 관절(Arm S 어깨)도 서보마다 상태를 보여 줘요. |
| 🛰️ 관제 | ROS 2 패키지 [herkulex_buddy](https://github.com/TETRA-ROBOT/herkulex_buddy) 를 켠 HOVIS Lite·Fighter 여러 대를 Wi-Fi 로 연결해서 걷기 조종, 지도 그리기(SLAM), 지도에서 목표점을 찍어 걸어가기(nav2), 걸음 보정, 배터리·서보 상태 보기, 모션 실행을 해요. |
| 🎯 영점 보정 | 혼을 끼울 때 톱니 하나만큼 틀어진 관절을 고쳐요. 로봇을 3D 와 같은 자세로 잡고 읽으면 서보마다 틀어진 만큼을 서보 안(EEP)에 저장해요. USB 로 연결한 로봇이나 관제에 연결한 로봇 모두 돼요. |
| ⬆️ 업데이트 | 앱을 켜면 GitHub 릴리즈에서 새 버전을 확인하고, 바뀐 점을 보여 준 다음 버튼 하나로 내려받아 설치해요. |

## 화면 둘러보기

### 🎮 놀이터
**가상 서보로 바로 시작**을 누르면 화면 속 서보 셋이 나와요. 다이얼을 돌리고, 불을 켜고, 자세를 찰칵 찍어 춤을 만들어요. 진짜 서보는 USB 선으로 이어요. 모든 화면과 단축키는 [docs/playground.md](docs/playground.md) 에 있어요.

![놀이터의 놀기 화면: 가상 서보 토토, 콩이, 별이의 다이얼과 LED 색 단추](docs/images/play.png)

춤을 만들었으면 **🤖 3D 로봇에 입혀 보기**를 눌러 보세요. 스튜디오의 모션이 돼서 프레임마다 고칠 수 있어요.

### 🔧 조립하기
가상 로봇을 한 단계씩 조립해요. 이번 단계에 붙는 부품은 파랗게 빛나고, 오른쪽에 무엇을 어떤 순서로 붙이는지 쓰여 있어요.

![조립하기 탭: 오른다리를 만드는 5단계, 새로 붙는 부품이 파랗게 보여요](docs/images/build.png)

### 🎬 모션
관절 슬라이더나 3D 로봇을 움직여 자세를 만들고, 아래쪽 타임라인에 프레임(자세 + 시간)으로 이어 붙여요. ▶ 재생으로 바로 확인해요.

![모션 탭: 3D 휴머노이드와 관절 슬라이더, 아래쪽에 프레임 타임라인](docs/images/motion.png)

### 🧩 블록 코딩
블록을 끼워 맞춰 "인사하기 3번 → 팔 올리기 → 기다리기" 같은 프로그램을 만들고, 3D 로봇으로 먼저 실행해 봐요.

![블록 코딩 탭: 3회 반복 안에 모션 실행, 관절 움직이기, 기다리기 블록](docs/images/blocks.png)

### ⬇️ 로봇에 넣기
USB 로 연결한 로봇(DRC-005T)에 고른 모션을 0번부터 넣어요. 넣은 다음 로봇에 저장된 모션 목록을 다시 읽어 보여 줘요.

![로봇에 넣기 탭: 모션 2개를 넣고 로봇에 저장된 목록이 보여요](docs/images/download.png)

### 🎯 영점 보정
로봇을 3D 와 같은 자세로 잡고 읽으면, 틀어진 서보가 주황색으로 골라져요. ✅ 맞추기를 누르면 차이가 0 이 되고 보정 값이 서보 안에 저장돼요.

![영점 보정 탭: 서보 13개의 영점을 맞춰서 차이가 모두 0.0° 가 됐어요](docs/images/calib.png)

### 🎚️ 관절 조절
로봇을 고르고 **🧪 가상 로봇으로 연습**을 누른 다음 슬라이더를 움직이면 로봇이 따라와요. 초록 손잡이는 가야 할 곳, 검은 표시는 지금 있는 곳이에요. 스페이스바를 누르면 바로 멈춰요.

![관절 조절 화면: 서보 두 개가 어깨를 함께 움직이는 로봇팔 Arm S](docs/images/joints-arm.png)

![관절 조절 화면: 관절 20개짜리 HOVIS Lite](docs/images/joints-lite.png)

아직 아무도 확인하지 못한 값(Arm S 의 서보 번호, 방향, 영점)은 **미확인**이라고 보여 줘요.

### 🛰️ 관제
여러 대의 HOVIS 를 지도 위에서 보고 조종해요. 🎯 목표점을 찍으면 nav2 가 찾은 길(초록 점선)을 따라 걸어가요.

![관제 탭: 그린 지도 위에 로봇 화살표, 지나온 길, 목표점까지의 초록 점선](docs/images/fleet-goal.png)

📏 걸음 보정으로 걷기 모션 한 번에 실제로 얼마나 가는지 재서 로봇에 저장해요. 라이다가 있으면 거리가 저절로 채워져요.

![걸음 보정: 앞으로 5걸음을 걷고 잰 거리와 시간이 채워졌어요](docs/images/fleet-walk.png)

### ⬆️ 업데이트
앱을 켜면 GitHub 릴리즈에서 새 버전을 확인해요. 새 버전이 있으면 무엇이 바뀌었는지 보여 주고, 버튼 하나로 내려받아 설치해요. 위쪽 오른쪽 끝의 버전 단추(예: `v0.6.1`)를 누르면 언제든 직접 확인할 수 있어요.

![업데이트 창: 새 버전 v0.6.2 의 바뀐 점과 내려받고 설치 버튼](docs/images/update.png)

| 설치한 방법 | 업데이트하면 |
|---|---|
| Windows 설치판 (`Setup`) | 새 설치 프로그램을 받아요. 앱이 닫히면 설치 프로그램이 켜져요. |
| Windows 설치 없이 (`Portable`) | 새 버전 파일을 지금 파일 옆에 받아요. 앱이 닫히면 새 버전이 켜져요. 옛 파일은 지워도 돼요. |
| Ubuntu `AppImage` | 새 AppImage 를 지금 파일 옆에 받아요. 앱이 닫히면 새 버전이 켜져요. |
| Ubuntu `deb` | `.deb` 를 내려받기 폴더에 받고 설치 창을 열어 줘요. |

내려받은 파일은 GitHub 이 알려 준 sha256 값과 맞는지 확인한 다음에 실행해요. 앱을 켤 때 확인하지 않으려면 업데이트 창의 "앱을 켤 때마다 새 버전 확인" 을 끄세요.

## 📱 Android 버전

휴대폰에서도 **PC 와 같은 화면**(놀이터, 스튜디오, 관절 조절, 관제)을 써요. 첫 화면과 메뉴도 같고, **🦾 로봇** 안에 휴대폰에만 있는 **🕹️ 리모컨** 이 더 있어요: 블루투스나 USB 케이블로 HOVIS 를 조종하는 패드, 파이터, 모션 실행, Lite 관제, 지도·자율주행, 집기. 로봇이 없어도 가상 로봇으로 모두 해 볼 수 있어요. 따로 있던 [HOVIS 앱](https://github.com/TETRA-ROBOT/hovis-app)이 0.6.0 부터 여기로 합쳐졌어요.

<p align="center">
  <img src="docs/images/android/home.png" width="190" alt="Android 버전의 첫 화면: PC 버전과 같은 보리와 서보 여섯 개">
  <img src="docs/images/android/studio-play.png" width="190" alt="놀이터: 멈춤 단추와 신나는 동작, 가상 서보 토토의 다이얼">
  <img src="docs/images/android/studio-motion.png" width="190" alt="모션: 위에는 3D 로봇, 아래에는 관절 슬라이더와 프레임">
  <img src="docs/images/android/studio-fleet.png" width="190" alt="관제: 그린 지도 위의 로봇과 목표점까지의 초록 점선">
</p>

서보와 제어기는 휴대폰에 **USB-시리얼 변환기 + OTG 젠더**로 꽂고, 관제는 Wi-Fi 로 이어요. DR-SIM 로봇 모델은 휴대폰에 복사해 둔 DR-SIM 폴더를 고르면 읽어요. 설치와 연결 방법은 [docs/android.md](docs/android.md) 에 있어요.

## 내장 가상 로봇 (설치 없이 바로)

로봇 목록의 **가상 로봇** 묶음에 들어 있어요. 모양은 이 앱이 직접 그린 단순한 도형이고, 관절 수와 ID 배치는 각 키트의 조립 설명서와 같아요.

| 자유도 | 로봇 |
|---|---|
| 1 | 서보 하나, 자동개폐기, 풍차 |
| 2 | 차단기, 카메라 팬틸트 (HerkuleX ROS 2 예제) |
| 3 | 그리퍼 |
| 4·5 | 보행로봇, 장애물 피하기 |
| 7 | 덤프트럭, 집게벌레, 로봇팔 + 그리퍼 (HerkuleX ROS 2 예제) |
| 8·9·12 | 포크레인, 4족 보행, 6족 보행, 변신 바퀴·보행 로봇 |
| 16·18·20 | 휴머노이드 (HOVIS Lite 구성) |

가상 로봇도 "로봇에 넣기"로 DRC-005T 에 모션을 넣을 수 있어요.

## 🛰️ 관제 (ROS 2)

테트라 관제처럼 로봇의 지도와 자리를 보면서 조종해요. 로봇 쪽은 [herkulex_buddy](https://github.com/TETRA-ROBOT/herkulex_buddy) 의 `hovis_node` 가 맡고, 앱은 rosbridge(웹소켓, 9090번)로 이야기해요.

```
HOVIS Studio ──Wi-Fi(rosbridge 9090)──> 로봇 컴퓨터 (Ubuntu 24.04 + ROS 2 Jazzy, 라즈베리파이 등)
                                          ├ hovis_node  ──USB──> DRC-005T ──> 서보
                                          ├ 라이다 드라이버 (/scan)
                                          ├ slam_toolbox (지도 그리기 누르면 켜져요)
                                          └ nav2 (길찾기, 지도 그리기나 저장한 지도로 켜져요)
```

1. 로봇 컴퓨터에서 `ros2 launch herkulex_buddy hovis.launch.py robot:=lite port:=/dev/ttyUSB0` (Fighter 는 `robot:=fighter`). 로봇 없이 연습하려면 `port:=sim` — 가상 로봇이 가상 방을 걸어요.
2. 앱의 **🛰️ 관제** 탭 → **➕ 로봇 추가** → 로봇 컴퓨터 주소(예: `192.168.0.10`)를 적어요. 여러 대를 추가할 수 있어요.
3. 걷기 조종은 화살표 버튼을 누르고 있거나 키보드 W·A·S·D(앞뒤·돌기), Q·E(옆걸음), 스페이스(멈춤)를 써요.
4. **▶ 지도 그리기 시작** → 방을 천천히 한 바퀴 → **💾 로봇에 저장**(`~/hovis_maps/이름.yaml`, nav2 형식) 또는 **🖼️ 그림 저장**(PNG).
5. **목표점으로 걸어가기**: 지도 위의 **🎯 목표점** 을 누르고 지도에서 갈 곳을 눌러요. 누른 채 끌면 도착해서 볼 방향이에요. 초록 점선이 nav2 가 찾은 길이에요. 지도를 그리는 중에도 되고, 저장한 지도로 하려면 **🧭 길찾기** 에서 지도를 골라 **▶ 이 지도로 길찾기** → **📍 내 위치** 로 로봇이 있는 곳과 보는 방향을 알려 준 다음 목표점을 찍어요. 화살표로 조종하거나 **✖ 이동 취소** 를 누르면 멈춰요.
6. **걸음 보정**: 걷기 모션 한 번에 실제로 얼마나 가는지 재요. **📏 걸음 보정** 에서 걷기를 고르고 **▶ 걸어 보기**(예: 5걸음) → 라이다가 있으면 움직인 거리와 회전이 자동으로 채워지고, 없으면 줄자로 잰 값을 적어요 → **💾 로봇에 저장**. 모션 한 번의 시간은 로봇이 실제로 걸린 시간을 재서 채워 줘요. 저장한 값은 로봇 컴퓨터의 `~/.hovis/lite_walks.json` 에 남고 다음에 켤 때도 써요.

### 🎯 영점 보정

1. **스튜디오 → 🎯 영점 보정** 으로 가서, 오른쪽 위 로봇 목록에서 내 로봇과 같은 모델을 골라요. 그다음 USB 로 연결한 로봇이나 관제에 연결한 로봇을 골라요.
2. **😴 힘빼기** → 로봇을 3D 와 똑같은 자세(기본 자세)로 손으로 잡아요.
3. **📥 지금 자세 읽기** → 3D 와 다른 서보가 골라져요 (주황색).
4. 자세를 그대로 잡은 채 **✅ 고른 서보 영점 맞추기** → 서보마다 보정 값이 서보 안에 저장돼요. 혼이 톱니 하나보다 더 틀어졌으면(DRS-0101 은 약 ±41°) 혼을 다시 끼우라고 알려 줘요.
5. **💪 힘주기**, **🧍 기본 자세로 보내기** 로 확인해요. 되돌리려면 서보를 고르고 **↺ 보정 지우기**.

보정 값은 HerkuleX 서보의 Calibration Difference 레지스터(DRS-0101/0201/0401/0601: EEP 53·RAM 47, DRS-0102/0402/0602: EEP 52·RAM 46)에 들어가요. 서보마다 값의 방향이 반대일 수 있어서, 써 본 다음 다시 읽어서 맞는 방향을 골라요.

알아둘 것

- HOVIS 는 바퀴가 없어서 **로봇에 넣어 둔 걷기 모션**(앞·뒤·왼쪽/오른쪽 돌기·옆걸음)을 실행해서 걸어요. 모션 번호와 한 번에 가는 거리를 로봇 컴퓨터의 `config/hovis_lite.yaml`(`hovis_fighter.yaml`)에 적어 주세요. 들어 있는 값은 예시예요.
- 지도를 그리려면 로봇에 2D 라이다가 있어야 해요 (드라이버가 `/scan`, frame `laser` 를 내면 돼요). 라이다가 없어도 조종·상태 보기·모션 실행은 돼요.
- 길찾기(nav2)는 로봇 컴퓨터에 `sudo apt install ros-jazzy-navigation2 ros-jazzy-nav2-bringup` 이 있어야 해요. HOVIS 는 한 걸음씩 걸어서 느리고(초당 약 5cm) 제자리에서 도는 게 편해서, 이에 맞춘 설정(`config/hovis_nav2.yaml`)을 써요.
- 걸음 보정을 하지 않으면 지도 위 자리와 길찾기가 어긋나기 쉬워요. 걷기 모션을 바꿨으면 다시 해 주세요.
- 로봇도 ROS 도 없이 해 보려면 관제 화면의 **🧪 가상 HOVIS 로 연습하기**를 누르세요. 벽과 가구를 돌아서 목표점까지 걸어가고, 걸음이 설정보다 15% 짧아서 걸음 보정도 연습할 수 있어요. 다른 컴퓨터에서 흉내 내려면 `node scripts/fake-hovis.js` 를 켜고 그 컴퓨터의 주소를 적어요.

## 🎚️ 로봇 더하기

관절 조절 화면은 로봇을 이름으로 알지 않아요. 관절, 서보, 각도 범위, 자세, 모양을 모두 **로봇 정의 파일**에서 읽어요. 원본은 `hovis_buddy` 저장소(아직 GitHub 에 없어요)의 `robots/` 에 있고, 형식과 새 로봇을 넣는 순서도 그곳의 README 에 있어요.

- **써 보기만 할 때**: 관절 조절 화면의 **➕ 폴더 더하기**로 `robot.yaml` 이 든 폴더를 골라요. 로봇 카드의 **×** 를 누르면 목록에서 빠져요. 파일은 그대로 남아요.
- **앱에 넣을 때**: `hovis_buddy` 를 이 폴더 옆에 두고 `npm run robots:sync` 를 실행해요. 파일에 틀린 곳이 있으면 몇 번째 줄인지 알려 주고 아무것도 복사하지 않아요. `src/robots/` 는 이 명령이 만드는 복사본이라 손으로 고치지 않아요.

진짜 로봇과는 rosbridge 로 이야기해요. 쓰는 ROS 이름은 `src/core/robot-ros.js` 한 곳에 있어요. **로봇 쪽 ROS 패키지는 아직 없어요.** 지금은 가상 로봇으로만 움직일 수 있어요.

## 🌐 브라우저로 보기

VS Code Remote-SSH 처럼 다른 컴퓨터에서 개발하면 앱 창이 그 컴퓨터 화면에 떠요. 그럴 때는 브라우저로 볼 수 있어요.

```bash
npm run preview          # http://localhost:4273 (쓰는 중이면 다음 번호)
npm run preview -- 4300  # 번호 고르기
```

VS Code 가 이 번호를 내 컴퓨터로 이어 줘요(포트 탭). 미리보기는 **가상 서보와 가상 로봇만** 쓰고, 켠 컴퓨터에서만 열려요. 비밀번호는 없어서, 그 컴퓨터에 로그인한 다른 사람도 열 수 있어요. 파일 열기와 저장은 앱에서만 돼요.

## DR-SIM 폴더 (HOVIS 3D 모델)

HOVIS 로봇의 3D 모델은 휴림에이텍 로봇사업부의 DR-SIM 에 들어 있는 파일을 써요. **이 앱에는 들어 있지 않아요.** DR-SIM 을 설치한 다음 **스튜디오** 위쪽의 **📁 DR-SIM** 단추로 설치 폴더를 골라 주세요. 앱이 아래 로봇들을 찾아서 목록에 보여 줘요.

- HOVIS Lite (20·19·18·16축), HOVIS Fighter

**HOVIS Fighter 는 DR-SIM 1.5 영문판(또는 일본어판, 1.5.0~1.5.3)에만 들어 있어요.** 한국어 "DR-SIM Setup ver 1.5" 압축 파일 안에는 실제로 1.4 설치 파일이 들어 있어서 Fighter 가 없어요. 이때 로봇 목록에는 Fighter 가 회색으로 보여요. 영문판을 설치한 다음 그 폴더도 골라 주세요 (폴더는 여러 개 골라도 돼요).

단종된 HOVIS Eco Plus, HOVIS Genie, GENIBO SD·Edu 는 목록에서 뺐어요.

DR-SIM 설치 파일은 [휴림에이텍 사용자 가이드](http://www.hovis.co.kr)의 소프트웨어 메뉴에 있어요. 설치 폴더 이름은 예전 회사 이름(`Dongbu Robot`)으로 만들어져요.

## 설치

[Releases](../../releases) 에서 받으세요. v0.5.0 부터는 앱이 새 버전을 알려 주고 직접 업데이트해요 (그 전 버전은 한 번만 직접 받아 주세요).

| 파일 | 대상 |
|---|---|
| `HOVIS.Studio-Setup-x.y.z.exe` | Windows 설치판 |
| `HOVIS.Studio-Portable-x.y.z.exe` | Windows, 설치 없이 실행 |
| `hovis-studio_x.y.z_amd64.deb` | Ubuntu 설치판 |
| `HOVIS.Studio-x.y.z-x86_64.AppImage` | Ubuntu, 설치 없이 실행 |
| `HOVIS.Studio-Android-x.y.z.apk` | Android 7.0 이상 휴대폰 |

코드 서명이 없어서 Windows 에서 처음 실행할 때 SmartScreen 경고가 떠요. Ubuntu 에서는 시리얼 포트를 쓰려면 `sudo usermod -aG dialout $USER` 후 다시 로그인하세요.

## 로봇에 넣을 때 알아둘 것

- 로봇 쪽은 **DRC-005T 제어기**예요. 기본 통신 속도는 115200 bps 예요.
- 다운로드하면 **로봇에 있던 모션 목록이 지워지고** 고른 모션이 0번부터 다시 저장돼요. 모션 번호는 DR-Visual Logic 과 리모컨에서 쓰는 번호와 같아요.
- 다운로드 중에는 케이블을 빼거나 전원을 끄지 마세요. 끊기면 모션만 다시 넣으면 돼요.
- 모션 이름은 로봇 안에 영문으로만 저장돼서, 한글은 빠지고 저장돼요.

## 아직 안 되는 것

- **태스크(DR-Visual Logic 프로그램) 다운로드**: 로봇에 있는 태스크를 실행·정지하는 것만 돼요. 블록 프로그램은 앱 안에서(3D 로봇 또는 "진짜 로봇도 같이 움직이기") 실행돼요.
- **관절 조절로 진짜 로봇 움직이기**: 로봇 쪽 ROS 패키지(hovis_buddy)가 아직 없어요. Arm S 는 서보 번호·방향·영점도 아직 정해지지 않았어요.
- **관제의 실제 ROS 검증**: 길찾기(nav2)·지도 그리기(slam_toolbox)는 가짜 로봇과 ROS 를 흉내 낸 시험으로만 확인했어요. 실제 ROS 2 Jazzy 와 로봇에서는 아직 시험하지 못해서, nav2 설정은 로봇에 맞춰 고쳐야 할 수 있어요.
- **실제 로봇 검증**: 다운로드 절차는 DR-SIM 을 분석해 그대로 구현했고 가상 로봇으로 시험했지만, 실제 DRC-005T 로봇에서는 아직 시험하지 못했어요. 처음 쓰실 때는 중요한 모션을 DR-SIM 으로 백업해 두세요.
- **Windows 에서 켜 보기**: 놀이터를 합친 지금 버전은 Ubuntu 에서만 시험했어요. Windows 와 설치 파일로 만든 앱에서는 아직 확인하지 못했어요. 화면 배율이 125%, 150% 일 때의 다이얼과 카드 크기도요.

## 더 알아보기

| 용도 | 주소 |
|:--|:--|
| 제품 소개·데모 | [tetra-robot.github.io](https://tetra-robot.github.io/) |
| HOVIS·HerkuleX 자료실 | [hovis.co.kr](http://www.hovis.co.kr) |
| 홈페이지 | [www.hyulimatech.co.kr](https://hyulimatech.co.kr/) |
| YouTube | [채널 바로가기](https://www.youtube.com/channel/UCZTXzgIu6t9ZUQBHAdPTGMg) |

PC에서 보고 있으면 휴대폰 카메라로 찍어서 바로 열 수 있어요. 앱의 처음 화면에도 있어요.

<table>
  <tr>
    <td align="center"><a href="https://tetra-robot.github.io/"><img src="src/renderer/images/qr/tetra.svg" alt="제품 소개·데모 QR 코드" width="164"></a><br><sub>제품 소개·데모</sub></td>
    <td align="center"><a href="http://www.hovis.co.kr"><img src="src/renderer/images/qr/hovis.svg" alt="HOVIS·HerkuleX 자료실 QR 코드" width="164"></a><br><sub>HOVIS·HerkuleX 자료실</sub></td>
    <td align="center"><a href="https://hyulimatech.co.kr/"><img src="src/renderer/images/qr/hyulim.svg" alt="휴림에이텍 홈페이지 QR 코드" width="164"></a><br><sub>휴림에이텍 홈페이지</sub></td>
    <td align="center"><a href="https://www.youtube.com/channel/UCZTXzgIu6t9ZUQBHAdPTGMg"><img src="src/renderer/images/qr/youtube.svg" alt="YouTube 채널 QR 코드" width="164"></a><br><sub>YouTube 채널</sub></td>
  </tr>
</table>

## 개발

```bash
npm install
npm start                # 앱 실행
npm run start:virtual    # 앱 실행, 가상 장치만: 진짜 시리얼 포트도 네트워크의 로봇도 열지 않아요
npm run start:sim        # 앱 실행, 놀이터에서 가상 서보로 바로 시작 (진짜 포트도 쓸 수 있어요)
npm run preview          # 브라우저로 보기, 가상 장치만
npm test                 # 테스트 (HOVIS_DRSIM_DIR 를 DR-SIM 폴더로 두면 실제 파일 테스트도 돌아가요)
npm run robots:sync      # ../hovis_buddy/robots 를 검사하고 src/robots 로 복사 (-- --check 는 비교만)
npm run fake-robot       # 관절 조절용 가짜 로봇 컴퓨터 (127.0.0.1:9191)
npm run fake-hovis       # 관제용 가짜 HOVIS
node scripts/walkthrough.js <폴더>   # 주요 화면을 자동으로 조작·검사하고 사진 저장
npm run dist:win         # Windows 설치 파일 (Windows 에서)
npm run dist:linux       # Ubuntu 설치 파일 (Linux 에서)
```

Windows 파일에 서명하려면 인증서를 `CSC_LINK`, 비밀번호를 `CSC_KEY_PASSWORD` 환경 변수에 넣고 `npm run dist:win` 을 실행해요. 아직 해 본 적은 없어요.

| 폴더 | 내용 |
|---|---|
| `src/core/` | 화면과 상관없는 계산: 파일 형식(`dhf.js`, `dat.js`, `dmt.js`), 기구학(`design.js`), 타임라인, **HerkuleX 프로토콜(`herkulex.js`, 앱 전체에 하나)**, DRC 명령(`drc.js`), 부트로더(`bootloader.js`), 조립 키트(`kit.js`), rosbridge 클라이언트(`rosbridge.js`), 지도(`gridmap.js`), 영점 보정(`calibration.js`), 업데이트 판단(`update.js`), 놀이터 동작 → 모션(`motion-bridge.js`) |
| `src/core/servo/` | 서보 하나하나: 모델, 레지스터, 명령(`servo-client.js`), 가상 서보(`sim-bus.js`), 동작 재생, 반복 점검, 수업 내용 |
| `src/core/robot-*.js` | 로봇 정의 파일 읽기와 규칙 검사(`robot-def.js`), 관절 각도 → 3D 자리(`robot-fk.js`), ROS 이름과 단위(`robot-ros.js`) |
| `src/main/` | 메인 프로세스. 서비스를 모두 만드는 `backend.js`, 시리얼 포트마다 주인을 하나로 지키는 `port-owner.js`, 놀이터 서보(`servo-service.js`), 스튜디오(`studio-service.js`, `drc-link.js`), 관절 조절(`robots.js`), 관제(`fleet.js`), 업데이트(`updater.js`) |
| `src/sim/` | 가상 로봇, 가상 HOVIS, 둘이 쓰는 작은 rosbridge 서버 |
| `src/robots/` | 로봇 정의 파일의 복사본 (`npm run robots:sync` 가 만들어요) |
| `src/kits/` | 내장 가상 로봇 (JSON: 링크 트리, 조립 단계, 시범 동작) |
| `src/renderer/` | 화면. 틀과 처음 화면(`js/shell.js`, `js/home.js`), 놀이터(`js/playground/`), 스튜디오(`js/app.js` 와 `*-tab.js`), 관절 조절(`js/robots/`). 스튜디오의 영어는 `js/studio-en.js` 에 한국어 문장을 열쇠로 적어요 |
| `android/` | Android 버전 (Kotlin + Jetpack Compose). 빌드 방법은 [docs/android.md](docs/android.md#개발) |
| `scripts/` | 개발용: 미리보기, 가짜 로봇, 화면 검사, 가짜 릴리즈 |

관련 프로젝트: 이 앱의 놀이터가 된 [HerkuleX Playground](https://github.com/TETRA-ROBOT/herkulex-playground), Android 버전이 된 [HOVIS 앱](https://github.com/TETRA-ROBOT/hovis-app), ROS 2 드라이버 [herkulex_buddy](https://github.com/TETRA-ROBOT/herkulex_buddy).

## 라이선스

[Apache-2.0](LICENSE). DR-SIM 의 로봇 파일과 3D 데이터는 휴림에이텍 로봇사업부의 자료라 이 저장소에 포함하지 않아요.
