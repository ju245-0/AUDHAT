"""노래 속 단어 찾기 사용자 화면.

흐름: 안내 -> 노래 재생 + Space 수집(중간에 정답·피드백 없음) -> 노래가 끝난 뒤 graceMs 동안 마지막 반응을 더 받음
      -> 사후 보고("목표 단어가 몇 번 나왔나요?") -> 마침. 정답 횟수와 반응 결과는 보고 제출 전에 어디에도 나오지 않는다.

시간 기준 t0는 오디오가 실제로 시작된 시각(AudioPlayer의 onset, 재생 호출 시각이 아님)이다. 모든 키 입력은 t0 기준 ms로 저장한다.
Space가 아닌 키는 미배정 입력(UNA)으로 따로 보관하고, 키 반복(keydown repeat)은 무시한다. 장치/중복 입력(INP)은 엔진이 가른다.
"""
from __future__ import annotations

import threading
import time
from typing import Callable, Optional

from PyQt5.QtCore import QEvent, QRegExp, Qt, QThread, pyqtSignal
from PyQt5.QtGui import QRegExpValidator
from PyQt5.QtWidgets import QApplication, QHBoxLayout, QLabel, QLineEdit, QPushButton, QStackedWidget, QVBoxLayout, QWidget

from ui.wrap_label import WrapLabel
from activities.song_word.pack import PLACEHOLDER_NOTICE, SongPack
from activities.song_word.report import ReportInput, parse_report

ACTIVITY_DISPLAY_NAME = "노래 속 단어 찾기"
DEFAULT_GRACE_MS = 1200  # 반응 창 + 늦은 구간 폭(config 값이 있으면 그 합을 쓴다)
GUIDE_TEXT = "노래를 듣다가 목표 단어가 들리면 Space를 눌러요. 끝난 뒤 몇 번 나왔는지 물어볼게요."
REPORT_QUESTION = "목표 단어가 몇 번 나왔나요?"
REPORT_HINT = "0 이상의 숫자를 입력해 주세요."
BLOCK_REWARD_TEXT = "한 블록을 마쳤습니다. 수고하셨어요."  # 블록 이후의 보상은 음성으로만
_MODIFIER_KEYS = {Qt.Key_Shift, Qt.Key_Control, Qt.Key_Alt, Qt.Key_Meta, Qt.Key_AltGr, Qt.Key_CapsLock, Qt.Key_NumLock}


def key_name(key: int, text: str = "") -> str:
    if key == Qt.Key_Space:
        return "SPACE"
    for name in dir(Qt):
        if name.startswith("Key_") and getattr(Qt, name) == key:
            return name[4:].upper()
    return text or str(key)


class SongPlaybackWorker(QThread):
    """음원 재생(블로킹)을 GUI 스레드 밖에서 돌린다. 재생 후 graceMs 더 기다린 뒤 done을 낸다."""

    onset = pyqtSignal(float)  # 오디오 실제 시작 시각(perf_counter 초)
    playback_finished = pyqtSignal()
    done = pyqtSignal()
    failed = pyqtSignal(str)

    def __init__(self, pack: SongPack, grace_ms: float, audio_player=None, parent=None, guide_speak=None, on_play_start=None):
        super().__init__(parent)
        self.pack, self.grace_ms, self.audio_player = pack, grace_ms, audio_player
        self.guide_speak = guide_speak  # 지시문 음성(블로킹, 이 스레드에서 실행)
        self.on_play_start = on_play_start  # 재생을 부르기 직전에 입력 수집을 시작하는 콜백(이 스레드에서 바로 호출)
        self._stop = threading.Event()
        self.t0: Optional[float] = None

    def stop(self) -> None:
        self._stop.set()

    def _on_onset(self, onset_ts: float) -> None:
        self.t0 = onset_ts
        self.onset.emit(onset_ts)

    def run(self) -> None:
        try:
            if self.guide_speak is not None:
                try:
                    self.guide_speak()
                except Exception:  # noqa: BLE001 - 음성 실패가 활동을 멈추면 안 된다
                    pass
                if self._stop.is_set():
                    return
            if self.on_play_start is not None:
                self.on_play_start()
            if self.pack.audio_path is not None:
                player = self.audio_player
                if player is None:
                    from activities.voice_reaction.audio_player import AudioPlayer  # 다른 버튼 활동이 쓰는 오디오 실제 시작 시각 측정 방식

                    player = AudioPlayer()
                player.preload(str(self.pack.audio_path))
                player.play(str(self.pack.audio_path), on_onset=self._on_onset)
            else:  # 음원이 없는 임시 팩: 시간만 흐른다
                self._on_onset(time.perf_counter())
                self._stop.wait(self.pack.duration_ms / 1000)
        except Exception as error:  # noqa: BLE001
            self.failed.emit(f"{type(error).__name__}: {error}")
            return
        if self._stop.is_set():
            return
        self.playback_finished.emit()
        self._stop.wait(self.grace_ms / 1000)
        if not self._stop.is_set():
            self.done.emit()


