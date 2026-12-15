# HOVIS Studio

HOVIS 휴머노이드(Lite·Eco Plus·Genie·Fighter)와 GENIBO 의 모션을 **3D 로 만들고, 시뮬레이션하고, 블록으로 프로그래밍해서 로봇(DRC-005T)에 바로 넣는** 데스크톱 앱이에요. Windows 와 Ubuntu 에서 돌아가요.

| 기능 | 설명 |
|---|---|
| 🎬 모션 만들기 | 3D 로봇의 관절을 슬라이더나 마우스로 움직여 자세를 만들고, 프레임(자세 + 시간)을 이어 모션을 만들어요. 재생·반복·스크럽·좌우 대칭·기본 자세를 지원해요. |
| 📂 DR-SIM 호환 | DR-SIM 의 로봇 파일(`.dhf`)과 3D 부품(`.dat`)을 그대로 읽고, 모션 파일(`.dmt`)을 읽고 써요. DR-SIM 이 만든 `.dmt` 를 열었다 저장하면 바이트까지 똑같아요. |
| 🧩 블록 프로그래밍 | Blockly 블록으로 "모션 재생", "관절 움직이기", "기다리기", "반복" 등을 조립해 3D 로봇으로 먼저 실행해 봐요. |
| ⬇️ 로봇에 넣기 | USB 케이블로 연결한 DRC-005T 에 모션을 직접 다운로드하고, 로봇에 저장된 모션·태스크를 실행/정지해요. 힘주기·힘빼기도 돼요. |
| 🤖 진짜 로봇과 같이 움직이기 | 체크하면 3D 로봇을 움직일 때 실제 로봇도 따라 움직여요. |
| 🧪 가상 로봇 | 로봇이 없어도 "가상 로봇"으로 연결해 다운로드 과정을 연습할 수 있어요. |

## 준비물: DR-SIM 폴더

HOVIS 로봇의 3D 모델은 휴림에이텍 로봇사업부의 DR-SIM 에 들어 있는 파일을 써요. **이 앱에는 들어 있지 않아요.** DR-SIM 을 설치한 다음 앱 위쪽의 **📁 DR-SIM 폴더** 버튼으로 설치 폴더를 골라 주세요. 앱이 아래 로봇들을 찾아서 목록에 보여 줘요.

- HOVIS Lite (20·19·18·16축), HOVIS Fighter, HOVIS Eco Plus (단종)
- HOVIS Genie (단종): DR-SIM for Genie 폴더도 함께 골라 주세요.
- GENIBO SD·Edu (단종): 공개된 3D 데이터가 없어서 앱에 들어 있는 간단한 모델로 시뮬레이션만 해요.

DR-SIM 설치 파일은 [휴림에이텍 사용자 가이드](https://hovis.co.kr)의 소프트웨어 메뉴에 있어요. 설치 폴더 이름은 예전 회사 이름(`Dongbu Robot`)으로 만들어져요.

## 설치

[Releases](../../releases) 에서 받으세요.

| 파일 | 대상 |
|---|---|
| `HOVIS.Studio-Setup-x.y.z.exe` | Windows 설치판 |
| `HOVIS.Studio-Portable-x.y.z.exe` | Windows, 설치 없이 실행 |
| `hovis-studio_x.y.z_amd64.deb` | Ubuntu 설치판 |
| `HOVIS.Studio-x.y.z-x86_64.AppImage` | Ubuntu, 설치 없이 실행 |

코드 서명이 없어서 Windows 에서 처음 실행할 때 SmartScreen 경고가 떠요. Ubuntu 에서는 시리얼 포트를 쓰려면 `sudo usermod -aG dialout $USER` 후 다시 로그인하세요.

## 로봇에 넣을 때 알아둘 것

- 로봇 쪽은 **DRC-005T 제어기**예요. 기본 통신 속도는 115200 bps 예요.
- 다운로드하면 **로봇에 있던 모션 목록이 지워지고** 고른 모션이 0번부터 다시 저장돼요. 모션 번호는 DR-Visual Logic 과 리모컨에서 쓰는 번호와 같아요.
- 다운로드 중에는 케이블을 빼거나 전원을 끄지 마세요. 끊기면 모션만 다시 넣으면 돼요.
- 모션 이름은 로봇 안에 영문으로만 저장돼서, 한글은 빠지고 저장돼요.

## 아직 안 되는 것

- **태스크(DR-Visual Logic 프로그램) 다운로드**: 로봇에 있는 태스크를 실행·정지하는 것만 돼요. 블록 프로그램은 앱 안에서(3D 로봇 또는 "진짜 로봇도 같이 움직이기") 실행돼요.
- **GENIBO 실제 로봇 연결**: 통신 방식이 공개되어 있지 않아 시뮬레이션만 돼요.
- **실제 로봇 검증**: 다운로드 절차는 DR-SIM 을 분석해 그대로 구현했고 가상 로봇으로 시험했지만, 실제 DRC-005T 로봇에서는 아직 시험하지 못했어요. 처음 쓰실 때는 중요한 모션을 DR-SIM 으로 백업해 두세요.

## 개발

```bash
npm install
npm start          # 앱 실행
npm test           # 테스트 (HOVIS_DRSIM_DIR 를 DR-SIM 폴더로 두면 실제 파일 테스트도 돌아가요)
npm run dist:win   # Windows 설치 파일 (Windows 에서)
npm run dist:linux # Ubuntu 설치 파일 (Linux 에서)
```

| 폴더 | 내용 |
|---|---|
| `src/core/` | 파일 형식(`dhf.js`, `dat.js`, `dmt.js`), 기구학(`design.js`), 타임라인, DRC 명령(`drc.js`), 부트로더(`bootloader.js`), GENIBO 모델 |
| `src/main/` | Electron 메인 프로세스, 시리얼 연결(`drc-link.js`), DR-SIM 폴더 찾기(`library.js`) |
| `src/renderer/` | 화면: 3D 뷰어(three.js), 모션 편집, 블록(Blockly), 로봇에 넣기 |

관련 프로젝트: 서보 하나를 다루는 [HerkuleX Playground](https://github.com/TETRA-ROBOT/herkulex-playground), ROS 2 드라이버 [herkulex_buddy](https://github.com/TETRA-ROBOT/herkulex_buddy).

## 라이선스

[Apache-2.0](LICENSE). DR-SIM 의 로봇 파일과 3D 데이터는 휴림에이텍 로봇사업부의 자료라 이 저장소에 포함하지 않아요.
