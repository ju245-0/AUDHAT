import uuid
from datetime import datetime
from typing import Callable, Optional

from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QMessageBox, QStackedWidget, QVBoxLayout, QWidget

from activities.dictation.config import BATCH_SIZE
from activities.dictation.question_bank import load_question_bank
from activities.dictation.schema import TrialRecord
from activities.dictation.session_ordering import build_balanced_session_order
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

    def __init__(
        self,
        tts,
        stt,
        user_id: str = "local_user",
        session_id: Optional[str] = None,
        block_count: Optional[int] = None,
        on_session_completed: Optional[Callable[[list[TrialRecord]], None]] = None,
        parent=None,
        batch_size: Optional[int] = None,
    ):
        """block_count/on_session_completed는 DailyFlowController처럼 이 창을 하루 흐름
        안에 통합할 때만 넘긴다 - 기본값(None)이면 기존 단독 실행(python main.py) 동작이
        그대로 유지된다 (문제 은행 전체 사용, 세션 종료 시 자체 COMPLETE 화면 표시)."""
        super().__init__(parent)
        self.tts = tts
        self.stt = stt
        self.user_id = user_id
        self.session_id_override = session_id
        self.block_count = block_count
        self.on_session_completed_override = on_session_completed
        self.worker: DictationSessionWorker | None = None
        self.batch_size = batch_size if batch_size is not None else BATCH_SIZE  # 통합 모드에서 분량 config가 넘긴다
        self._programmatic_stop = False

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
        if self.block_count is not None:
            # 오늘의 활동에서 조절한 블록 수만큼만 수행하도록, 난이도 균형 순서를 미리
            # 뽑아서 앞부분만 자른다 (Worker가 이 목록을 다시 셔플/블록화하지만
            # 풀 자체가 이미 줄어들어 있으므로 총 블록 수는 요청한 값과 일치한다).
            self._sentences = build_balanced_session_order(self._sentences)[: self.block_count * self.batch_size]

        estimated_minutes = max(1, round(len(self._sentences) * AVG_SECONDS_PER_TRIAL_ESTIMATE / 60))
        self.start_screen.set_session_info(len(self._sentences), estimated_minutes)

        self.stack.setCurrentWidget(self.start_screen)

    def _on_start_clicked(self) -> None:
        session_id = self.session_id_override or f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"

        self.worker = DictationSessionWorker(
            sentences=self._sentences,
            tts=self.tts,
            stt=self.stt,
            session_id=session_id,
            user_id=self.user_id,
            batch_size=self.batch_size,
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
        if self.on_session_completed_override:
            # 하루 흐름 통합 모드: (구) COMPLETE 화면을 건너뛰고 DailyFlowController가
            # 다음 동작(음성 안내 -> 기분 체크)을 결정한다.
            self.on_session_completed_override(trials)
            return

        total = len(trials)
        accuracy_percent = (sum(t.sentence_meaning_score for t in trials) / total * 100) if total else 0.0
        self.complete_screen.set_summary(total, total, accuracy_percent)
        self.stack.setCurrentWidget(self.complete_screen)

    def _on_finish_clicked(self) -> None:
        if self.worker:
            self.worker.wait(100)
        self.close()

    def stop_session(self, wait_ms: int = 3000) -> bool:
        """프로그램이 부르는 중단(모달 확인창 없음). 워커가 끝났으면 True."""
        self._programmatic_stop = True
        if self.worker is None:
            return True
        self.worker.stop()
        return self.worker.wait(wait_ms) if self.worker.isRunning() else True

    def closeEvent(self, event) -> None:
        if self.worker and self.worker.isRunning() and not self._programmatic_stop:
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
