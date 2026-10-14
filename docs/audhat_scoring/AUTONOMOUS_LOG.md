# AUDHAT 채점 체계 통합 — 자율 진행 로그

> 맨 위 요약은 작업 마지막에 채운다. 아래 "시간순 기록"은 진행하면서 계속 추가한다.

# ■ 노래 속 단어 찾기 구현 (브랜치 `feature/song-word`, 기준 `feature/audhat-scoring`)

## 요약 (마지막에 작성)
(작업 중)

## 이해한 내용 · 구현 계획 (시작 시점)
**목표**: 노래를 들으며 목표 단어가 들릴 때 Space를 누르는 실시간 반응 + 노래가 끝난 뒤 목표 단어가 몇 번 나왔는지 숫자로 답하는 사후 보고(기억). 두 자료는 분리 저장. 보고 제출 전에는 정답 횟수·반응 결과를 보여주지 않는다. 진단·능력 평가로 읽히는 문구 금지.
**기준**: 이미 있는 분류기·점수(`core/scoring`, JS 엔진과 일치 테스트 있음)를 그대로 쓴다. 규칙 5개 파일은 바꾸지 않는다. 예외는 사용자가 지시한 **임시값 기입** 하나뿐: config의 `song_word.response_window_ms: 800`(+`response_window_temporary: true`), `late_hit.tolerance_ms: 400`(+`temporary: true`).
**기존 구조를 따라가기**: 목소리 반응하기와 같은 패턴 — QThread 워커가 `AudioPlayer`(오디오 실제 시작 시각 onset)로 재생, 창이 앱 전역 키 필터로 입력 수집(자동 반복 무시), `ActivityRunner` 어댑터가 `scoring.json`·result.json 저장, `ReportAdapter`가 상담가 화면, `user_view`가 사용자 결과 카드.
**계획(커밋 단위)**
1. config 임시값 + 로그(이 커밋)
2. 음원 팩 로더·검증(`activities/song_word/pack.py`) + 개발용 팩 2개(`dev_rabbit_play`, `dev_placeholder`) + 테스트
3. 사후 보고 파싱(VALID/NO_RESPONSE/INVALID) · 원자료 조립(`core/scoring/raw.py: song_raw`) · 점수 연결 보완(팩 검증 실패, 기타 키 UNA, 임시값 표시) + 사용자가 준 표 기반 테스트(JS=파이썬)
4. 활동 화면(안내 → 재생+Space 수집 → graceMs → 사후 보고 → 마침) + 러너 어댑터 + 저장
5. 상담가 어댑터/화면(원자료 건수 먼저, 시행별 판정, R·N, 임시값·테스트 세션 표시), 사용자 결과 카드, 주간 집계 연결, 개발 검증 화면에서 수집 기록 불러오기
6. 문서·로그 요약
**판단(가정)**
- 오늘의 활동(일일 계획) 선정에는 넣지 않는다: 매니페스트는 비활성(`enabled=False`) 그대로 두고 러너·상담가 어댑터만 등록한다. 활동 자체는 단독 실행(`song_word_main.py`)과 테스트로 쓸 수 있고, 일일 계획에 넣는 스위치는 `build_registry(song_word_daily=True)`로 열어 둔다. 이유: 실제 음원 팩이 준비되기 전(`verified: false`)에 일반 사용자 일일 계획에 임시 활동이 섞이면 안 되고, 기존 계획/집계 테스트(활동 4개 기준)를 바꾸지 않기 위해서.
- `verified: false` 팩의 기록은 자동으로 테스트 세션(`test_mode`)으로 저장 → 일반 모드 조회·주간 집계·보고서에서 제외, 테스트 모드 상담가 화면에서만 "(테스트)" 라벨로 보인다.
- 연습 시행: 다른 활동의 연습 기능과 같은 방식이 song_word에는 필요 없다고 보고(config `practice_trials`도 null) 만들지 않는다.

---

## 요약

브랜치 `feature/audhat-scoring` (push 안 함). 채점 규칙 파일(`audhat_config.yaml`, `audhat_engine.js`, `audhat_score.py`)은 **수정하지 않았다**.

