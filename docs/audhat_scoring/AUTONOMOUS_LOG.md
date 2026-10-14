# AUDHAT 채점 체계 통합 — 자율 진행 로그

> 맨 위 요약은 작업 마지막에 채운다. 아래 "시간순 기록"은 진행하면서 계속 추가한다.

## 요약 (마지막에 작성)
(작업 중)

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