class _SpeakThread(QThread):
    """TTS 음성(블로킹)을 GUI 스레드 밖에서 재생한다. 끝나면 finished가 나간다."""

    def __init__(self, speak: Callable[[str], None], text: str, parent=None):
        super().__init__(parent)
        self._speak, self._text = speak, text

    def run(self) -> None:
        try:
            self._speak(self._text)
        except Exception:  # noqa: BLE001 - 음성 실패가 활동 흐름을 막으면 안 된다
            pass


class SongWordWindow(QWidget):
    activity_completed = pyqtSignal(dict)  # {"presses": [{t_ms, key}], "report": {...}, "t0": float}
    aborted = pyqtSignal(str)

    def __init__(self, pack: SongPack, grace_ms: Optional[float] = None, audio_player=None, parent=None, show_pack_notice: bool = True,
                 speak: Optional[Callable[[str], None]] = None):
        super().__init__(parent)
        self.pack = pack
        self.grace_ms = DEFAULT_GRACE_MS if grace_ms is None else grace_ms
        self.audio_player = audio_player
        self.worker: Optional[SongPlaybackWorker] = None
        self._presses: list[tuple[str, float]] = []  # (키 이름, perf_counter 시각)
        self._t0: Optional[float] = None
        self._listening = False
        self._started = False
        self._done = False
        self._aborted = False
        self._filter_installed = False
        self.report_text: Optional[str] = None
        self.speak = speak  # TTS(블로킹): 지시문 안내와 블록 보상을 음성으로 들려준다
        self._reward_thread: Optional[_SpeakThread] = None
        self.setWindowTitle(f"AUDHAT - {ACTIVITY_DISPLAY_NAME}")
        self.resize(480, 640)
        layout = QVBoxLayout(self)
        self.stack = QStackedWidget()
        layout.addWidget(self.stack)
        self.intro_screen = self._build_intro(show_pack_notice)
        self.play_screen = self._build_play()
        self.report_screen = self._build_report()
        self.finish_screen = self._build_finish()
        for screen in (self.intro_screen, self.play_screen, self.report_screen, self.finish_screen):
            self.stack.addWidget(screen)
        self.stack.setCurrentWidget(self.intro_screen)
        QApplication.instance().installEventFilter(self)
        self._filter_installed = True

    # ------------------------------------------------------------ 화면
    @staticmethod
    def _label(text: str, size: int = 12, bold: bool = False) -> QLabel:
        label = WrapLabel(text)
        label.setAlignment(Qt.AlignCenter)
        font = label.font()
        font.setPointSize(size)
        font.setBold(bold)
        label.setFont(font)
        return label

    def _build_intro(self, show_pack_notice: bool) -> QWidget:
        page = QWidget()
        box = QVBoxLayout(page)
        box.addStretch(1)
        box.addWidget(self._label(ACTIVITY_DISPLAY_NAME, 18, True))
        box.addWidget(self._label("목표 단어", 11))
        self.target_label = self._label(self.pack.target_word, 28, True)
        box.addWidget(self.target_label)
        box.addWidget(self._label(GUIDE_TEXT, 13))
        self.notice_label = self._label("", 10)
        if show_pack_notice:
            notes = []
            if self.pack.placeholder:
                notes.append(PLACEHOLDER_NOTICE)
            elif not self.pack.verified:
                notes.append("목표 시각은 직접 측정한 값(검증 전)이에요. 이 기록은 테스트 세션으로 저장돼요.")
            if self.pack.errors:
                notes.append("이 음원 팩은 검증에 실패해 점수를 계산하지 않아요: " + "; ".join(self.pack.errors))
            self.notice_label.setText("\n".join(notes))
        box.addWidget(self.notice_label)
        self.start_button = QPushButton("시작하기")
        self.start_button.setFocusPolicy(Qt.NoFocus)
        self.start_button.clicked.connect(self._on_start_clicked)
        row = QHBoxLayout()
        row.addStretch(1)
        row.addWidget(self.start_button)
        row.addStretch(1)
        box.addLayout(row)
        box.addStretch(1)
        return page

    def _build_play(self) -> QWidget:
        page = QWidget()
        box = QVBoxLayout(page)
        box.addStretch(1)
        box.addWidget(self._label("노래를 듣고 있어요", 16, True))
        box.addWidget(self._label(f"목표 단어: {self.pack.target_word}", 20, True))
        box.addWidget(self._label("목표 단어가 들리면 Space를 눌러요.", 12))  # 중간에 정답·피드백은 보여주지 않는다
        box.addStretch(1)
        return page

    def _build_report(self) -> QWidget:
        page = QWidget()
        box = QVBoxLayout(page)
        box.addStretch(1)
        box.addWidget(self._label(REPORT_QUESTION, 18, True))
        self.report_input = QLineEdit()
        self.report_input.setAlignment(Qt.AlignCenter)
        self.report_input.setValidator(QRegExpValidator(QRegExp(r"\d{0,3}")))  # 0 이상의 정수만 입력되게 한다
        self.report_input.setPlaceholderText("숫자")
        box.addWidget(self.report_input)
        box.addWidget(self._label(REPORT_HINT, 10))
        row = QHBoxLayout()
        self.submit_button = QPushButton("제출")
        self.skip_button = QPushButton("모르겠어요 / 건너뛰기")
        self.submit_button.clicked.connect(self._on_submit)
        self.skip_button.clicked.connect(self._on_skip)
        self.report_input.returnPressed.connect(self._on_submit)
        row.addWidget(self.submit_button)
        row.addWidget(self.skip_button)
        box.addLayout(row)
        box.addStretch(1)
        return page

    def _build_finish(self) -> QWidget:
        page = QWidget()
        box = QVBoxLayout(page)
        box.addStretch(1)
        # 글자 없음: 블록 보상은 음성으로만 전한다
        box.addStretch(1)
        return page

    # ------------------------------------------------------------ 진행
    def _on_start_clicked(self) -> None:
        if self._started:
            return
        self._started = True
        self.start_button.setEnabled(False)
        self.start_playback()

    def start_playback(self) -> None:
        self.stack.setCurrentWidget(self.play_screen)
        self.setFocus()
        self._presses.clear()
        # 지시문 음성이 끝나고 재생을 부르는 순간부터 입력을 받는다(첫 소리 전 입력은 t0보다 앞서 UNA가 된다)
        guide = (lambda: self.speak(GUIDE_TEXT)) if self.speak is not None else None
        self.worker = SongPlaybackWorker(self.pack, self.grace_ms, self.audio_player, guide_speak=guide, on_play_start=self._begin_listening)
        self.worker.onset.connect(self._on_onset)
        self.worker.done.connect(self._on_playback_done)
        self.worker.failed.connect(self._on_failed)
        self.worker.start()

    def _begin_listening(self) -> None:
        self._presses.clear()
        self._listening = True

    def _on_onset(self, onset_ts: float) -> None:
        self._t0 = onset_ts

    def _on_playback_done(self) -> None:
        self._listening = False
        if self._aborted:
            return
        self.stack.setCurrentWidget(self.report_screen)  # 사후 보고는 반응 결과·정답 횟수를 보여 주기 전에 묻는다
        self.report_input.setFocus()

    def _on_failed(self, reason: str) -> None:
        self._listening = False
        self._abort(f"playback failed: {reason}")

    def record_key(self, name: str, ts: float) -> None:
        """키 입력 기록(오디오 실제 시작 시각 기준 변환은 마지막에). 테스트와 이벤트 필터가 함께 쓴다."""
        if self._listening:
            self._presses.append((name, ts))

    def eventFilter(self, obj, event) -> bool:  # noqa: N802
        if event.type() != QEvent.KeyPress:
            return super().eventFilter(obj, event)
        press_ts = time.perf_counter()
        # 앱 전역 필터는 같은 키 이벤트가 부모로 전파될 때 수신 위젯마다 호출된다: 창이 수신자일 때 한 번만 처리한다.
        if obj is not self or event.isAutoRepeat() or event.key() in _MODIFIER_KEYS:
            return super().eventFilter(obj, event)
        self.record_key(key_name(event.key(), event.text()), press_ts)
        return super().eventFilter(obj, event)

    def _on_submit(self) -> None:
        text = self.report_input.text()
        if not text.strip():
            return  # 비어 있으면 건너뛰기 버튼을 쓰게 한다
        self._complete(parse_report(text))

    def _on_skip(self) -> None:
        self._complete(parse_report(None, skipped=True))

    def submit_report(self, text: Optional[str], skipped: bool = False) -> None:
        """화면 없이 보고를 제출한다(테스트·자동화용)."""
        self._complete(parse_report(text, skipped=skipped))

    def _complete(self, report: ReportInput) -> None:
        if self._done or self._aborted:
            return
        self._done = True
        t0 = self._t0 if self._t0 is not None else (self.worker.t0 if self.worker else None)
        presses = [] if t0 is None else [{"t_ms": (ts - t0) * 1000.0, "key": name} for name, ts in self._presses]
        self._remove_filter()
        self.stack.setCurrentWidget(self.finish_screen)
        data = {"presses": presses, "report": report.to_dict(), "t0": t0}
        if self.speak is None:
            self.activity_completed.emit(data)
            return
        # 보고를 제출했으면 한 블록이 끝난 것이다: 음성으로 알린 뒤 활동 종료(기분 평가)로 넘어간다
        self._reward_thread = _SpeakThread(self.speak, BLOCK_REWARD_TEXT)
        self._reward_thread.finished.connect(lambda: self.activity_completed.emit(data))
        self._reward_thread.start()

    # ------------------------------------------------------------ 중단 · 정리
    def _remove_filter(self) -> None:
        app = QApplication.instance()
        if app and self._filter_installed:
            app.removeEventFilter(self)
        self._filter_installed = False

    def _abort(self, reason: str) -> None:
        if self._aborted or self._done:
            return
        self._aborted = True
        self._listening = False
        self._remove_filter()
        if self.worker is not None:
            self.worker.stop()
        self.aborted.emit(reason)

    def stop_session(self, wait_ms: int = 3000) -> None:
        """통합 모드의 중단. 앱 전역 키 필터를 제거하고 재생을 멈춘다. 여러 번 불러도 안전하다."""
        self._remove_filter()
        if self._reward_thread is not None and self._reward_thread.isRunning():
            self._reward_thread.wait(wait_ms)
        worker = self.worker
        if worker is not None:
            worker.stop()
            if worker.isRunning() and QThread.currentThread() is not worker:
                worker.wait(wait_ms)
        self._listening = False
        if not self._done:
            self._abort("stopped before completion")

    def closeEvent(self, event) -> None:  # noqa: N802
        self._remove_filter()
        if not self._done and not self._aborted:
            self._abort("window closed before completion")
        super().closeEvent(event)
