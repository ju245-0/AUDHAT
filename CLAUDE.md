# AUDHAT 작업 기준 (새 채팅은 이 파일부터 읽는다)

응답과 보고는 한국어로 한다. 보고에는 "수정한 내용 / 수정 파일 목록 / 직접 확인할 체크리스트"를 넣는다.
긴 설명은 이 파일에 쓰지 않고 `docs/`를 가리킨다. 실행·설정·문제 추가 방법은 [docs/flow_guide.md](docs/flow_guide.md)가 기준이다.

## 1. 프로젝트 목적과 대상
- 성인(ADHD-PI 성향, 대상 확정 전: §9) 사용자의 청각 주의력 훈련 활동 5개를 PyQt5 데스크톱 앱 하나로 통합하고, 수행 데이터를 구조화해 상담가용 리포트로 보여 준다.
- 핵심은 점수가 아니라 "어떤 자극에서 어떤 오류를 냈는가"를 남기는 것이다. ([README.md](README.md))
- **하지 않는 것**: ADHD 진단, 특정 장애 확정, 치료 효과의 임상적 입증, 의학적 판단 자동화.
  화면·리포트 문구도 진단·치료 효과로 읽히면 안 된다(해석 문구에 "판정" 같은 단어를 쓰지 않는다. 기존 가드 테스트가 있다).
- 실행: `python daily_main.py`(사용자), `python counselor_main.py`(상담가), 활동별 `*_main.py`.

## 2. 작업 규칙 (항상 지킨다)
- **커밋·푸시는 사용자가 말하기 전까지 하지 않는다.** 작업이 끝나도 커밋하지 않고 보고만 한다. 현재 브랜치는 `feature/song-word`다.
- **API 키 값은 절대 출력하지 않는다**(화면·로그·보고·테스트 출력 포함). 키는 `QWEN_API_KEY`이고
  프로세스 환경변수 → 프로젝트 `.env` → Windows 사용자 환경변수 순으로 읽는다([core/runtime_env.py](core/runtime_env.py)). 키를 파일에 쓰지 않는다.
- **사용자 기록(`data/` 아래 계정 폴더·sessions·flow·test_mode·demo_mode 등)은 git에 올리지 않는다.** 규칙은 [.gitignore](.gitignore)에 있다.
  문제은행·음원·manifest처럼 앱 실행에 필요한 `data/` 하위 폴더는 올리는 대상이다. 새 기록 폴더가 생기면 .gitignore를 확인한다.
- **테스트는 실제 `data/`를 건드리지 않는다.** [conftest.py](conftest.py)가 `AUDHAT_DATA_DIR`을 임시 폴더로 지정한다([core/data_root.py](core/data_root.py)).
  테스트 전후로 `data/`가 그대로인지 확인한다.
- 사용자 데이터와 백업 폴더는 삭제하거나 덮어쓰지 않는다. 백업은 저장소 바깥의 `C:\Users\user\Documents\Git hub_AUDHAT\AUDHAT_backup_20261029`다. 삭제·덮어쓰기 전에는 대상을 먼저 본다.
- 글자 크기 값은 [core/integration/config.py](core/integration/config.py)에서만 정한다(UI 코드에 숫자를 직접 쓰지 않는다. 타이포그래피 테스트가 막는다).
- 청기백기 연습 문제(practice trials)를 다시 넣지 않는다. 지금은 시연 모드의 예제 1개만 있다.
- 새 설정 값은 코드에 흩뿌리지 않고 config에 둔다. 확정되지 않은 값은 `[가정]`으로 표시하고 `ASSUMED_VALUES`에 넣는다.
- 테스트 실행: `QT_QPA_PLATFORM=offscreen python -m pytest -q -p no:cacheprovider` (현재 930개 통과).
- Windows 터미널에서 한글이 든 heredoc·stdin은 깨질 수 있다. 한글이 들어간 수정은 파일로 쓴 뒤 실행한다.
- **새로운 결정이 생기면 CLAUDE.md도 함께 고친다. 검토 중인 일(§8)이 결정되면 해당 섹션으로 옮긴다.**
- 점수·판정 규칙을 바꾸면 Python과 JS 엔진을 **둘 다** 고치고 parity 테스트(`tests/test_scoring_parity.py`)를 통과시킨다.