### 한 일
1. **엔진 연결**: 앱이 `docs/audhat_scoring/`의 config와 `audhat_score.py`를 그대로 읽어 점수를 계산한다. `audhat_engine.js`의 분류기 5종(목소리 반응하기·노래 속 단어 찾기·청기백기·받아 말하기·기억하고 답변하기)을 파이썬으로 옮겼고(`core/scoring/classifiers.py`), JS 엔진과 결과가 같은지 테스트로 확인한다(Node가 없어 PyQt5의 QJSEngine으로 JS를 실행).
2. **자동 연결**: 4개 활동이 끝나면 사람 손 없이 원자료 → 자동 분류 → 저장(`scoring.json`) → 결과 화면까지 이어진다. 목소리 반응하기는 오디오 실제 시작 시각(onset)과 원 키 입력을 새로 수집하도록 워커에 원자료 보관을 추가했다.
3. **기록 저장 계층**: 원자료 + 엔진 자동 분류 원본 + config 버전/상태/해시 + 음원 팩 ID·버전을 세션 폴더에 저장. 상담가 정정은 별도 파일(`scoring_corrections.json`)에 쌓고 원본은 덮어쓰지 않는다.
4. **상담가 화면**: 새 화면 "채점 결과 (참고용 초안)" — 원자료 건수 → 오류 분포 → 요소별 값(SEL/SUS/PRO/MEM) → 반응 시간(가중치와 별도) → 활동 요약 점수(참고) → 지속 주의 보조 지표 → 품질 플래그 → 판정 보류 확인·정정 → 시행별 판정, 테스트 세션 표시. "전체" 탭에는 주간 요소별 요약(지난주 값 나란히, 테스트 세션 제외).
5. **사용자 결과 화면**: 카드에 맞은 횟수(원자료) → 참고 점수 → 지난주 값 나란히(해석 문구 없음). 진단·능력·향상/악화로 읽히는 표현은 테스트로 막았다.
6. **기록 저장(검증) 화면**: `python scoring_check_main.py --dev`(또는 `AUDHAT_DEV=1`)에서만 열림. 활동별 예시 입력의 분류·점수, JS 엔진과 비교, 개발용 저장(`data/dev_scoring_check/`).
7. **노래 속 단어 찾기**: 앱에 활동이 없으므로 수집·연결은 하지 않음. 분류기/점수/검증 화면 탭은 포함, 상담가·사용자 화면은 기록이 없으면 오류 없이 "기록 없음", 반응 창/늦은 구간 폭이 null이면 "자료 부족".

### 못 한 일 / 미해결
- **기억하고 답변하기의 음성(STT) 전환·신호음 뒤 마이크 열기**: 현재 앱은 *타자 입력* 활동이다. 마이크/STT 하드웨어 없이 검증할 수 없는 큰 변경이라 하지 않았다. 입력 문장(타자)을 STT 문장 자리에 넣어 채점하고, 발화 시작 지연은 수집하지 못해 비어 있다(`input_mode: typed`로 기록). **미해결.**
- **STT 신뢰도**: 받아 말하기의 STT(Qwen)가 문장 신뢰도를 주지 않아 `conf=None`(엔진 규칙상 1로 취급) — 판정 보류가 실제 세션에서는 자동으로 생기지 않는다. 확인·정정 흐름과 UI는 합성 데이터로 테스트했다. **미해결(STT 쪽).**
- 지속 주의 초반/후반 보조 지표: 엔진 JS에 목소리 반응하기·청기백기용 구간 계산이 없어 앱에서 항목 순서 기준으로 계산했다 **[가정]**.
- 청기백기 RT: 엔진은 시행당 RT 1개만 받아 *첫 긍정 지시의 지시 종료 → 첫 입력*을 쓴다(지시별 RT는 기존 화면 지표로 남음).
- config 테스트 모드의 단축키(`hotkeys`, null)와 "기록 보기" 전용 버튼은 만들지 않았다(기존 테스트 모드의 "상담가 화면으로"에서 채점 결과 화면의 시행별 판정을 볼 수 있다).
- 요소별 최소 유효 기회(`min_valid_opportunities`, null)는 config 그대로라 "자료 부족" 숨김이 동작하지 않는다(값이 정해지면 바로 적용).

