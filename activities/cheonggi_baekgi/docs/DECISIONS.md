# DECISIONS (모호해서 정한 사항 - 항상 SPEC에 가장 보수적인 해석)
1. SPEC S7의 session.json/trials.csv 이름은 승인대로 <session_id>.{json,jsonl,csv}로 대체. session.json은 세션 정보만 담고 trial은 JSONL/CSV에 있다.
2. S7 trial 필드 중 "메타데이터"는 num_actions, num_negations, num_positive_actions, num_keypresses, sequence_length, num_unique_keys로 해석했다(S4의 파생 필드).
3. wall_clock_iso는 S7 목록에 없어 trial에 넣지 않았다(시각은 단조 시계 ms만).
4. 세션 종료 기록(S10)을 위해 SessionRecord에 end_reason(completed|interrupted)을 두었다.
