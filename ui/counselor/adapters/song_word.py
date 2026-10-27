"""song_word(노래 속 단어 찾기) 상담가 ReportAdapter.

원자료 건수(HIT/LAT/OMI/COM/CNT)와 Hit rate·False alarm rate 같은 요약 지표가 먼저, 활동 점수는 참고 요약이다. 점수가 요약 지표를 대신하지 않는다.
세부(오류 분포, 요소별 값, 시행별 판정, 보고 R·N, 임시값 표시)는 "채점 결과(참고용 초안)" 화면이 보여 준다.
"""
from __future__ import annotations

from core.integration.adapters.song_word import ACTIVITY_ID, TEMPORARY_NOTICE
from core.integration.contracts import SEMANTIC_COLORS, ErrorCategorySpec, MetricSpec
from core.integration.report import MetricValue, ReportContext
from ui.counselor.report_adapter import NO_RECORD_TEXT, CardSpec, CounselorReportAdapter

OUTCOME_NAMES = {"hit": "HIT 제때 반응", "lat": "LAT 늦은 정반응", "omi": "OMI 누락", "com": "COM 오경보", "correct_rejection": "누르지 않음(정상 거부)"}
ERROR_CATEGORIES = (
    ErrorCategorySpec("OMI", "누락", "omission"), ErrorCategorySpec("COM", "오경보", "commission"),
    ErrorCategorySpec("LAT", "늦은 정반응(반응 속도 페널티)", "other"), ErrorCategorySpec("CNT", "등장 횟수 보고 오차", "other"),
)
_LIMITATIONS = (
    "이 활동의 점수는 참고용 지표이며 임상적 결론을 대신하지 않음",
    "반응 창 길이와 늦은 구간 폭은 임시값(미확정)일 수 있으며, 확정되면 같은 기록도 다시 계산해야 함",
    "목표·비목표 기회의 시각을 사람이 확인하기 전(검증 전)의 음원 팩 기록도 일반 기록으로 집계하며, \"검증 전\"으로만 표시함",
    "곡 친숙도, 보컬 두드러짐, 가사 명료도가 누락과 늦은 반응에 영향을 줄 수 있음",
    "사후 보고 오차는 기억 외에 실시간 집계 전략, 주의 이탈, 수량 판단의 영향이 섞여 있어 오차만으로 원인을 단정하지 않음",
    "구간별 기회 수가 적으면 비율이 크게 흔들림",
)


def _counts(ctx: ReportContext) -> dict[str, int]:
    out = {"hit": 0, "lat": 0, "omi": 0, "com": 0, "correct_rejection": 0}
    for t in ctx.valid_trials:
        if t.outcome_label in out:
            out[t.outcome_label] += 1
    return out


def _rate(numerator: int, denominator: int, label: str = "") -> MetricValue:
    if not denominator:
        return MetricValue(unavailable_reason="데이터 부족")
    return MetricValue(value=numerator / denominator * 100, text=f"{numerator / denominator * 100:.0f}%{label}", n=denominator)


def _targets(c: dict) -> int:
    return c["hit"] + c["lat"] + c["omi"]


def _hit_rate(ctx):
    c = _counts(ctx)
    return _rate(c["hit"], _targets(c))


def _late_rate(ctx):
    c = _counts(ctx)
    return _rate(c["lat"], _targets(c))


def _omission_rate(ctx):
    c = _counts(ctx)
    return _rate(c["omi"], _targets(c))


def _false_alarm_rate(ctx):
    c = _counts(ctx)
    return _rate(c["com"], c["com"] + c["correct_rejection"])


def _report(ctx):
    metrics = (ctx.summary.metrics if ctx.summary else None) or {}
    reports = [r for r in (metrics.get("reports") or []) if r.get("R") is not None]
    if len(reports) > 1:  # 곡이 여러 개: 곡마다 보고한 횟수를 나란히
        return MetricValue(text=" · ".join(f"곡{i} 보고 {r['R']}회 / 실제 {r['N']}회" for i, r in enumerate(reports, start=1)), n=len(reports))
    report = metrics.get("report") or {}
    if report.get("R") is None:
        return MetricValue(unavailable_reason="보고 없음(보고 쪽은 점수에서 제외)")
    return MetricValue(text=f"보고 {report['R']}회 / 실제 {report['N']}회 (R−N {report['signed']:+d})", n=1)


def _song_label(trial) -> str:
    return f"곡{trial.item_index} ({(trial.condition or {}).get('pack_id', '')})" if trial.item_index else ""


def _rt(ctx):
    rt = (ctx.summary.metrics.get("rt") if ctx.summary else None) or {}
    if not rt.get("median"):
        return MetricValue(unavailable_reason="데이터 부족")
    cv = rt.get("cv")
    return MetricValue(text=f"중앙값 {rt['median']:.0f} ms · 변동성 " + ("자료 부족" if cv is None else f"CV {cv:.2f}"), n=rt.get("n"))


