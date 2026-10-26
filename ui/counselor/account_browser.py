"""상담가 모드 첫 화면: 계정 ID 목록 -> 세션 목록(날짜순, 중단은 "중단") -> 세션 한 화면(활동 5개 기록, 활동별 흥미도, 오늘의 활동 평가).

"일반 기록"과 "테스트 기록" 탭이 따로 있고, 두 탭은 서로 다른 저장소(data/ 와 data/test_mode/)만 읽는다.
"""
from __future__ import annotations

from pathlib import Path

from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import (
    QAbstractItemView,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    QScrollArea,
    QTableWidget,
    QTableWidgetItem,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from core.integration import test_mode as test_mode_module
from core.integration.storage import DATA_DIR
from core.store.catalog import SessionCatalog, session_label
from core.store.flow_sessions import NO_RECORD_INTERRUPTED
from ui.design_tokens import app_stylesheet, load_app_font_family

INTEREST_NAMES = {1: "매우 재미없음", 2: "재미없음", 3: "보통", 4: "재미있음", 5: "매우 재미있음"}
ITEM_COLUMNS = ["번호", "블록", "자극", "응답", "반응시간(ms)", "결과", "값", "태그"]


def interest_text(activity: dict) -> str:
    interest = activity.get("interest")
    if isinstance(interest, int):
        return f"{interest} / 5 ({INTEREST_NAMES.get(interest, '')})"
    if interest is not None:
        return str(interest)
    legacy = activity.get("legacy_mood")
    if legacy:
        return f"기분 평가(이전 기록): {legacy['label']}"
    return "-"


def evaluation_text(record: dict) -> str:
    evaluation = record.get("daily_evaluation")
    if evaluation is None:
        return "-"
    if isinstance(evaluation, dict):
        return evaluation.get("text") or "(빈 평가)"
    return str(evaluation)


def _cell(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float):
        return f"{value:.0f}"
    return str(value)


class SessionDetailView(QScrollArea):
    """세션 하나를 한 화면에: 활동별 기록 표 + 활동별 흥미도 + 오늘의 활동 평가."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWidgetResizable(True)
        self._body = QWidget()
        self._layout = QVBoxLayout(self._body)
        self.setWidget(self._body)
        self.tables: list[QTableWidget] = []
        self.interest_labels: list[QLabel] = []
        self.evaluation_label: QLabel | None = None
        self.header_label: QLabel | None = None
        self.show_record(None)

    def _clear(self) -> None:
        while self._layout.count():
            item = self._layout.takeAt(0)
            if item.widget() is not None:
                item.widget().deleteLater()
        self.tables, self.interest_labels = [], []
        self.evaluation_label = self.header_label = None

    def show_record(self, record: dict | None) -> None:
        self._clear()
        if record is None:
            self._layout.addWidget(QLabel("세션을 선택하세요."))
            self._layout.addStretch(1)
            return
        status = {"completed": "완료", "interrupted": "중단", "in_progress": "진행 중"}.get(record.get("status"), record.get("status"))
        self.header_label = QLabel(f"{record.get('user_id')} · {str(record.get('started_at') or '')[:16].replace('T', ' ')} · {status}")
        font = self.header_label.font()
        font.setBold(True)
        self.header_label.setFont(font)
        self._layout.addWidget(self.header_label)
        for activity in record["activities"]:
            title = QLabel(f"[{activity['order']}] {activity['display_name']}  -  {activity['status']}")
            title_font = title.font()
            title_font.setBold(True)
            title.setFont(title_font)
            self._layout.addWidget(title)
            table = QTableWidget(len(activity["items"]), len(ITEM_COLUMNS))
            table.setHorizontalHeaderLabels(ITEM_COLUMNS)
            table.setEditTriggers(QAbstractItemView.NoEditTriggers)
            table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeToContents)
            table.horizontalHeader().setStretchLastSection(True)
            table.setMinimumHeight(min(260, 32 + 28 * max(1, len(activity["items"]))))
            for row, item in enumerate(activity["items"]):
                values = [item.get("index"), item.get("block"), item.get("stimulus"), item.get("response"), item.get("rt_ms"),
                          item.get("outcome"), item.get("value"), ", ".join(item.get("tags") or [])]
                for column, value in enumerate(values):
                    table.setItem(row, column, QTableWidgetItem(_cell(value)))
            self._layout.addWidget(table)
            self.tables.append(table)
            interest = QLabel(f"흥미도 평가: {interest_text(activity)}")
            self._layout.addWidget(interest)
            self.interest_labels.append(interest)
        self.evaluation_label = QLabel(f"오늘의 활동 평가: {evaluation_text(record)}")
        self.evaluation_label.setWordWrap(True)
        self._layout.addWidget(self.evaluation_label)
        self._layout.addStretch(1)


class AccountBrowser(QWidget):
    """ID 목록 | 세션 목록 | 세션 상세."""

    def __init__(self, catalog: SessionCatalog, parent=None, detail_opener=None):
        super().__init__(parent)
        self.catalog = catalog
        self.detail_opener = detail_opener
        self._records: list[dict] = []
        layout = QHBoxLayout(self)

        left = QVBoxLayout()
        left.addWidget(QLabel("계정 ID"))
        self.id_list = QListWidget()
        self.id_list.setMaximumWidth(150)
        left.addWidget(self.id_list)
        layout.addLayout(left)

        middle = QVBoxLayout()
        middle.addWidget(QLabel("세션 (날짜순)"))
        self.session_list = QListWidget()
        self.session_list.setMaximumWidth(260)
        middle.addWidget(self.session_list)
        self.analysis_button = QPushButton("활동별 상세 분석 보기")
        self.analysis_button.setEnabled(False)
        self.analysis_button.clicked.connect(self._open_analysis)
        middle.addWidget(self.analysis_button)
        layout.addLayout(middle)

        self.detail = SessionDetailView()
        layout.addWidget(self.detail, stretch=1)

        self.id_list.currentRowChanged.connect(self._on_user_selected)
        self.session_list.currentRowChanged.connect(self._on_session_selected)
        self.refresh()

    def refresh(self) -> None:
        self.id_list.blockSignals(True)
        self.id_list.clear()
        for user_id in self.catalog.user_ids():
            self.id_list.addItem(user_id)
        self.id_list.blockSignals(False)
        self.session_list.clear()
        self.detail.show_record(None)
        self.analysis_button.setEnabled(False)

    def current_user(self) -> str | None:
        item = self.id_list.currentItem()
        return item.text() if item else None

    def _on_user_selected(self, row: int) -> None:
        self.session_list.clear()
        self.detail.show_record(None)
        user_id = self.current_user()
        self._records = self.catalog.sessions(user_id) if user_id else []
        for record in self._records:
            item = QListWidgetItem(session_label(record))
            if record.get("status") == "interrupted":
                item.setForeground(Qt.darkRed)
            self.session_list.addItem(item)
        if not self._records:
            self.session_list.addItem("(세션 없음)")
        self.analysis_button.setEnabled(bool(user_id) and self.detail_opener is not None)

    def _on_session_selected(self, row: int) -> None:
        if 0 <= row < len(self._records):
            self.detail.show_record(self._records[row])

    def _open_analysis(self) -> None:
        if self.detail_opener is not None and self.current_user():
            self.detail_opener(self.current_user())


class CounselorHome(QTabWidget):
    """상담가 모드 창: "일반 기록" 탭과 "테스트 기록" 탭."""

    def __init__(self, initial_tab: str = "normal", data_dir: Path = DATA_DIR, test_root: Path | None = None, parent=None):
        super().__init__(parent)
        self.setStyleSheet(app_stylesheet(load_app_font_family()))
        self.setWindowTitle("AUDHAT 상담가 모드")
        self.resize(1000, 640)
        test_root = Path(test_root) if test_root else test_mode_module.default_test_root()
        self.normal_browser = AccountBrowser(SessionCatalog(data_dir), detail_opener=self._open_normal_analysis)
        self.test_browser = AccountBrowser(SessionCatalog(test_root / "data", test_root / "daily"))
        self.addTab(self.normal_browser, "일반 기록")
        self.addTab(self.test_browser, "테스트 기록")
        self.setCurrentWidget(self.test_browser if initial_tab == "test" else self.normal_browser)
        self._analysis_windows: list = []

    def _open_normal_analysis(self, user_id: str) -> None:
        """기존 활동별 상담가 화면(점수·오류 분석)을 연다."""
        from core.integration.bootstrap import build_report_service
        from ui.counselor.main_window import CounselorMainWindow

        service = build_report_service()
        latest = None
        for tab in service.tabs(user_id):
            if tab.has_data:
                for choice in service.sessions(user_id, tab.activity_id):
                    candidate = (choice.started_at, tab.activity_id, choice.session_id)
                    latest = candidate if latest is None or candidate > latest else latest
        window = CounselorMainWindow(user_id=user_id, session_id=latest[2] if latest else None, service=service,
                                     activity_id=latest[1] if latest else None)
        window.show()
        self._analysis_windows.append(window)
