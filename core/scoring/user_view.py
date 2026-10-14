"""사용자(참여자)에게 보여줄 값만 고른 요약. 상담가용 세부 값(오류 분포, 요소별 값, 판정 보류 등)은 담지 않는다.

문구 원칙: 진단·능력 평가·치료 효과로 읽히는 표현을 쓰지 않고, 지난주와는 해석 없이 값만 나란히 보여 준다.
점수는 참고용 초안이며 원자료(맞은 횟수)를 먼저 보여 준다.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from core.scoring import records
from core.scoring.engine import APP_TO_CONFIG, load_config
from core.scoring.session import evaluate
from core.scoring.weekly import week_range
from report.interpretation_guard import find_blacklisted_term

# 사용자 화면에 쓰지 않는 표현(진단·평가·치료 효과·방향 판단으로 읽힐 수 있는 말)
USER_FORBIDDEN = ("진단", "능력", "치료", "결핍", "장애", "향상", "악화", "개선", "호전", "낮", "높", "부족", "ADHD", "판정")
NOTE = "활동 중 기록된 값을 정리한 참고용 초안이에요."
NO_RECORD = "기록 없음"


def _percent(score: float | None) -> int | None:
    return None if score is None else round(score)


def _detail_lines(app_activity: str, ev: dict) -> list[str]:
    """원자료 건수를 쉬운 말로(점수보다 먼저 보이는 값)."""
    c = ev["counts"]
    n = ev["n"]
    if app_activity == "voice_response":
        hits = c.get("HIT", 0)
        transitions = hits + c.get("LAT", 0) + c.get("WRG", 0) + c.get("OMI", 0)
        return [f"목소리가 바뀐 곳에서 알맞게 누른 횟수: {hits} / {transitions}", f"누르지 않아도 되는 곳에서 누른 횟수: {c.get('COM', 0)}"]
    if app_activity == "cheonggi_baekgi":
        wrong = sum(c.get(k, 0) for k in ("OMI", "SHT", "INS", "WRG", "NEG", "NRS"))
        return [f"지시를 따라 한 횟수(기록된 지시 {n}개 기준): {max(0, n - wrong)} / {n}"]
    if app_activity == "dictation":
        exact = (ev.get("metrics") or {}).get("문장완전일치율")
        return [f"문장을 그대로 말한 비율: {'-' if exact is None else f'{round(exact * 100)}%'} (문장 {n}개)"]
    if app_activity == "song_word":
        targets = c.get("HIT", 0) + c.get("LAT", 0) + c.get("OMI", 0)
        lines = [f"목표 단어가 들릴 때 알맞게 누른 횟수: {c.get('HIT', 0) + c.get('LAT', 0)} / {targets}",
                 f"목표가 아닌 곳에서 누른 횟수: {c.get('COM', 0)}"]
        report = ev.get("report_extra") or {}
        if report.get("R") is not None:  # 사후 보고를 낸 뒤에만 정답 횟수가 쓰인다
            lines.append(f"내가 센 횟수: {report['R']} · 실제 횟수: {report['N']}")
        return lines
    if app_activity == "recall_answer":
        right = c.get("HIT", 0)
        return [f"맞게 답한 횟수: {right} / {n}"]
    return []


def activity_card(repository, user_id: str, app_activity: str, session_id: str, today: date | None = None, cfg: dict | None = None) -> dict | None:
    """결과 카드에 붙일 값. 채점 기록이 없거나 자료가 부족하면 percent가 None이다(카드는 "완료"로 보인다)."""
    cfg = cfg or load_config()
    folder = repository.session_folder(user_id, app_activity, session_id) if repository else None
    record = records.load_record(folder) if folder else None
    if record is None:
        return None
    ev = evaluate(cfg, record, records.effective_corrections(records.load_correction_log(folder)))
    lines = _detail_lines(app_activity, ev)
    percent = None if ev["insufficient"] or not ev["score"] else _percent(ev["score"]["S"])
    previous = previous_week_value(repository, user_id, app_activity, today or date.today(), cfg, exclude_session=session_id)
    if percent is not None and previous is not None:
        lines.append(f"지난주 같은 활동: {previous}점 · 이번: {percent}점")  # 값만 나란히
    lines.append(NOTE)
    return {"percent": percent, "lines": [line for line in lines if find_blacklisted_term(line) is None and not _forbidden(line)],
            "test_mode": bool(record.get("test_mode"))}


def _forbidden(text: str) -> bool:
    return any(word in text for word in USER_FORBIDDEN)


def previous_week_value(repository, user_id: str, app_activity: str, today: date, cfg: dict, exclude_session: str | None = None) -> int | None:
    """지난주에 한 같은 활동의 가장 최근 세션 요약 점수(테스트 세션 제외)."""
    this_start, _ = week_range(today)
    start, end = this_start - timedelta(days=7), this_start - timedelta(days=1)
    best: tuple[str, int] | None = None
    for session_date, folder, payload in repository.session_folders(user_id, app_activity):
        if payload["session_id"] == exclude_session or not (start <= date.fromisoformat(session_date) <= end):
            continue
        record = records.load_record(folder)
        if record is None or record.get("test_mode"):
            continue
        ev = evaluate(cfg, record, records.effective_corrections(records.load_correction_log(folder)))
        if ev["insufficient"] or not ev["score"]:
            continue
        key = (session_date, payload["started_at"])
        if best is None or key > best[0]:
            best = (key, _percent(ev["score"]["S"]))
    return None if best is None else best[1]