## 3. 모드와 기록 분리
| 모드 | 진입 | 저장 위치 | 표시 |
|---|---|---|---|
| 일반 | 로그인 후 오늘의 활동 | `data/<id>/…` | flow `mode: "daily"` |
| 테스트 | 로그인 화면 "테스트 모드" + 비밀번호 `0000` | `data/test_mode/` | `test_mode: true`, "(테스트)" 라벨 |
| 시연 | 비밀번호 `0001` | `data/demo_mode/` | `demo_mode: true`, "(시연)", 화면에 "시연 모드" 배지 |
- 비밀번호는 `TEST_MODE_PASSWORD`, `DEMO_MODE_PASSWORD`(core/integration/config.py)에서만 바꾼다. 실행 인자·환경변수로는 켜지지 않는다.
- 세 모드의 기록은 서로 섞이지 않는다. 일반 저장소에는 테스트·시연 파일을 만들지 않는다. `ReportRepository`는 기본으로 일반 기록만 읽는다.
- 상담가 모드는 "일반 기록 / 테스트 기록 / 시연 기록" 탭과 시연 추이 그래프를 따로 읽는다.
- 문제 세트: 일반·테스트는 항상 기존 문제은행(`normal`), 시연만 `demo_content/`의 시연 전용 문제·대본·음원(`demo`)을 쓴다.
  시연용 파일을 `data/question_bank.d` 같은 자동 합침 폴더에 넣지 않는다. ([core/integration/question_sets.py](core/integration/question_sets.py), [demo_content/README.txt](demo_content/README.txt))
- 테스트 모드에는 Skip / 기록 버튼이 있고, 부분 기록은 "(테스트·부분)"으로 표시한다. 설정은 활동 선택 · 블록 수 × 블록당 문제 수 · 순서.
- 시연 모드의 노래 속 단어는 곡 3개(`apple_like`, `blue_whale`, `duck_family`, 모두 검수 완료)다.

## 4. 화면·흐름 규칙
- 하루 흐름: 로그인 → 오늘의 활동(planner가 5개 중 기본 3개, 실행 순서 무작위) → 활동마다 [시작 → 안내문 → 블록 → 블록 종료(보상은 음성만)] →
  마지막 블록 뒤 **활동 참여도 평가** → 오늘의 활동 평가(여러 줄) → **결과 확인하기** → 결과 → 홈. ([docs/flow_guide.md](docs/flow_guide.md))
- **결과는 "결과 확인하기"를 누르기 전까지 비공개**다. 참여 평가가 저장되기 전에는 오늘 세션의 결과·점수가 홈·내 기록 어디에도 나오지 않는다.
  앱을 껐다 켜도 유지된다. ([core/integration/result_gate.py](core/integration/result_gate.py))
- "흥미도 평가"는 **"참여도 평가"**로 이름을 바꿨다(1~5점). 옛 기록 키 `interest`는 읽기 호환용으로만 남긴다. 새 코드·문구는 참여도를 쓴다.
- **중단하면** 하루 세션 기록(`data/<id>/flow/<session_id>.json`)에서 남은 문항·활동·참여도 평가·오늘의 활동 평가가 `"no record_중단"`이 된다.
  건너뛴 문항은 `value: "skip"`, 다시 재생한 문항은 `tags: ["재시작"]`. 문항 하나가 끝날 때마다 바로 원자적으로 저장한다. 상담가 세션 목록에는 `[중단]`으로 보인다.
- 사용자 화면에는 점수를 앞세우지 않고 쉬운 말의 원자료 건수를 먼저 보여 준다([core/scoring/user_view.py](core/scoring/user_view.py)).
- 화면 크기는 `SCREEN_SCALE`(사용자/상담가 별도), 상담가 추이 그래프 글씨는 `TREND_GRAPH_FONT_SCALE`로 조절한다.
- 키 입력 규칙은 [ui/flow/key_gate.py](ui/flow/key_gate.py), 공통 TTS는 [speech/service.py](speech/service.py)(음성 이름은 `TTS_VOICES`).

## 5. 활동별 핵심 규칙
공통: 활동 점수 S는 100점 만점. 규칙의 단일 출처는 [docs/audhat_scoring/audhat_config.yaml](docs/audhat_scoring/audhat_config.yaml)이다.
요소 점수는 SEL, SUS, PRO, MEM 4개이며 오류 유형별 가중치 행으로 계산한다.