### 내가 확인해야 할 것
1. **목소리 반응하기 첫 발화**: 이전 앱은 첫 발화도 전환(F/J)으로 받았지만 설계안은 첫 발화를 비전환(누르면 COM)으로 규정해 `scripts_loader.py`를 맞췄고, 기존 테스트 1건의 기대값을 바꿨다. 이전 결정과 반대라 확인이 필요하다.
2. (해결됨) 새 버전 config에서 `min_valid`가 `min_rt_ms`(청기백기, 이 값 미만 반응시간 제외)와 `min_trials`(변동성 최소 시행 수)로 나뉘어, 앱 코드(`classifiers.py`, `session.py`, `weekly.py`)와 테스트를 새 이름으로 바꿨다.
3. 사용자 결과 카드의 % 는 이제 *새 활동 요약 점수*(참고용 초안)다. 이전 `allocation_score`(%)는 planner 내부용으로만 남아 있다. 상담가 기존 화면의 옛 지표(평균 RT 등)와 새 설계(중앙값·변동성)가 다른 곳은 아래 충돌 목록 참고.
4. 질문 유형 매핑(`basic`·`attribute` → fact, `relation_order` → inference)은 가정이다.
5. PyYAML이 이 PC에 없어 작은 대체 파서를 넣었다(`requirements.txt`에 PyYAML 추가). 설치되면 자동으로 PyYAML을 쓰고, 관련 비교 테스트 1건이 실행된다.
6. 상담가 사이드바에 12번째 항목이 생겼고, 이에 맞춰 기존 테스트 기대값(화면 개수 등) 몇 곳을 수정했다.
7. 요청하신 "판정 보류"·"시행별 판정" 문구는 기존 해석 가드의 금지어("판정")와 겹친다. 가드 규칙은 바꾸지 않았고, 고정 제목은 가드 대상(자동 생성 문구)이 아니라 그대로 두었다. 자동 생성 문구는 `render_observation`을 거친다.

### 테스트 결과
- 전체 `pytest`: **619 passed, 1 skipped**(PyYAML 없는 PC에서 건너뛰는 대체 파서 대조 테스트).
- 새 테스트: `test_scoring_parity`(파이썬 분류기·점수 == JS 엔진), `test_scoring_yaml`, `test_scoring_records`(4개 활동 실제 세션 저장·정정 보존), `test_counselor_scoring_screen`, `test_user_result_view`, `test_scoring_dev_check`(활동별 예시 입력의 분류 결과를 손계산과 대조).
- 수정한 기존 테스트: `test_voice_reaction`(첫 발화), `test_counselor_report_structure`(화면 12개), `test_counselor_overall_tab`, `test_counselor_cheonggi_adapter`·`test_counselor_voice_adapter`(금지어 스캔에서 새 채점 화면의 고정 제목 제외).

---

---

## 시간순 기록

### 0. 시작 (브랜치 · 읽은 것)
- 브랜치 `feature/audhat-scoring` 생성(기준 `cheonggi-baekgi` 95f5e49). 이 브랜치에서만 작업, push 안 함.
- 읽은 문서: `docs/audhat_scoring/` 5개(설계안, config, engine.js, score.py, record_check.html은 구조만), 기존 `docs/` 문서.
- **채점 규칙 파일(config.yaml / engine.js / score.py)은 수정하지 않는다.** 앱은 이 파일들을 그대로 읽는다.