class SongWordReportAdapter(CounselorReportAdapter):
    activity_id = ACTIVITY_ID
    score_label = "활동 요약 점수(참고용 초안)"
    block_extra_header = "제때 반응/목표"
    limitation_texts = _LIMITATIONS
    error_categories = ERROR_CATEGORIES

    metrics = (
        MetricSpec("hit_rate", "적중률(Hit rate)", None, "main", _hit_rate, ("overview",), "자체 설계"),
        MetricSpec("false_alarm_rate", "False alarm rate", None, "main", _false_alarm_rate, ("overview",), "자체 설계",
                   "비목표 기회 수가 적으면 크게 흔들림"),
        MetricSpec("late_rate", "지연 반응률", None, "sub", _late_rate, ("overview",), "자체 설계", "반응 창 길이는 임시값(미확정)"),
        MetricSpec("omission_rate", "누락률", None, "sub", _omission_rate, ("overview",), "자체 설계"),
        MetricSpec("report_error", "등장 횟수 보고", None, "sub", _report, ("overview",), "자체 설계", "기억 외 요인이 섞임. 탐색적 지표"),
        MetricSpec("rt", "반응 시간(HIT·LAT)", None, "sub", _rt, ("overview",), "자체 설계", "요소 가중치와 별도 지표. 활동 점수에는 일부 반영"),
    )

    def planned_trial_count(self, ctx: ReportContext) -> int | None:
        return None  # 기록 단위가 문제 수와 달라(문제 1개에 여러 기회/전환) 계획 문제 수와 비교하지 않고 기록된 문항 수를 쓴다

    def overview_warnings(self, ctx: ReportContext) -> list[str]:
        warnings = []
        settings = ctx.settings()
        if settings.get("temporary"):
            warnings.append(f"임시값(미확정): {TEMPORARY_NOTICE}. 반응 창 {settings.get('window_ms')} ms · 늦은 구간 폭 {settings.get('late_tol_ms')} ms")
        auto = (settings.get("pack") or {}).get("nontarget") or {}
        if auto.get("generated"):
            warnings.append(f"비목표 기회 자동 생성, 칸 {auto['step_ms']:g}ms, 총 {auto['count']}개")
        unverified = [p.get("id") for p in settings.get("packs", []) if not p.get("verified")]
        if unverified:
            warnings.append("검증 전: " + ", ".join(dict.fromkeys(str(i) for i in unverified)))
        if ctx.result and ctx.result.test_mode:
            warnings.append("테스트 세션: 주간 집계와 보고서에서 제외됩니다")
        warnings += [w for w in (ctx.result.quality.warnings if ctx.result else []) if w.startswith("음원 팩 검증 실패")]
        return warnings

    def raw_table(self, ctx: ReportContext):
        headers = ["곡", "기회", "시각(ms)", "자동 분류", "입력", "반응시간(ms)", "비고"]
        rows = [[_song_label(t), "목표" if t.condition.get("opportunity") == "target" else "비목표", f"{t.condition.get('onset_ms', 0):.0f}",
                 (t.detail or {}).get("auto", NO_RECORD_TEXT), str((t.detail or {}).get("input", "")),
                 "-" if t.response_delay_sec is None else f"{t.response_delay_sec * 1000:.0f}", (t.detail or {}).get("note", "")]
                for t in ctx.trials]
        return headers, rows

    def trial_table(self, ctx: ReportContext):
        headers = ["번호", "곡", "기회", "시각", "결과", "반응시간"]
        rows, styles = [], []
        for t in ctx.trials:
            rows.append([str(t.trial_index), _song_label(t), "목표" if t.condition.get("opportunity") == "target" else "비목표",
                         f"{t.condition.get('onset_ms', 0) / 1000:.1f}초", OUTCOME_NAMES.get(t.outcome_label or "", t.outcome_label or NO_RECORD_TEXT),
                         "-" if t.response_delay_sec is None else f"{t.response_delay_sec * 1000:.0f} ms"])
            styles.append({} if t.score is None else {"score_col": 4, "score": t.score / 100})
        return headers, rows, styles

    def quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        quality = ctx.result.quality if ctx.result else None
        return [CardSpec(str(len(ctx.valid_trials)), "목표·비목표 기회"),
                CardSpec("예" if ctx.settings().get("temporary") else "아니오", "임시값(미확정) 사용"),
                CardSpec("예" if ctx.result and ctx.result.test_mode else "아니오", "테스트 세션"),
                CardSpec(str(len(quality.warnings)) if quality else NO_RECORD_TEXT, "주의 사항")]

    def trend_ylabel(self) -> str:
        return "활동 요약 점수(참고, %)"
