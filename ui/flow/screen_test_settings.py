"""테스트 모드 설정 화면: 수행할 활동 선택, 활동별 반복 횟수(블록 수), 활동 순서(위/아래 이동)."""
from __future__ import annotations

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QCheckBox, QHBoxLayout, QLabel, QPushButton, QSpinBox, QVBoxLayout, QWidget

from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT, pill_button_style


class _Row(QWidget):
    def __init__(self, activity_id: str, name: str, default_blocks: int, parent=None):
        super().__init__(parent)
        self.activity_id = activity_id
        layout = QHBoxLayout(self)
        layout.setContentsMargins(4, 2, 4, 2)
        self.check = QCheckBox(name)
        self.check.setChecked(True)
        self.check.setMinimumWidth(170)
        self.blocks = QSpinBox()
        self.blocks.setRange(1, 20)
        self.blocks.setValue(default_blocks)
        self.blocks.setSuffix(" 회")
        self.up = QPushButton("▲")
        self.down = QPushButton("▼")
        for button in (self.up, self.down):
            button.setFixedWidth(34)
        layout.addWidget(self.check)
        layout.addWidget(self.blocks)
        layout.addWidget(self.up)
        layout.addWidget(self.down)


class TestSettingsScreen(QWidget):
    start_requested = pyqtSignal(list)  # [(activity_id, blocks)] 실행 순서대로

    def __init__(self, parent=None):
        super().__init__(parent)
        self.rows: list[_Row] = []
        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        title = QLabel("테스트 모드 설정")
        title.setAlignment(Qt.AlignHCenter)
        font = title.font()
        font.setPointSize(18)
        font.setBold(True)
        title.setFont(font)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)
        hint = QLabel("할 활동을 고르고, 반복 횟수(블록 수)와 순서를 정하세요.")
        hint.setAlignment(Qt.AlignHCenter)
        hint.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        outer.addWidget(hint)
        self.rows_layout = QVBoxLayout()
        outer.addLayout(self.rows_layout)
        self.error_label = QLabel("")
        self.error_label.setAlignment(Qt.AlignHCenter)
        self.error_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; font-size: 11px;")
        outer.addWidget(self.error_label)
        self.start_button = QPushButton("시작")
        self.start_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.start_button.setCursor(Qt.PointingHandCursor)
        self.start_button.clicked.connect(self._on_start)
        outer.addWidget(self.start_button, alignment=Qt.AlignHCenter)
        self.back_button = QPushButton("로그인 화면으로")
        self.back_button.setFlat(True)
        outer.addWidget(self.back_button, alignment=Qt.AlignHCenter)

    def set_activities(self, items: list[tuple[str, str, int]]) -> None:
        """items: [(activity_id, 표시 이름, 기본 블록 수)] 처음 순서."""
        for row in self.rows:
            self.rows_layout.removeWidget(row)
            row.deleteLater()
        self.rows = []
        for activity_id, name, blocks in items:
            row = _Row(activity_id, name, blocks)
            row.up.clicked.connect(lambda _c=False, r=row: self.move(r, -1))
            row.down.clicked.connect(lambda _c=False, r=row: self.move(r, 1))
            self.rows.append(row)
            self.rows_layout.addWidget(row)

    def move(self, row: _Row, delta: int) -> None:
        index = self.rows.index(row)
        target = index + delta
        if not 0 <= target < len(self.rows):
            return
        self.rows[index], self.rows[target] = self.rows[target], self.rows[index]
        for r in self.rows:
            self.rows_layout.removeWidget(r)
        for r in self.rows:
            self.rows_layout.addWidget(r)

    def order(self) -> list[str]:
        return [r.activity_id for r in self.rows]

    def selection(self) -> list[tuple[str, int]]:
        return [(r.activity_id, r.blocks.value()) for r in self.rows if r.check.isChecked()]

    def _on_start(self) -> None:
        selection = self.selection()
        if not selection:
            self.error_label.setText("활동을 하나 이상 고르세요.")
            return
        self.error_label.setText("")
        self.start_requested.emit(selection)