#### 파악한 내용(요약)
- 요소 코드: config의 SEL/SUS/PRO/MEM(가중), RT(가중 없음, 별도 지표).
- 활동 id(config): `voice_react`, `song_word`, `flag_game`, `repeat_say`, `memory_answer` ↔ 앱 id: `voice_response`, (없음), `cheonggi_baekgi`, `dictation`, `recall_answer`.
- 엔진 분류기 입력 형식: `voiceReact({windowMs, lateEndMs, utterances[{spk,t}], presses[{key,t}], refSpeaker})`, `flagGame(trials[{instr[{type,key,count}], resp("FF/J"), rt}])`, `repeatSay(rows[{ref,resp,conf,rt}])`, `memoryAnswer(rows[{accepted[],resp,rt,qtype,review}])`, `songWord(...)`(앱에 활동 없음).
- 점수: `scoreActivity(cfg, aid, {n, n_nt, n_rep, errors[], rt[]})`, 주간 `profile`. 같은 규칙의 파이썬은 `audhat_score.py`의 `score()`/`weekly()` (분류기는 파이썬에 없음, JS에만 있음).
- 환경 제약: 이 PC에 **Node가 없고 PyYAML도 없다**(전역 설치 금지). → (1) YAML은 PyYAML이 있으면 그것을 쓰고, 없으면 이 config의 문법을 읽는 작은 대체 파서를 쓴다. (2) JS 엔진은 PyQt5의 `QJSEngine`으로 실행해 파이썬 결과와 비교한다.
- 파이썬 분류기가 없으므로 JS 분류기를 **규칙 변경 없이 그대로 옮긴** 파이썬 포트를 새로 만든다(`core/scoring/classifiers.py`). 엔진 JS와 결과가 같은지 테스트로 확인한다.

### 1. 분류기 포트 · 원자료 수집 · 기록 저장 (커밋: 채점 분류 파이프라인)
- **환경**: Node/PyYAML 없음. `core/scoring/yaml_compat.py`(대체 YAML 파서; PyYAML이 있으면 그것을 사용), JS 엔진은 `QJSEngine`으로 실행(`tests/scoring_js.py`).
- **파이썬 분류기 포트** `core/scoring/classifiers.py`: `audhat_engine.js`를 한 줄씩 옮김(songWord / voiceReact / flagGame / repeatSay / memoryAnswer). **JS 엔진과의 일치를 `tests/test_scoring_parity.py`가 확인**(분류기 5종, 점수, 주간 요소별, 테스트 세션 제외).
- **점수 계산**은 `docs/audhat_scoring/audhat_score.py`를 경로로 불러와 그대로 사용(복사·수정 없음). config도 같은 폴더의 파일을 직접 읽음(환경변수 `AUDHAT_SCORING_CONFIG`로 교체 가능).
- **원자료 → 엔진 입력** `core/scoring/raw.py`:
  - 목소리 반응하기: 워커에 **원자료 보관을 추가**(`ui/voice_reaction/session_worker.py`: `raw_problems` — 발화별 오디오 실제 시작 시각(onset, 재생 호출 시각 아님)과 원 키 입력, 기준 음성 다시 듣기). 반응 창은 config(`late_hit_start_ms`=800, `response_window_ms`=1000)에서 읽음.
  - 청기백기: 기존 TrialRecord의 지시 DSL, 응답 키열(구분 키 `␣` → `/`), 지시 종료 기준 RT(`rt_clause_offset_ms`)를 사용.
  - 받아 말하기: 원문, STT 문장, 발화 시작 지연(기록만). **STT 신뢰도**: 현재 STT(Qwen)가 문장 신뢰도를 주지 않아 `None`(엔진 규칙상 1로 처리 → 판정 보류가 자동으로는 생기지 않음). 오류 단어에 붙은 단어 신뢰도가 있으면 그 최솟값을 사용.
  - 기억하고 답변하기: 허용 답변(정답 단위 canonical+accepted), 응답 문장, 질문 유형 매핑 `basic/attribute → fact`, `relation_order → inference` **[가정]**, `needs_review → review`.
- **기록 저장** `core/scoring/records.py`·`hook.py`: 활동이 끝나면 4개 어댑터가 자동으로 세션 폴더에 `scoring.json`(원자료 + 엔진 자동 분류 결과 원본 + config 버전/상태/해시 + 음원 팩 ID·버전)을 씀. 한 번 쓴 파일은 덮어쓰지 않음. 정정은 `scoring_corrections.json`(추가만, 원본 불변). 저장 실패는 활동 흐름을 막지 않고 `runner.scoring_errors`에 남김.
  - 음원 팩: 목소리 반응하기 = 음성 매니페스트 해시, 청기백기 = 항목 음원 매니페스트 해시, 받아 말하기·기억하고 답변하기 = 실시간 TTS라 팩 없음(null).
