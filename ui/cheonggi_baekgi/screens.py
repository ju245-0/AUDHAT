"""청기백기 화면: 시작/안내, 연습 확인, trial(마이크 아이콘만), 대기, 결과.

디자인 토큰·아이콘·블록 종료 화면·기분 묻기는 기존 모듈을 import해서 쓴다(수정 없음).
"""
from __future__ import annotations

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import (
    QAbstractItemView,
    QHeaderView,
    QLabel,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from ui.cheonggi_baekgi.input_capture import KeyCaptureWidget
from ui.design_tokens import (
    COLOR_ACCENT_LISTEN,
    COLOR_ACCENT_SPEAK,
    COLOR_BODY_TEXT,
    COLOR_ICON_BG_TEAL,
    COLOR_TITLE_TEXT,
    pill_button_style,
)
from ui.icon_badge import IconBadge


def _centered(parent: QWidget) -> QVBoxLayout:
    layout = QVBoxLayout(parent)
    layout.setAlignment(Qt.AlignCenter)
    layout.setSpacing(20)
    return layout


def _label(text: str, color: str, point_size: int, bold: bool = False) -> QLabel:
    label = QLabel(text)
    label.setAlignment(Qt.AlignHCenter)
    label.setWordWrap(True)
    font = label.font()
    font.setPointSize(point_size)
    font.setBold(bold)
    label.setFont(font)
    label.setStyleSheet(f"color: {color}; background: transparent;")
    return label


class StartScreen(QWidget):
    """시작 화면(받아 말하기와 같은 방식: 아이콘 + 제목 + 알약형 시작하기 버튼)."""

    start_clicked = pyqtSignal()

    def __init__(self, title: str, button_text: str, parent=None):
        super().__init__(parent)
        layout = _centered(self)
        layout.addWidget(IconBadge("headphone", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        layout.addWidget(_label(title, COLOR_TITLE_TEXT, 22, bold=True))
        self.start_button = QPushButton(button_text)
        self.start_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.start_button.setCursor(Qt.PointingHandCursor)
        self.start_button.clicked.connect(self.start_clicked.emit)
        layout.addWidget(self.start_button, alignment=Qt.AlignHCenter)


class GuideScreen(QWidget):
    """안내 문구 표시(음성과 함께). 안내 3문장 / 연습 안내 / 본 활동 안내에 공용."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self._layout = _centered(self)
        self._layout.addWidget(IconBadge("headphone", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        self.line_labels: list[QLabel] = []

    def set_lines(self, lines: list[str]) -> None:
        for label in self.line_labels:
            self._layout.removeWidget(label)
            label.deleteLater()
        self.line_labels = [_label(line, COLOR_BODY_TEXT, 14) for line in lines]
        for label in self.line_labels:
            self._layout.addWidget(label)


class TrialScreen(KeyCaptureWidget):
    """trial 화면: 정적 마이크 아이콘만(ITI에는 아이콘도 숨김). 키 입력을 직접 받는다."""

    def __init__(self, parent=None, **kwargs):
        super().__init__(parent, **kwargs)
        layout = _centered(self)
        self.icon = IconBadge("microphone", COLOR_ACCENT_SPEAK, "#FFFFFF")
        layout.addWidget(self.icon, alignment=Qt.AlignHCenter)
        self.icon.hide()

    def set_icon_visible(self, visible: bool) -> None:
        self.icon.setVisible(visible)


class PracticeFeedbackScreen(QWidget):
    """연습 직후 확인 화면(유일한 예외): 입력과 정답을 보여 준다."""

    def __init__(self, input_label: str, target_label: str, parent=None):
        super().__init__(parent)
        self._input_label, self._target_label = input_label, target_label
        layout = _centered(self)
        self.input_row = _label("", COLOR_TITLE_TEXT, 20, bold=True)
        self.target_row = _label("", COLOR_BODY_TEXT, 20, bold=True)
        layout.addWidget(self.input_row)
        layout.addWidget(self.target_row)

    def set_values(self, response_events: str, target_events: str) -> None:
        self.input_row.setText(f"{self._input_label}: {response_events or '-'}")
        self.target_row.setText(f"{self._target_label}: {target_events}")


class WaitingScreen(QWidget):
    def __init__(self, text: str, parent=None):
        super().__init__(parent)
        _centered(self).addWidget(_label(text, COLOR_BODY_TEXT, 14))


class ResultScreen(QWidget):
    """S9: 번호 / 입력 / 정답 / 정오(○×) 표와 정답 trial 수만. 연습·invalid trial 제외."""

    close_clicked = pyqtSignal()
    HEADERS = ["번호", "입력", "정답", "정오"]

    def __init__(self, title: str, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setSpacing(16)
        layout.addWidget(_label(title, COLOR_TITLE_TEXT, 18, bold=True))
        self.table = QTableWidget(0, len(self.HEADERS))
        self.table.setHorizontalHeaderLabels(self.HEADERS)
        self.table.setEditTriggers(QAbstractItemView.NoEditTriggers)
        self.table.setSelectionMode(QAbstractItemView.NoSelection)
        self.table.verticalHeader().hide()
        font = self.table.font()
        font.setPointSize(12)
        self.table.setFont(font)
        header = self.table.horizontalHeader()
        header.setSectionResizeMode(QHeaderView.Stretch)
        layout.addWidget(self.table, 1)
        self.count_label = _label("", COLOR_BODY_TEXT, 12)
        self.count_label.setAlignment(Qt.AlignRight | Qt.AlignVCenter)
        layout.addWidget(self.count_label)
        close_button = QPushButton("마치기")
        close_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        close_button.setCursor(Qt.PointingHandCursor)
        close_button.clicked.connect(self.close_clicked.emit)
        layout.addWidget(close_button, alignment=Qt.AlignHCenter)

    def set_records(self, records) -> None:
        rows = [r for r in records if not r.is_practice and not r.invalid]
        self.table.setRowCount(len(rows))
        for index, record in enumerate(rows, start=1):
            values = (str(index), record.response_events, record.target_events, "○" if record.trial_accuracy else "×")
            for column, value in enumerate(values):
                item = QTableWidgetItem(value)
                item.setTextAlignment(Qt.AlignCenter)
                item.setFlags(item.flags() & ~Qt.ItemIsEditable)
                self.table.setItem(index - 1, column, item)
        correct = sum(1 for r in rows if r.trial_accuracy)
        self.count_label.setText(f"정답 {correct} / {len(rows)}")
        self.table.resizeRowsToContents()