**받아 말하기(dictation)**: 문장을 듣고 그대로 말한다. 음성 인식(STT) 신뢰도가 낮은 문항은 점수에서 제외한다. 명세 [docs/activities/dictation_spec.md](docs/activities/dictation_spec.md).

**목소리 반응하기(voice_response)**: 목소리가 바뀌는 곳에서 키를 누른다. HIT / LAT(늦은 정반응) / WRG / OMI / COM. 중복 입력 간격은 `VOICE_DUPLICATE_INPUT_MS`.

**기억하고 답변하기(recall_answer)**: 문제 1개 = 지문 1 + 질문 2. 정답은 HIT 기준.

**노래 속 단어(song_word)**: 문제 1개 = 노래 1곡. 정답 시각은 음원에서 단어가 실제 시작하는 시점(검수 완료 값)이다.
- hit = 정답 시각 ~ +800ms에서 처음 누름 / late = hit 범위에서는 안 누르고 그 뒤 +400ms 안에 처음 누름 / miss(OMI) = 둘 다 안 누름.
- 추가 입력(COM) = 어느 정답 범위에도 속하지 않는 입력 + 이미 판정된 정답에 또 누른 입력 + 정답보다 일찍 누른 입력.
- 정답률(활동 점수) = (hit + 0.5 × late) ÷ (정답 수 + 추가 입력 수) × 100. 반응시간은 점수에 넣지 않고 hit·late 중앙값을 따로 보인다.
- 사후 보고(들은 횟수)의 정확도는 정답률과 **따로** 표시하고, 실시간 입력과 분리해 저장한다.
- 곡이 여러 개면 곡별 정답률의 평균. 두 정답 간격이 hit+late 범위보다 짧으면 음원 검사에서 경고한다.

**청기백기(cheonggi_baekgi)**: F(청기), J(백기), Space(지시 구분), Enter(문제 끝). 지시 예: `F2,~J1,J1` (~ = 누르지 마). Enter 기반 흐름과 자동 종료를 유지한다.
- **정답 = 누른 키 순서가 정답 순서와 정확히 같을 때만.** 틀렸다가 고쳐도 오답이다(정답 J J F, 입력 F J J F → 오답).
- 채터링(같은 키가 `CHATTER_MS` 이내 재입력)은 판정 전에 뺀다. 버튼 신호 문제로 오답이 되면 안 된다.
- 오답이면 편집 거리 정렬로 이유를 모두 기록: SHT 횟수 부족 / INS 횟수 초과 / NEG 부정 위반 / WRG 다른 키 / EXT 추가 입력 / NRS 무응답.
  지시 사이 Space 오류는 TDL(설명용, 점수 제외). 코드: [core/scoring/flag_alignment.py](core/scoring/flag_alignment.py).
- 정렬이 여러 가지면 `extra_input_policy`(config, 기본 `leading` = 앞쪽 입력을 추가 입력으로 봄, `trailing`도 가능)로 고른다.
- 자기 수정(오답 뒤 정답이 끝까지 이어짐)은 참고 표시만 하고 판정은 오답 그대로다.
- 활동 점수 = 정답 문항 ÷ 전체 문항. 하위 지표는 따로: 오류 유형별 건수, 자기 수정 건수, 첫 반응 정확 비율.
- 요소 가중치(SEL/SUS/PRO/MEM): SHT .1/.4/.5/0, INS .2/.3/.5/0, NEG .2/.2/.6/0, WRG .1/.1/.8/0, EXT .4/.3/.3/0, NRS .1/.6/.3/0. 오류 1건 = 지시 1개, NRS는 문항의 지시 수.
- 예제 문제는 점수·블록 수·요소 점수·추이에 넣지 않고 기록에 "예제" 표시만 남긴다.

