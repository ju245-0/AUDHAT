import uuid
from datetime import datetime

from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QMessageBox, QStackedWidget, QVBoxLayout, QWidget

from activities.dictation.question_bank import load_question_bank
from activities.dictation.schema import TrialRecord
from ui.design_tokens import COLOR_WORDMARK_TEXT, app_stylesheet, load_app_font_family
from ui.dictation_screens import BlockCheckpointScreen, CompleteScreen, ListeningScreen, SpeakingScreen, StartScreen
from ui.dictation_session_worker import DictationSessionWorker

# 문항 1개당 대략적인 소요 시간 추정치(TTS 재생 + 신호음 + 발화). 시작 화면의
# "예상 시간" 캡션 계산에만 쓰이는 값이라 실제 측정치가 아니어도 된다.
AVG_SECONDS_PER_TRIAL_ESTIMATE = 12


class DictationUserWindow(QWidget):
    """받아 말하기 사용자 모드 화면. START/LISTENING/SPEAKING/BLOCK_CHECKPOINT/COMPLETE
    5개 상태를 QStackedWidget으로 오간다. 상태 전이 로직 자체는 DictationSessionWorker가
    담당하고, 이 클래스는 그 시그널을 받아 화면만 바꾼다(결합도를 낮추기 위함)."""

    def __init__(self, tts, stt, user_id: str = "local_user", parent=None):
        super().__init__(parent)
        self.tts = tts
        self.stt = stt
        self.user_id = user_id
        self.worker: DictationSessionWorker | None = None

        font_family = load_app_font_family()
        self.setStyleSheet(app_stylesheet(font_family))
        self.setWindowTitle("AUDHAT - 받아 말하기")
        self.resize(480, 640)

        root_layout = QVBoxLayout(self)
        root_layout.setContentsMargins(24, 16, 24, 24)

        top_bar = QHBoxLayout()
        wordmark = QLabel("AUDHAT")
        wordmark.setStyleSheet(f"color: {COLOR_WORDMARK_TEXT}; background: transparent; font-size: 11px;")
        top_bar.addWidget(wordmark, alignment=Qt.AlignLeft)
        top_bar.addStretch(1)
        root_layout.addLayout(top_bar)

        self.stack = QStackedWidget()
        root_layout.addWidget(self.stack, stretch=1)

        self.start_screen = StartScreen()
        self.listening_screen = ListeningScreen()
        self.speaking_screen = SpeakingScreen()
        self.checkpoint_screen = BlockCheckpointScreen()
        self.complete_screen = CompleteScreen()

        for screen in (
            self.start_screen,
            self.listening_screen,
            self.speaking_screen,
            self.checkpoint_screen,
            self.complete_screen,
        ):
            self.stack.addWidget(screen)

        self.start_screen.start_clicked.connect(self._on_start_clicked)
        self.checkpoint_screen.continue_clicked.connect(self._on_continue_clicked)
        self.complete_screen.finish_clicked.connect(self._on_finish_clicked)

        self._sentences = load_question_bank()
        estimated_minutes = max(1, round(len(self._sentences) * AVG_SECONDS_PER_TRIAL_ESTIMATE / 60))
        self.start_screen.set_session_info(len(self._sentences), estimated_minutes)

        self.stack.setCurrentWidget(self.start_screen)

    def _on_start_clicked(self) -> None:
        session_id = f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"

        self.worker = DictationSessionWorker(
            sentences=self._sentences,
            tts=self.tts,
            stt=self.stt,
            session_id=session_id,
            user_id=self.user_id,
        )
        self.worker.listening_started.connect(lambda: self.stack.setCurrentWidget(self.listening_screen))
        self.worker.speaking_started.connect(lambda: self.stack.setCurrentWidget(self.speaking_screen))
        self.worker.block_checkpoint.connect(self._on_block_checkpoint)
        self.worker.session_completed.connect(self._on_session_completed)
        self.worker.start()

    def _on_block_checkpoint(self, completed_block: int, total_blocks: int) -> None:
        self.checkpoint_screen.set_progress(completed_block, total_blocks)
        self.stack.setCurrentWidget(self.checkpoint_screen)

    def _on_continue_clicked(self) -> None:
        if self.worker:
            self.worker.continue_after_checkpoint()

    def _on_session_completed(self, trials: list[TrialRecord]) -> None:
        total = len(trials)
        accuracy_percent = (sum(t.sentence_meaning_score for t in trials) / total * 100) if total else 0.0
        self.complete_screen.set_summary(total, total, accuracy_percent)
        self.stack.setCurrentWidget(self.complete_screen)

    def _on_finish_clicked(self) -> None:
        if self.worker:
            self.worker.wait(100)
        self.close()

    def closeEvent(self, event) -> None:
        if self.worker and self.worker.isRunning():
            confirm = QMessageBox.question(
                self,
                "훈련 종료",
                "훈련이 아직 끝나지 않았습니다. 그래도 닫으시겠어요?",
                QMessageBox.Yes | QMessageBox.No,
            )
            if confirm != QMessageBox.Yes:
                event.ignore()
                return
        super().closeEvent(event)
