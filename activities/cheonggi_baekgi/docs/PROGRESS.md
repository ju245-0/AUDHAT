# PROGRESS (자동 진행 모드)
- 진단: 완료. scan code F=0x21, J=0x24, Space=0x39가 한글·영문 모드에서 일치(VK 0xE5 미관측). key_map_verified=true.
- M1: 완료. 23 passed (config/schema/repository). 전체 회귀 통과.
- M2: 완료. 51 passed (items).
- M3: 완료. 46 passed (D-1 27건, D-2, D-3 변형 포함, D-4 5건).
- M4a: 완료(probe 10문장). 결정은 DECISIONS 13~14: 에너지+prefix 혼합, timing_quality=unverified.
- M4b: 완료. 15 passed (tts_and_playback). 실제 150개 생성: timing_ok 150/150, 실패 0, sha256 검증 통과.
- M5a: 완료. 17 passed (controller: D-4 5건, 연습/블록/오디오오류/포커스/시각역전/중단/finalize). build_pool 이 연습 문항을 항상 포함(--merge --only-practice 로 추가 생성).
- M5b: 완료. 23 passed (input_capture: scan/VK 0xE5 경로, auto-repeat, IME off, 포커스 이탈/복귀).
- M6: 완료. 9 passed (ui: 안내 3문장, trial 마이크 아이콘만, 연습 확인, 블록 종료, 결과 S9, 기분->결과 순서, 콜백 모드, 중단 저장). 전체 327 passed.
