"""청기백기 사용자 창. 컨트롤러(순수 로직)에 화면·재생·입력·저장을 연결하는 접착 코드."""
from __future__ import annotations

import random
import threading
import uuid
from datetime import datetime
from pathlib import Path
from typing import Callable, Optional

from PyQt5.QtCore import QObject, Qt, QTimer, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QStackedWidget, QVBoxLayout, QWidget

from activities.cheonggi_baekgi import config, repository
from activities.cheonggi_baekgi.controller import SessionController
from activities.cheonggi_baekgi.items import assemble_session
from activities.cheonggi_baekgi.manifest import load_manifest, pool_from_manifest
from activities.cheonggi_baekgi.playback import ItemPlayback
from activities.cheonggi_baekgi.texts import load_texts
from core.daily.daily_repository import DAILY_DATA_DIR, append_mood_check
from core.daily.daily_schema import MoodCheck
from ui.cheonggi_baekgi.audio_device import default_output_device
from ui.cheonggi_baekgi.input_capture import keyboard_info, perf_counter_ms
from ui.cheonggi_baekgi.screens import (
    GuideScreen,
    PracticeFeedbackScreen,
    ResultScreen,
    StartScreen,
    TrialScreen,
    WaitingScreen,
)
from ui.daily_flow.screen_mood_check import MoodCheckScreen
from ui.design_tokens import COLOR_WORDMARK_TEXT, app_stylesheet, load_app_font_family
from ui.dictation_screens import BlockCheckpointScreen
from ui.dictation_session_worker import BLOCK_ENCOURAGEMENT_TEMPLATES

ACTIVITY_NAME = "청기백기"


class QtScheduler:
    """컨트롤러용 단발 타이머 스케줄러."""

    def __init__(self, owner: QObject):
        self._owner = owner

    def call_later(self, delay_ms: float, fn: Callable[[], None]):
        timer = QTimer(self._owner)
        timer.setTimerType(Qt.PreciseTimer)
        timer.setSingleShot(True)
        timer.timeout.connect(fn)
        timer.start(max(0, int(round(delay_ms))))
        return timer

    def cancel(self, token) -> None:
        if token is not None:
            token.stop()
            token.deleteLater()


class _Clock:
    @staticmethod
    def now_ms() -> float:
        return perf_counter_ms()


class SpeechRunner(QObject):
    """블로킹 tts.speak를 백그라운드 스레드에서 순서대로 재생하고 끝나면 done(token)을 보낸다."""

    done = pyqtSignal(int)

    def __init__(self, tts, parent=None):
        super().__init__(parent)
        self._tts = tts
        self._token = 0
        self._thread: threading.Thread | None = None

    def speak(self, lines: list[str]) -> int:
        self._token += 1
        token = self._token

        def run() -> None:
            try:
                for line in lines:
                    self._tts.speak(line)
            except Exception:  # noqa: BLE001 - 음성 실패가 활동을 멈추면 안 된다(다음 단계로 계속 진행)
                pass
            self.done.emit(token)

        self._thread = threading.Thread(target=run, daemon=True)
        self._thread.start()
        return token

    def wait(self, timeout: float | None = None) -> None:
        if self._thread is not None:
            self._thread.join(timeout)


class _RepositoryStore:
    def __init__(self, base_dir: Path):
        self._base_dir = base_dir

    def append_trial(self, trial) -> None:
        repository.append_trial(trial, self._base_dir)

    def finalize_session(self, session) -> None:
        repository.finalize_session(session, self._base_dir)


