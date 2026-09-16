import re
from datetime import datetime

from PyQt5.QtGui import QPainter
from PyQt5.QtPrintSupport import QPrinter
from PyQt5.QtWidgets import (
    QFileDialog,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QStackedWidget,
    QVBoxLayout,
    QWidget,
)

from activities.dictation.repository import list_session_summaries_for_user
from ui.counselor_design_tokens import COLOR_ACCENT, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT, app_stylesheet, load_body_font_family
from ui.counselor.screen_block_performance import BlockPerformanceScreen
from ui.counselor.screen_characteristics_summary import CharacteristicsSummaryScreen
from ui.counselor.screen_data_quality import DataQualityScreen
from ui.counselor.screen_error_difficulty import ErrorDifficultyScreen
from ui.counselor.screen_memory_detail import MemoryDetailScreen
from ui.counselor.screen_notes import NotesScreen
from ui.counselor.screen_raw_transcript import RawTranscriptScreen
from ui.counselor.screen_session_overview import SessionOverviewScreen
from ui.counselor.screen_trend import TrendScreen
from ui.counselor.screen_trial_detail import TrialDetailScreen
from ui.counselor.screen_trial_list import TrialListScreen
from ui.counselor.sidebar import CounselorSidebar

ACTIVITY_TABS = ["받아 말하기", "목소리 반응하기", "기억하고 답변하기", "노래 속 단어 찾기", "청기 백기"]
_TRIAL_DETAIL_SCREEN_INDEX = 3  # NAV_ITEMS 순서와 일치해야 함


class CounselorMainWindow(QWidget):
    """상담가 모드 창. 좌측 고정 사이드바 + 우측 콘텐츠(QStackedWidget) 2분할 구조."""

    def __init__(self, user_id: str, session_id: str, parent=None):
        super().__init__(parent)
        self.user_id = user_id
        self.session_id = session_id

        body_font = load_body_font_family()
        self.setStyleSheet(app_stylesheet(body_font))
        self.setWindowTitle("AUDHAT - 상담가 모드")
        self.resize(1200, 800)

        root = QHBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)

        self.sidebar = CounselorSidebar()
        root.addWidget(self.sidebar)

        right = QVBoxLayout()
        right.setContentsMargins(24, 20, 24, 20)
        root.addLayout(right, stretch=1)

        right.addLayout(self._build_top_bar())

        self.stack = QStackedWidget()
        right.addWidget(self.stack, stretch=1)

        self.trial_detail_screen = TrialDetailScreen(session_id)
        self.screens = [
            SessionOverviewScreen(session_id),
            RawTranscriptScreen(session_id),
            TrialListScreen(session_id, on_row_selected=self.go_to_trial_detail),
            self.trial_detail_screen,
            BlockPerformanceScreen(session_id),
            ErrorDifficultyScreen(session_id),
            MemoryDetailScreen(session_id, on_transposition_row_selected=self.go_to_trial_detail),
            DataQualityScreen(session_id),
            TrendScreen(user_id),
            CharacteristicsSummaryScreen(session_id),
            NotesScreen(user_id, session_id),
        ]
        for screen in self.screens:
            self.stack.addWidget(screen)

        self.sidebar.navigate.connect(self.stack.setCurrentIndex)

    def _build_top_bar(self) -> QVBoxLayout:
        container = QVBoxLayout()

        info_row = QHBoxLayout()
        period_text = self._format_training_period()
        info_label = QLabel(f"사용자: {self.user_id}   ·   훈련 기간: {period_text}")
        info_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; font-weight: bold;")
        info_row.addWidget(info_label)
        info_row.addStretch(1)

        save_button = QPushButton("리포트 저장 (PDF)")
        save_button.setStyleSheet(f"background-color: {COLOR_ACCENT}; color: white; border-radius: 8px; padding: 8px 16px;")
        save_button.clicked.connect(self._on_save_report_clicked)
        info_row.addWidget(save_button)
        container.addLayout(info_row)

        tabs_row = QHBoxLayout()
        for label in ACTIVITY_TABS:
            tab = QPushButton(label)
            tab.setCheckable(True)
            is_active = label == "받아 말하기"
            tab.setChecked(is_active)
            tab.setEnabled(is_active)
            tab.setStyleSheet(
                f"""
                QPushButton {{ border-radius: 14px; padding: 6px 14px; background: #EFEAE2; color: {COLOR_CAPTION_TEXT}; }}
                QPushButton:checked {{ background: {COLOR_ACCENT}; color: white; }}
                QPushButton:disabled {{ color: #C7C0B4; }}
                """
            )
            tabs_row.addWidget(tab)
        tabs_row.addStretch(1)
        container.addLayout(tabs_row)

        return container

    def _format_training_period(self) -> str:
        summaries = list_session_summaries_for_user(self.user_id)
        dates = []
        for summary in summaries:
            match = re.match(r"SESSION_(\d{8})_", summary.session_id)
            if match:
                dates.append(datetime.strptime(match.group(1), "%Y%m%d").date())
        if not dates:
            return "-"
        return f"{min(dates).isoformat()} ~ {max(dates).isoformat()}"

    def go_to_trial_detail(self, trial_index: int) -> None:
        self.trial_detail_screen.select_trial(trial_index)
        self.stack.setCurrentIndex(_TRIAL_DETAIL_SCREEN_INDEX)
        self.sidebar.select(_TRIAL_DETAIL_SCREEN_INDEX)

    def _on_save_report_clicked(self) -> None:
        path, _ = QFileDialog.getSaveFileName(self, "리포트 저장", f"{self.session_id}.pdf", "PDF Files (*.pdf)")
        if not path:
            return

        printer = QPrinter(QPrinter.HighResolution)
        printer.setOutputFormat(QPrinter.PdfFormat)
        printer.setOutputFileName(path)

        current_screen = self.stack.currentWidget()
        painter = QPainter(printer)
        current_screen.render(painter)
        painter.end()
