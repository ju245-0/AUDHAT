# HANDOFF (사람이 해야 할 일)
- [수동 검수] 구간 시각(clauses)은 timing_quality="unverified"다. build_pool 의 --review-sample 출력 목록(문항의 10%)을 Audacity 등으로 열어 onset/offset/predicate_onset이 ±50ms 이내인지 확인하고 결과를 알려줄 것.
- [발음 청취] 생성된 샘플 5개를 들어보고 발음(에프/제이, 한/두/세 번, 누르지 말고/마세요)이 자연스러운지 알려줄 것 (저장소 루트 기준 경로):
  1. data/cheonggi_baekgi/audio/cb_F1_F1.wav  (F1,F1 긍정 2-action)
  2. data/cheonggi_baekgi/audio/cb_F1_nF2.wav  (F1,~F2 마지막 부정)
  3. data/cheonggi_baekgi/audio/cb_F1_nF3_J1.wav  (F1,~F3,J1 3-action 가운데 부정)
  4. data/cheonggi_baekgi/audio/cb_nF1_F1.wav  (~F1,F1 첫 부정)
  5. data/cheonggi_baekgi/audio/cb_nF1_F1_nJ1.wav  (~F1,F1,~J1 부정 2개)
- [수동 검수 목록] 문항의 10%(150개 중 15개) 구간 시각 표본: data/cheonggi_baekgi/probe/review_sample.json (item, audio_file, 지시별 onset/offset/predicate_onset ms). 오디오 편집기에서 ±50ms 이내인지 확인.
- [생성물] 층화 부분집합 150개 음원은 data/cheonggi_baekgi/audio/, manifest는 data/cheonggi_baekgi/manifest.json (timing_ok 150/150, sha256 검증 통과, manifest 해시는 manifest.json 의 manifest_hash 참고(연습 문항 2개 추가 후 152개)). data/ 는 커밋하지 않았다(재생성: python -m activities.cheonggi_baekgi.build_pool --n 150 --seed 20261008).
