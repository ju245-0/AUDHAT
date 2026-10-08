# DECISIONS (모호해서 정한 사항 - 항상 SPEC에 가장 보수적인 해석)
1. SPEC S7의 session.json/trials.csv 이름은 승인대로 <session_id>.{json,jsonl,csv}로 대체. session.json은 세션 정보만 담고 trial은 JSONL/CSV에 있다.
2. S7 trial 필드 중 "메타데이터"는 num_actions, num_negations, num_positive_actions, num_keypresses, sequence_length, num_unique_keys로 해석했다(S4의 파생 필드).
3. wall_clock_iso는 S7 목록에 없어 trial에 넣지 않았다(시각은 단조 시계 ms만).
4. 세션 종료 기록(S10)을 위해 SessionRecord에 end_reason(completed|interrupted)을 두었다.
5. trialindex는 블록 안 순번(1부터), 연습은 blockindex=0에서 1~2. 전체 세션 순번은 (blockindex, trialindex)로 식별한다.
6. "F/J 비율" 균형 지표 = 블록 안 모든 지시(부정 포함)의 F 개수 − J 개수. "횟수 분포" = 횟수 1/2/3 지시 개수. 둘 다 블록 간 최대−최소 ≤ BALANCE_MAX_DIFF(2). 부정 지시 위치 분포는 위치별 개수의 블록 간 차이 ≤ 1.
7. 구조 연속 금지는 연습 마지막 문항(~F1,J2 = N-P)과 첫 본 trial, 블록 경계(마지막↔첫)까지 포함해 가장 보수적으로 적용한다.
8. 부정 지시도 횟수(1~3)를 가진다(문장 표현용). 그래서 전수 풀은 1,620개 − 연습 2개 = 1,618개다.
9. 층화 부분집합은 구조 10종(P-P, N-P, P-N, P-P-P, N-P-P, P-N-P, P-P-N, N-N-P, N-P-N, P-N-N)에 균등 배분하고 층 안에서는 첫 지시의 (키,횟수) 서명별 라운드 로빈으로 뽑는다.
10. D-4 종료 규칙(trial_end)은 M3의 순수 함수(scoring.py)로 두고 M5a 컨트롤러가 호출한다. end_reason은 t_end == offset+max_response_s이면 "max", 그 외 "idle".
11. key_phase/violation_timing/rt_clause_* 의 "해당 지시"는 press가 속한 Space 구분 segment 번호(k)로 정한다. 부정 지시 segment의 키는 key_phase에는 포함하고 rt_clause에서는 null.
12. 구간 시각(clauses)이 없는 item은 시각 지표(rt_clause_*, key_phase, space_latency_ms, violation_timing)를 null로 둔다.
13. [M4a 결정] edge-tts는 ko-KR-InJoonNeural에서 WordBoundary(어절) 이벤트를 제공하지만(단위 100ns), 실제 오디오와 어긋난다: 첫 어절 offset이 ~100ms인데 오디오 에너지 발화 시작은 ~370ms, 지시 길이는 평균 445ms(SD 86) 더 길다. prefix 방식(접두 문장 별도 합성)은 에너지 측정 대비 지시 끝이 평균 +36ms(0~110ms, SD 36). 두 방식이 서로 ±50ms로 일치하지 않아 WordBoundary는 채택하지 않는다.
14. [M4a 결정] 채택 방식 = 에너지+prefix 혼합: 지시 onset/offset은 최종 wav의 에너지 구간(쉼표 휴지로 분리, 구간 수가 지시 수와 같아야 함, 휴지 임계값을 순서대로 시도), predicate_onset은 "술어 직전까지의 접두 문장"을 따로 합성해 그 발화 끝을 쓰되 전체 음성의 첫 발화 시작과의 차이만큼 보정한다. 모든 항목은 manifest에 timing_quality="unverified"로 표시하고 수동 검수(10%, ±50ms)를 HANDOFF에 올린다. 구간 수가 안 맞는 item은 timing_ok=false로 표시하고 풀에서 제외한다.
15. 안내/연습 안내 문구는 data/cheonggi_baekgi/texts.json(별도 파일)에 두고 주입된 tts.speak()로 재생한다(사전 생성 대상은 문항 음원뿐).