- **충돌 1 (해결: 앱 쪽을 맞춤)**: 기존 앱은 *신호음 뒤 첫 발화*도 전환(F/J를 눌러야 함)으로 취급했으나, 설계안·config·엔진은 첫 발화를 **비전환(누르지 않아야 함, COM 대상)** 으로 규정. → `activities/voice_reaction/scripts_loader.py`의 `is_transition`을 `(not is_first) and speaker != prev_speaker`로 변경하고, 이전 규칙을 확인하던 기존 테스트 1건(`test_first_utterance_is_transition...` → `..._is_not_a_transition...`)의 기대값을 바꿈. **사용자 확인 필요**(이전에 "첫 발화에서도 반응을 받는다"로 정했던 결정을 새 설계안이 뒤집음).
- **확인 필요(엔진 JS 그대로 옮긴 것)**: `flagGame`이 `activities.flag_game.rt.min_valid`(config 값 10)를 *RT 값(ms)의 하한* 으로도 쓰고(`tr.rt >= minRt`), `scoreActivity`는 같은 값을 *최소 시행 수*로 씀. 규칙 파일이라 바꾸지 않았고 포트도 같은 동작.
- 청기백기 RT: 엔진은 시행당 RT 1개를 받으므로 **시행의 첫 긍정 지시의 "지시 종료 → 첫 버튼 입력"** 을 사용(지시별 RT·변동성은 기존 상담가 화면의 지표로 남아 있음).

### 2. 상담가 화면 (커밋: 상담가: 채점 결과 화면…)
- `ui/counselor/screen_scoring.py`: 새 화면을 사이드바 맨 끝에 추가(기존 11개 화면과 레이아웃은 그대로). 순서는 설계안 12절 원칙대로 **원자료 건수 → 오류 분포 → 요소별 값 → 반응 시간(별도) → 점수(참고)**.
- 판정 보류(STT 신뢰도 낮음) 항목: [확정(자동 채점에 포함)] / [정정] 버튼. 정정은 선택지(config의 오류 유형 기준)에서 고르며, 사람이 오류를 직접 분류하는 곳은 만들지 않았다(보류 확인·정정·의미 유사 답 검토 3곳뿐).
- 기억하고 답변하기의 "목록 밖 의미 유사 답"은 엔진이 오답 + `review` 표시로 주고, 시행별 표의 [정정]으로 상담가가 바꿀 수 있다.
- 테스트 세션은 화면 상단에 표시하고, 주간 결산·일반 모드 조회에서 제외한다(`ReportRepository`가 기본적으로 테스트 기록을 건너뜀).
- "전체" 탭에 "새 채점 체계 · 주간 요소별 요약 (참고용 초안)"을 추가: 요소별 오류 비율 R(이번 주/지난주 값 나란히), 유효 시행·제외 건수·수행한 날/빠진 날, 활동별 원자료 건수와 버튼 활동 RT(중앙값·변동성), 노래 속 단어 찾기는 "기록 없음".

### 3. 사용자 결과 확인 화면 · 개발용 검증 화면
- 사용자 카드: "맞은 횟수 → 참고 점수 → 지난주 같은 활동 N점 · 이번 M점"(값만). 금지 표현 목록(`USER_FORBIDDEN`)과 해석 가드를 테스트로 확인. 상담가용 값(오류 코드, 요소 약어, 보류 등)은 담지 않는다.
- 홈 화면의 오늘 결과도 같은 값(`display_percent`)을 쓴다.
- 검증 화면은 `--dev`/`AUDHAT_DEV=1`에서만: 상담가 창의 [기록 저장(검증)] 버튼도 개발 모드에서만 보인다.

