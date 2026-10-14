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
