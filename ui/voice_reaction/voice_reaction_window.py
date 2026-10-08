import subprocess
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Callable, Optional

from PyQt5.QtCore import QEvent, QThread, Qt, pyqtSignal
from PyQt5.QtWidgets import QApplication, QStackedWidget, QVBoxLayout, QWidget

from activities.voice_reaction.key_mapping import map_key_event
from ui.daily_flow.screen_mood_check import MoodCheckScreen
from ui.design_tokens import app_stylesheet, load_app_font_family
from ui.voice_reaction.entry_screen import EntryScreen
from ui.voice_reaction.finish_screen import FinishScreen
from ui.voice_reaction.problem_screen import ProblemScreen
from ui.voice_reaction.session_worker import VoiceReactionSessionWorker

ACTIVITY_DISPLAY_NAME = "목소리 반응하기"


class VoiceReactionWindow(QWidget):
    """목소리 반응하기 사용자 화면. 받아말하기 DictationUserWindow와 동일한 통합 계약
    (block_count 무시 - 이 활동은 config 고정 구조, on_session_completed 콜백 주입)을 따른다.

    integrated=True(통합 모드): 기분 체크·종료 화면 없이 세션이 끝나면 activity_completed(list)만 내보낸다.
    완료 전에 닫히거나 stop_session()이 불리면 aborted(str)를 한 번 내보낸다. 두 시그널은 GUI 스레드에서 나간다."""

    activity_completed = pyqtSignal(list)
    aborted = pyqtSignal(str)

    def __init__(
        self,
        tts,
        stt=None,
        user_id: str = "local_user",
        session_id: Optional[str] = None,
        block_count: Optional[int] = None,
        on_session_completed: Optional[Callable[[list], None]] = None,
        parent=None,
        integrated: bool = False,
        sessions_dir=None,
        worker_kwargs: Optional[dict] = None,
    ):
        super().__init__(parent)
        self.integrated = integrated
        self.sessions_dir = sessions_dir
        self.worker_kwargs = dict(worker_kwargs or {})
        self._filter_installed = False
        self._session_done = False
        self._aborted_emitted = False
        self.tts = tts
        self.user_id = user_id
        self.session_id_override = session_id
        self.on_session_completed_override = on_session_completed
        self.worker: Optional[VoiceReactionSessionWorker] = None
        self._session_start_requested = False
        self._awaiting_cue_choice = False

        font_family = load_app_font_family()
        self.setStyleSheet(app_stylesheet(font_family))
        self.setWindowTitle(f"AUDHAT - {ACTIVITY_DISPLAY_NAME}")
        self.resize(480, 640)

        layout = QVBoxLayout(self)
        self.stack = QStackedWidget()
        layout.addWidget(self.stack)

        self.entry_screen = EntryScreen()
        self.problem_screen = ProblemScreen()
        self.mood_check_screen = MoodCheckScreen()
        self.finish_screen = FinishScreen()
        for screen in (self.entry_screen, self.problem_screen, self.mood_check_screen, self.finish_screen):
            self.stack.addWidget(screen)
        self.finish_screen.open_viewer_clicked.connect(self._open_viewer)
        self.finish_screen.close_clicked.connect(self.close)
        self.entry_screen.start_clicked.connect(self._on_start_clicked)

        self.problem_screen.listen_again_clicked.connect(lambda: self._on_cue_choice(True))
        self.problem_screen.start_now_clicked.connect(lambda: self._on_cue_choice(False))
        self.mood_check_screen.next_clicked.connect(self._on_mood_submitted)

        self.stack.setCurrentWidget(self.entry_screen)
        QApplication.instance().installEventFilter(self)
        self._filter_installed = True

    def _on_start_clicked(self) -> None:
        if self._session_start_requested:
            return
        self._session_start_requested = True
        self.entry_screen.start_button.setEnabled(False)
        self._start_session()

    def _start_session(self) -> None:
        session_id = self.session_id_override or f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"

        callback = None if self.integrated else self._on_worker_completed
        self.worker = VoiceReactionSessionWorker(
            session_id, self.user_id, self.tts, on_session_completed=callback, sessions_dir=self.sessions_dir,
            **self.worker_kwargs)
        if self.integrated:
            # 워커 스레드에서 emit -> GUI 스레드 슬롯으로 큐잉된다(콜백을 직접 부르면 워커 스레드에서 위젯을 만지게 된다)
            self.worker.session_completed.connect(self._on_integrated_completed)
        self.worker.cue_stage_started.connect(self._on_cue_stage_started)
        self.worker.cue_playback_done.connect(self._on_cue_playback_done)
        self.worker.beep_started.connect(self._on_beep_started)
        self.worker.problem_ended.connect(lambda: self.problem_screen.set_voice_playing(False))
        self.worker.start()

    def _on_cue_stage_started(self) -> None:
        self.stack.setCurrentWidget(self.problem_screen)
        self.problem_screen.set_voice_playing(True)
        self.problem_screen.set_cue_buttons_visible(False)
        self._awaiting_cue_choice = False

    def _on_cue_playback_done(self) -> None:
        self.problem_screen.set_voice_playing(False)
        self.problem_screen.set_cue_buttons_visible(True)
        self._awaiting_cue_choice = True

    def _on_beep_started(self) -> None:
        self.problem_screen.set_cue_buttons_visible(False)
        self.problem_screen.set_voice_playing(True)  # 문제가 끝날 때까지 아이콘 유지(화면 변화 없음)
        self._awaiting_cue_choice = False

    def _on_cue_choice(self, replay: bool) -> None:
        if not self._awaiting_cue_choice:
            return
        self._awaiting_cue_choice = False
        self.problem_screen.set_cue_buttons_visible(False)
        if self.worker:
            self.worker.continue_from_cue(replay)

    def _on_integrated_completed(self, events: list) -> None:
        if self._session_done or self._aborted_emitted:
            return
        self._session_done = True
        self._remove_event_filter()
        self.activity_completed.emit(list(events))

    def _remove_event_filter(self) -> None:
        app = QApplication.instance()
        if app and self._filter_installed:
            app.removeEventFilter(self)
        self._filter_installed = False

    def stop_session(self, wait_ms: int = 3000) -> None:
        """통합 모드의 중단. 앱 전역 키 필터를 제거하고 워커를 멈춘다. 여러 번 불러도 안전하다."""
        self._remove_event_filter()
        worker = self.worker
        if worker is not None:
            worker.stop()
            if worker.isRunning() and QThread.currentThread() is not worker:
                worker.wait(wait_ms)
        if not self._session_done and not self._aborted_emitted:
            self._aborted_emitted = True
            self.aborted.emit("stopped before completion")

    def _on_worker_completed(self, events: list) -> None:
        if self.on_session_completed_override:
            self.on_session_completed_override(events)
            return
        # 단독 실행: 세션 종료 음성 안내 후 기분 체크로 (받아말하기와 동일 패턴)
        self.tts.speak(f"{ACTIVITY_DISPLAY_NAME} 활동을 마쳤습니다. 수고하셨습니다.")
        self.mood_check_screen.set_activity_name(ACTIVITY_DISPLAY_NAME)
        self.stack.setCurrentWidget(self.mood_check_screen)

    def _on_mood_submitted(self, _mood: str) -> None:
        self.stack.setCurrentWidget(self.finish_screen)

    def _open_viewer(self) -> None:
        if self.worker:
            script = Path(__file__).resolve().parents[2] / "reports" / "view_session.py"
            subprocess.Popen([sys.executable, str(script), self.worker.session_id])

    def eventFilter(self, obj, event) -> bool:
        if event.type() != QEvent.KeyPress:
            return super().eventFilter(obj, event)

        press_ts = time.perf_counter()
        # 앱 전역 필터는 같은 키 이벤트가 부모로 전파될 때 수신 위젯마다 호출된다(1회 입력이
        # 위젯 계층 수만큼 중복 기록됨). 윈도우가 수신자일 때 딱 한 번만 처리한다.
        if obj is not self or event.isAutoRepeat():
            return super().eventFilter(obj, event)

        if self._awaiting_cue_choice and event.key() == Qt.Key_Space:
            self._on_cue_choice(True)
            return True

        key = map_key_event(event.key(), event.isAutoRepeat())
        if key and self.worker and self.worker.listening:
            self.worker.record_key(key, press_ts, "KeyPress", False)
            self.problem_screen.confirm_dot.pulse()
        return super().eventFilter(obj, event)

    def closeEvent(self, event) -> None:
        self._remove_event_filter()
        if self.integrated and not self._session_done and not self._aborted_emitted:
            if self.worker is not None:
                self.worker.stop()
            self._aborted_emitted = True
            self.aborted.emit("window closed before completion")
        super().closeEvent(event)