class CheonggiBaekgiWindow(QWidget):
    """DictationUserWindow와 같은 통합 계약: on_session_completed 콜백이 주입되면 기분 묻기를
    이 창에서 호출하지 않고(하루 흐름이 호출), 없을 때만 자체 MoodCheckScreen을 쓴다."""

    activity_completed = pyqtSignal(list)
    session_aborted = pyqtSignal(str)  # 완료 전에 중단됨(통합 흐름용)

    def __init__(
        self,
        tts,
        stt=None,
        user_id: str = "local_user",
        session_id: Optional[str] = None,
        dayindex: int = 1,
        on_session_completed: Optional[Callable[[list], None]] = None,
        parent=None,
        *,
        manifest: dict | None = None,
        audio_dir: Path = config.AUDIO_DIR,
        sessions_dir: Path = config.SESSIONS_DIR,
        mood_data_dir: Path = DAILY_DATA_DIR,
        playback=None,
        scheduler=None,
        clock=None,
        seed: int | None = None,
        output_device_info: dict | None = None,
        blocks: int | None = None,
        items_per_block: int | None = None,
    ):
        super().__init__(parent)
        self.tts = tts
        self.user_id = user_id
        self.dayindex = dayindex
        self.session_id = session_id or f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.on_session_completed_override = on_session_completed
        self.mood_data_dir = mood_data_dir
        self.texts = load_texts()
        self._finalized = False
        self._started = False
        self._pending_speech: dict[int, Callable[[], None]] = {}
        self._block_praise_done = self._block_continue_clicked = False

        self.setStyleSheet(app_stylesheet(load_app_font_family()))
        self.setWindowTitle(f"AUDHAT - {ACTIVITY_NAME}")
        self.resize(480, 640)

        root = QVBoxLayout(self)
        root.setContentsMargins(24, 16, 24, 24)
        top_bar = QHBoxLayout()
        wordmark = QLabel("AUDHAT")
        wordmark.setStyleSheet(f"color: {COLOR_WORDMARK_TEXT}; background: transparent; font-size: 11px;")
        top_bar.addWidget(wordmark, alignment=Qt.AlignLeft)
        top_bar.addStretch(1)
        root.addLayout(top_bar)
        self.stack = QStackedWidget()
        root.addWidget(self.stack, stretch=1)

        self.start_screen = StartScreen(self.texts["start_title"], self.texts["start_button"])
        self.guide_screen = GuideScreen()
        self.trial_screen = TrialScreen()
        self.feedback_screen = PracticeFeedbackScreen(self.texts["practice_input_label"], self.texts["practice_target_label"])
        self.waiting_screen = WaitingScreen(self.texts["waiting_focus"])
        self.checkpoint_screen = BlockCheckpointScreen()
        self.mood_screen = MoodCheckScreen()
        self.result_screen = ResultScreen(self.texts["result_title"])
        for screen in (self.start_screen, self.guide_screen, self.trial_screen, self.feedback_screen,
                       self.waiting_screen, self.checkpoint_screen, self.mood_screen, self.result_screen):
            self.stack.addWidget(screen)
        self.stack.setCurrentWidget(self.start_screen)

        self.manifest = manifest if manifest is not None else load_manifest()
        self.pool = pool_from_manifest(self.manifest)
        self.seed = seed if seed is not None else random.SystemRandom().randrange(2**31)
        self.blocks = config.BLOCKS if blocks is None else blocks  # 통합 흐름에서는 분량 config가 넘긴다
        self.items_per_block = config.TRIALS_PER_BLOCK if items_per_block is None else items_per_block
        self.plan = assemble_session(self.seed, self.pool, self.items_per_block, self.blocks)
        self.playback = playback or ItemPlayback(self.manifest, audio_dir)
        self.speech = SpeechRunner(tts, self)
        self.speech.done.connect(self._on_speech_done)
        device = output_device_info if output_device_info is not None else default_output_device()
        self.controller = SessionController(
            plan=self.plan, manifest=self.manifest, playback=self.playback, view=self,
            store=_RepositoryStore(sessions_dir), scheduler=scheduler or QtScheduler(self), clock=clock or _Clock(),
            userid=user_id, sessionid=self.session_id, dayindex=dayindex, seed=self.seed,
            keyboard_info=keyboard_info(), output_device=device["name"],
            output_bluetooth_guess=device["bluetooth_guess"],
        )
        self._connect()

    def _connect(self) -> None:
        c, t = self.controller, self.trial_screen
        self.playback.started.connect(c.on_playback_started)
        self.playback.finished.connect(c.on_playback_finished)
        self.playback.error.connect(c.on_playback_error)
        t.key_event.connect(c.on_key)
        t.other_key.connect(c.on_other_key)
        t.autorepeat_ignored.connect(c.on_autorepeat_ignored)
        t.focus_lost.connect(c.on_focus_lost)
        t.focus_regained.connect(c.on_focus_regained)
        self.start_screen.start_clicked.connect(self._on_start_clicked)
        self.checkpoint_screen.continue_clicked.connect(self._on_checkpoint_continue)
        self.mood_screen.next_clicked.connect(self._on_mood_submitted)
        self.result_screen.close_clicked.connect(self.close)

    # ------------------------------------------------------------ 시작/안내 (음성 + 화면)
    def _speak_then(self, lines: list[str], then: Callable[[], None]) -> None:
        token = self.speech.speak(lines)
        self._pending_speech[token] = then

    def _on_speech_done(self, token: int) -> None:
        callback = self._pending_speech.pop(token, None)
        if callback:
            callback()

    def _on_start_clicked(self) -> None:
        if self._started:
            return
        self._started = True
        self.start_screen.start_button.setEnabled(False)
        self.playback.preload([p.item.dsl for p in self.plan])
        lines = self.texts["intro_sentences"]
        self.guide_screen.set_text("\n".join(lines))  # 음성 안내 문장을 화면에도 표시
        self.stack.setCurrentWidget(self.guide_screen)
        self._speak_then(lines, self._practice_notice)

    def _practice_notice(self) -> None:
        notice = self.texts["practice_notice"]
        self.guide_screen.set_text(notice)
        self._speak_then([notice], self.controller.begin)

    # ------------------------------------------------------------ ControllerView
    def show_blank(self) -> None:
        self.trial_screen.set_icon_visible(False)
        self.stack.setCurrentWidget(self.trial_screen)
        self.trial_screen.start_monitoring()

    def show_trial(self) -> None:
        self.trial_screen.set_icon_visible(True)
        self.stack.setCurrentWidget(self.trial_screen)

    def focus_input(self) -> None:
        self.trial_screen.start_monitoring()

    def show_practice_feedback(self, response_events: str, target_events: str, ms: float) -> None:
        self.trial_screen.stop_monitoring()
        self.feedback_screen.set_values(response_events, target_events)
        self.stack.setCurrentWidget(self.feedback_screen)

    def show_waiting_focus(self) -> None:
        self.stack.setCurrentWidget(self.waiting_screen)

    def show_block_end(self, block_index: int, trial_count: int) -> None:
        self.trial_screen.stop_monitoring()
        self.checkpoint_screen.set_progress(block_index, self.blocks)
        self.stack.setCurrentWidget(self.checkpoint_screen)
        self._block_praise_done = self._block_continue_clicked = False
        phrase = random.choice(BLOCK_ENCOURAGEMENT_TEMPLATES).format(count=trial_count)
        self._speak_then([phrase], self._on_block_praise_done)

    def _on_block_praise_done(self) -> None:
        self._block_praise_done = True
        self._maybe_finish_block_end()

    def _on_checkpoint_continue(self) -> None:
        self._block_continue_clicked = True
        self._maybe_finish_block_end()

    def _maybe_finish_block_end(self) -> None:
        if self._block_praise_done and self._block_continue_clicked:
            self._block_praise_done = self._block_continue_clicked = False
            self.controller.on_block_end_done()

    def session_complete(self) -> None:
        self.trial_screen.stop_monitoring()
        if self.on_session_completed_override:
            self._finalize(None)
            self.on_session_completed_override(self.controller.records)
            return
        self._speak_then([self.texts["complete_voice"]], self._show_mood)

    def session_ended(self, reason: str) -> None:
        self.trial_screen.stop_monitoring()
        self._finalize(None)
        self.session_aborted.emit(reason)

    def stop_session(self) -> None:
        """프로그램이 부르는 중단. controller.interrupt()를 쓰고 여러 번 불러도 안전하다(모달 없음)."""
        if self._started:
            self.controller.interrupt()
            self._finalize(None)
        self.trial_screen.stop_monitoring()

    # ------------------------------------------------------------ 종료 흐름
    def _show_mood(self) -> None:
        self.mood_screen.set_activity_name(ACTIVITY_NAME)
        self.stack.setCurrentWidget(self.mood_screen)

    def _on_mood_submitted(self, mood_rating: str) -> None:
        mood = MoodCheck(
            session_id=self.session_id, activity_id=config.ACTIVITY_ID, activity_instance_id=self.session_id,
            mood_rating=mood_rating, timestamp=datetime.now().isoformat(),
        )
        append_mood_check(mood, self.user_id, self.mood_data_dir)
        self._finalize(mood_rating)
        self.result_screen.set_records(self.controller.records)  # 결과는 자기평가 뒤에만
        self.stack.setCurrentWidget(self.result_screen)
        self.activity_completed.emit(self.controller.records)

    def _finalize(self, mood_response: str | None) -> None:
        if not self._finalized:
            self._finalized = True
            self.controller.finalize(mood_response)

    def closeEvent(self, event) -> None:
        if self._started:
            self.controller.interrupt()  # 진행 중이면 현재 trial을 invalid로 저장하고 세션 종료
            self._finalize(None)
        super().closeEvent(event)