## 6. 주요 파일 위치
| 무엇 | 어디 |
|---|---|
| 통합 설정(블록 수, 음성, 글자 크기, 비밀번호, 예제) | [core/integration/config.py](core/integration/config.py) |
| 활동 자체 설정(청기백기 등) | `activities/<활동>/config.py` |
| 채점 규칙(단일 출처) | [docs/audhat_scoring/audhat_config.yaml](docs/audhat_scoring/audhat_config.yaml) |
| 채점 엔진 Python (분류기·세션·주간·추이) | [core/scoring/](core/scoring/) — `classifiers.py`, `session.py`, `weekly.py`, `trend.py`, `raw.py` |
| 채점 엔진 JS 쌍둥이·참조 채점기 | `docs/audhat_scoring/audhat_engine.js`, `audhat_score.py` |
| 채점표 설계 | [docs/audhat_scoring/AUDHAT_채점표_설계안.md](docs/audhat_scoring/AUDHAT_채점표_설계안.md) |
| 활동 어댑터 / 상담가 어댑터 | `core/integration/adapters/`, `ui/counselor/adapters/` |
| 하루 흐름 화면·컨트롤러 | `ui/flow/`, `ui/daily_flow/` |
| 저장 계층 | `core/store/`, `core/integration/storage.py` |
| 문제은행 | `data/question_bank.json`, `data/question_bank.d/`, `data/voice_scripts.json` |
| 시연 전용 문제·음원 | `demo_content/<활동>/`, `demo_content/speech_index.json` |
| 노래 음원 팩 | `audio_packs/song_word/` (일반), `demo_content/song_word/` (시연) |
| 문서 | `docs/flow_guide.md`(기준), `docs/change_log.md`(변경 이력), `docs/counselor_ui_spec.md`, `docs/manual_check.md`, `docs/integration_*.md`, `activities/cheonggi_baekgi/docs/HANDOFF.md` |
| 채점 개발 점검 화면 | `scoring_check_main.py`, `core/scoring/dev_check.py` |

## 7. 진행 중 / 완료
**진행·대기**
- **노래 음원**: `blue_whale`, `duck_family` mp3를 사용자가 직접 넣을 차례다(타임스탬프 JSON은 받음). 사용자가 알려 주기 전에는 임의로 만들거나 옮기지 않는다.
- 변경 사항은 모두 커밋 전이다. 커밋 시점과 범위는 사용자가 정한다.

**완료(커밋 전)**
- 시연 모드 청기백기 예제 추가(`CHEONGGI_EXAMPLE`, 시연만 켜짐, 점수·추이 제외, 기록에 "예제" 표시).
- 청기백기 채점 재작성(테스트 930개 통과). `docs/change_log.md` 마지막 절에 기록.
- 시연용 노래 3곡 팩, 시연 문제 세트·음원, 상담가 추이 그래프, 참여도 평가 이름 변경.

## 8. 검토 중인 일 (아직 결정 아님)
**사용자가 결정하기 전까지 아래는 구현하지 않는다.** 먼저 구현해 두지도, 기존 코드를 이쪽으로 바꾸지도 않는다.
- 입력 장치: 6키 패드(2행 3열, 왼쪽 열 청기 올려/내려, 오른쪽 열 백기 올려/내려), 저소음 갈축, 누른 칸을 화면에 짧게 표시하는 피드백.
- 청기백기를 "올려/내려" 방식으로 바꾸는 안.
- 노래 속 단어 찾기의 횟수 보고 제거, 제시어 개수로 난이도 조절.
- 모든 활동에 연습 문제, 체험형 안내.
- 리포트에 중앙값·사분위 범위·상자 그림 추가, 점 클릭 시 세부 자료.
- 받아말하기 녹음 재생 기능.
- 사용자/보호자/임상가 입구 분리.
- 참여도 평가 문구 변경.

## 9. 확인 필요 (확실하지 않아 단정하지 않는다)
- **대상 "성인"**: 발표 피드백에서 보호자 모드 이야기가 나와서 최종 확정 전이다. README에는 같은 표현이 없다.
- `CHATTER_MS = 30`은 내가 정한 가정값이다. 실제 버튼 장치로 측정해야 한다.
- 청기백기 EXT 요소 가중치(SEL .4, SUS .3, PRO .3)는 내가 정한 값이다. 연구자 확정이 필요하다.
- 노래 속 단어의 hit 800ms / late +400ms / late 인정 비율 0.5는 `temporary: true` 임시값이다(예비 테스트 후 확정).
- `MESSAGES_ARE_ASSUMED = True` 등 `ASSUMED_VALUES`에 든 값은 파일럿 실측 전까지 가정이다.