### 4. 기존 문서·코드와 새 채점 체계가 충돌하는 곳 (규칙을 바꾸지 않고 앱/어댑터 쪽을 맞췄거나 병존시킨 것)
| # | 기존 | 새 채점 | 처리 |
|---|---|---|---|
| 1 | 목소리 반응하기: 첫 발화도 전환(F/J를 눌러야 함) | 첫 발화는 비전환(COM 대상) | 앱 쪽 수정(`scripts_loader.py`), 확인 필요 |
| 2 | 점수: planner용 `allocation_score`(활동별 임시 공식: voice `정반응/(전환+오경보)`, cheonggi `지시 정확도+오경보`, dictation 단어 일치율, recall 점수율) | 활동 요약 점수 S = 100×(1−B) (+ RT 부담) | planner용은 그대로 두고(내부), 사용자·상담가 화면의 점수는 새 S. 두 값이 다르다 |
| 3 | 상담가 기존 화면의 "발화지연 평균/중앙값/변동성"(dictation), 응답 시간 평균(블록 표 등) | RT는 중앙값+변동성, 음성 활동 지연은 기록만 | 기존 화면은 유지, 새 화면은 설계대로. 기존 화면의 평균 표기는 남아 있다 |
| 4 | dictation 오류: 단어 정렬 + 발음/의미 유사 구분(WordLevelError, 의미 유사 0~3 판정 UI 등) | DEL/ADD/ORD/NRS만, 발음 유사는 태그 없음 | 기존 dictation 화면은 유지. 새 분류기는 별도로 같은 문장 데이터를 채점 |
| 5 | recall: 상태 correct/partial/incorrect/timeout, 정답 단위 여러 개·부분 정답(0.5), 타자 입력 | 부분 정답 없음, 단어 하나 응답, STT | 새 분류기는 허용 답변 목록(단위 canonical+accepted)에 대해 정답/오답/무응답만. 입력 방식 전환은 미해결 |
| 6 | cheonggi: Delimiter error/Order error/Insertion/No response/Wrong key 라벨 | TDL(설명용)/OMI/SHT/INS/WRG/NEG/NRS/ALN | 라벨 이름은 기존 화면, 새 코드는 새 화면. 의미는 대응(Wrong key→WRG, Insertion→INS 등) |
| 7 | 상담가 해석 가드 금지어 "판정"·"진단" | 요청된 UI 라벨 "판정 보류", config 면책 문구에 "진단" | 가드 규칙 불변. 고정 제목/면책 문구는 가드 대상 밖(자동 생성 문구만 가드). 사용자 화면에는 해당 단어를 쓰지 않음 |
| 8 | 테스트 모드: `--test-mode`/환경변수만으로 켬 | 설계안: config `test_mode.enabled`로 켜고 끔 | config 값도 켜기 조건에 추가(기본 false) |
| 9 | 기존 청기백기: 시행 정확도·지시 정확도 중심(`allocation_score`는 오경보 분모 포함) | 설계안: 오경보 분모 별도 없음(지시 단위 기회에 포함) | 새 점수는 설계안 방식(참조 구현) |

### 5. 앱이 수집하는 원자료의 현재 범위 (활동별)
| 활동 | 수집하는 것 | 부족한 것 |
|---|---|---|
| 목소리 반응하기 | 발화별 오디오 실제 시작 시각(AudioPlayer onset), 키 입력 시각·종류, 기준 목소리, 다시 듣기 횟수, 음성 매니페스트 해시 | 장치 지연(출력 장치) 판정 없음(INP는 중복 입력만) |
| 청기백기 | 지시 DSL, 응답 키열(구분 키 포함), 지시 구간 시각(검증 전), 키 이벤트, 오디오 시작·종료 | 구간 시각 검증은 기존 상태 그대로 |
| 받아 말하기 | 원문, STT 문장, 발화 시작 지연 | **STT 신뢰도 없음**(Qwen) |
| 기억하고 답변하기 | 허용 답변, 응답(타자 입력), 질문 유형, 검토 필요 | **음성/STT·신호음 뒤 마이크 열기 없음**, 발화 시작 지연 없음 |
| 노래 속 단어 찾기 | (활동 없음) | 활동·음원·수집 전부 |

### 6. 마무리 점검
- 규칙 파일 불변: `git diff 119a1cf -- docs/audhat_scoring/audhat_config.yaml docs/audhat_scoring/audhat_engine.js docs/audhat_scoring/audhat_score.py` 가 비어 있음(커밋 이후 변경 없음).
- 새 의존성: `requirements.txt`에 `PyYAML`(선택; 없으면 대체 파서). 전역 설치는 하지 않았다.
- 삭제한 파일: 없음. 기존 데이터 덮어쓰기: 없음(`scoring.json`은 한 번만 쓰고 이미 있으면 거부).
