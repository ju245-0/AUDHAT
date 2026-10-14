"""상담가 "전체" 탭(최소 구현). 활동 간 점수 합산·순위는 만들지 않으므로 점수 열이 없다."""
from __future__ import annotations

from PyQt5.QtWidgets import QGroupBox, QLabel, QScrollArea, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.integration.overall import OverallSummary
from ui.counselor.report_adapter import NO_RECORD_TEXT

STATUS_LABELS = {"completed": "완료", "partial": "일부만 수행", "aborted": "중단", "not_done": "수행 기록 없음",
                 "test_partial": "(테스트·부분)", "test_completed": "(테스트)"}
CAPTION = "활동별 기록을 나란히 보여 주는 화면입니다. 활동 간 점수 합산이나 순위는 제공하지 않습니다."


def _table(headers: list[str], rows: list[list[str]]) -> QTableWidget:
    table = QTableWidget(len(rows), len(headers))
    table.setHorizontalHeaderLabels(headers)
    table.setEditTriggers(QTableWidget.NoEditTriggers)
    for r, row in enumerate(rows):
        for c, value in enumerate(row):
            table.setItem(r, c, QTableWidgetItem(value))
    table.resizeColumnsToContents()
    table.setMinimumHeight(min(320, 40 + 28 * max(1, len(rows))))
    return table


def _group(title: str, *widgets: QWidget) -> QGroupBox:
    box = QGroupBox(title)
    layout = QVBoxLayout(box)
    for widget in widgets:
        layout.addWidget(widget)
    return box


def _label(text: str) -> QLabel:
    label = QLabel(text)
    label.setWordWrap(True)
    return label


class OverallScreen(QScrollArea):
    def __init__(self, summary: OverallSummary, parent=None):
        super().__init__(parent)
        self.summary = summary
        self.setWidgetResizable(True)
        body = QWidget()
        layout = QVBoxLayout(body)
        names = summary.display_names

        title = QLabel(f"전체 · {summary.user_id}")
        title.setStyleSheet("font-weight: bold; font-size: 16px;")
        layout.addWidget(title)
        layout.addWidget(_label(CAPTION))

        # 1. 오늘/주기의 활동 구성과 완료 분량
        rows = [[r.date + (" (오늘)" if r.is_today else ""), f"{r.day_index}일차", r.display_name,
                 STATUS_LABELS.get(r.status, r.status),
                 f"{r.completed_blocks}/{r.planned_blocks} 블록" if r.planned_blocks is not None else NO_RECORD_TEXT]
                for r in summary.day_rows]
        layout.addWidget(_group(
            f"{summary.cycle_index}주기 활동 구성과 완료 분량 (주기 = 계획된 {summary.cycle_days}일)",
            _table(["날짜", "일차", "활동", "상태", "완료 분량"], rows) if rows else _label("아직 계획된 날이 없음")))

        # 2. planner 배분표
        rows = [[r.display_name, f"{r.lower_bound:.1f}", str(r.lower_bound_days), str(r.planned_days),
                 str(r.completed_days), f"{r.remaining:.1f}"] for r in summary.planner_rows]
        layout.addWidget(_group(
            "planner 배분표 (하한선은 주기 안에서 최소로 배정할 날 수)",
            _table(["활동", "하한선(소수)", "하한선(일)", "계획된 날", "완료한 날", "남은 하한선"], rows)))

        # 3. 선호 선택 기록
        history = [[h["date"], ", ".join(names.get(a, a) for a in h["today"]),
                    ", ".join(names.get(a, a) for a in h["options"]), names.get(h["chosen"], h["chosen"])]
                   for h in summary.preference_history]
        status = [f"{names.get(a, a)}: 연속 선택 {n}회"
                  + (f" · 선택지에서 제외 중(남은 기회 {summary.preference_exclusions[a]})"
                     if summary.preference_exclusions.get(a) else "")
                  for a, n in summary.preference_streaks.items() if n or summary.preference_exclusions.get(a)]
        extra = [_label("\n".join(status))] if status else []
        layout.addWidget(_group(
            "선호 선택 기록 (사용자가 고른 가장 마음에 드는 활동, 참고 자료)",
            _table(["날짜", "오늘의 활동", "선택지", "선택"], history) if history else _label("선택 기록이 없음"),
            *extra))

        # 4. 기분·참여 자기보고 요약(가드 통과 문구만)
        layout.addWidget(_group("기분·참여 자기보고 요약", *[_label(line) for line in summary.selfreport_lines]))

        # 5. 활동별 데이터 품질 요약
        rows = []
        for q in summary.quality_rows:
            counts = " · ".join(f"{STATUS_LABELS.get(k, k)} {v}" for k, v in q.status_counts.items()) or "-"
            rows.append([q.display_name, str(q.sessions), counts, str(q.total_trials), str(q.invalid_trials),
                         "미지원" if q.low_confidence_trials is None else str(q.low_confidence_trials),
                         str(q.analysis_failures), " / ".join(q.warnings) or "-"])
        layout.addWidget(_group(
            "활동별 데이터 품질 요약",
            _table(["활동", "세션 수", "상태", "문항", "무효", "신뢰도 낮음", "분석 실패", "주의 사항"], rows)))
        layout.addStretch(1)
        self.setWidget(body)
