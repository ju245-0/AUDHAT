from datetime import datetime
from pathlib import Path

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QStackedWidget, QVBoxLayout, QWidget

from activities.recall_answer.config import (
    BLOCKS_PER_SESSION,
    QUESTIONS_PER_BLOCK,
    SCORING_VERSION,
    SESSIONS_DIR,
    config_snapshot_id,
)
from activities.recall_answer.question_bank import load_question_bank
from activities.recall_answer.repository import save_trial
from activities.recall_answer.schema import Question, QuestionBank, TrialRecord
from activities.recall_answer.scoring import ScoreResult, score_response
from activities.recall_answer.tts_audio_sequence import RecallTTSAudioSequence
from core.daily.daily_repository import DAILY_DATA_DIR, append_mood_check
from core.daily.daily_schema import MoodCheck
from speech.tts import TextToSpeech
from ui.daily_flow.screen_mood_check import MoodCheckScreen
from ui.design_tokens import COLOR_WORDMARK_TEXT, app_stylesheet, load_app_font_family
from ui.recall_answer.screens import FinalResultScreen, RecallAnswerScreen
from ui.recall_answer.session_worker import RecallAnswerSessionWorker

ACTIVITY_ID = "recall_answer"
ACTIVITY_NAME = "기억하고 답변하기"


class RecallAnswerWindow(QWidget):
    activity_completed = pyqtSignal(list)
    aborted = pyqtSignal(str)  # 통합 모드에서만: 완료 전에 창이 닫힘

    def __init__(
        self,
        user_id: str,
        session_id: str,
        dayindex: int,
        tts: TextToSpeech | None = None,
        parent=None,
        *,
        question_bank: QuestionBank | None = None,
        sessions_dir: Path = SESSIONS_DIR,
        mood_data_dir: Path = DAILY_DATA_DIR,
        integrated: bool = False,
    ):
        super().__init__(parent)
        if tts is None:
            from speech.pyttsx3_tts import Pyttsx3TTS

            tts = Pyttsx3TTS()
        self.user_id = user_id
        self.session_id = session_id
        self.dayindex = dayindex
        self.question_bank = question_bank or load_question_bank()
        self.sessions_dir = sessions_dir
        self.mood_data_dir = mood_data_dir
        self._integrated = integrated  # True면 자체 기분 체크·결과 화면을 건너뛴다(통합 흐름이 처리)
        self._completed = False
        self.records: list[TrialRecord] = []
        self.score_results: list[ScoreResult] = []

        self.setStyleSheet(app_stylesheet(load_app_font_family()))
        self.setWindowTitle(f"AUDHAT - {ACTIVITY_NAME}")
        self.resize(480, 640)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 16, 24, 24)
        top_bar = QHBoxLayout()
        wordmark = QLabel("AUDHAT")
        wordmark.setStyleSheet(f"color: {COLOR_WORDMARK_TEXT}; background: transparent; font-size: 11px;")
        top_bar.addWidget(wordmark, alignment=Qt.AlignLeft)
        top_bar.addStretch(1)
        layout.addLayout(top_bar)
        self.stack = QStackedWidget(self)
        layout.addWidget(self.stack, stretch=1)

        self.activity_screen = RecallAnswerScreen()
        self.mood_screen = MoodCheckScreen()
        self.result_screen = FinalResultScreen()
        for screen in (self.activity_screen, self.mood_screen, self.result_screen):
            self.stack.addWidget(screen)
        self.stack.setCurrentWidget(self.activity_screen)

        self.audio_sequence = RecallTTSAudioSequence(tts)
        self.worker = RecallAnswerSessionWorker(self.question_bank, self.audio_sequence, self)
        self.worker.playback_started.connect(self.activity_screen.show_content_playback)
        self.worker.answer_window_started.connect(self.activity_screen.begin_answer_window)
        self.worker.answer_window_closed.connect(self.activity_screen.show_content_playback)
        self.worker.block_completed.connect(self.activity_screen.show_block_complete)
        self.worker.trial_recorded.connect(self._on_trial_recorded)
        self.worker.trial_invalid.connect(self._on_trial_invalid)
        self.worker.session_completed.connect(self._on_session_completed)
        self.worker.failed.connect(self._on_session_failed)
        self.activity_screen.start_clicked.connect(self.worker.start)
        self.activity_screen.response_submitted.connect(self.worker.submit_response)
        self.mood_screen.next_clicked.connect(self._on_mood_submitted)
        self.result_screen.close_clicked.connect(self.close)

    def _on_trial_recorded(self, index: int, response) -> None:
        """Score and persist each trial as soon as it is answered (interruption keeps completed trials)."""
        question = self._ordered_questions()[index]
        story = next(story for story in self.question_bank.stories if story.story_id == question.story_id)
        score = score_response(question, story, response.response_text_raw, auto_submitted=response.auto_submitted)
        record = self._trial_record(index, question, response, score)
        save_trial(record, self.sessions_dir)
        self.records.append(record)
        self.score_results.append(score)

    def _on_trial_invalid(self, index: int, phase: str, message: str) -> None:
        question = self._ordered_questions()[index]
        record = self._invalid_record(index, question, phase, message)
        save_trial(record, self.sessions_dir)
        self.records.append(record)

    def _on_session_completed(self, _responses: list) -> None:
        self._completed = True
        if self._integrated:
            self.activity_completed.emit(self.records)
            return
        self.mood_screen.set_activity_name(ACTIVITY_NAME)
        self.stack.setCurrentWidget(self.mood_screen)

    def closeEvent(self, event) -> None:
        if self._integrated and not self._completed:
            self.aborted.emit("window closed before completion")
        if self.worker.isRunning():
            self.worker.stop()
            self.worker.wait(1000)
        super().closeEvent(event)

    def _on_mood_submitted(self, mood_rating: str) -> None:
        mood = MoodCheck(
            session_id=self.session_id,
            activity_id=ACTIVITY_ID,
            activity_instance_id=self.session_id,
            mood_rating=mood_rating,
            timestamp=datetime.now().isoformat(),
        )
        append_mood_check(mood, self.user_id, self.mood_data_dir)
        rows = []
        questions_by_id = {question.question_id: question for question in self._ordered_questions()}
        for record in self.records:
            if record.invalid:
                continue  # invalid trials are excluded from the result and the total
            question = questions_by_id[record.question_id]
            canonical = ", ".join(unit.canonical for unit in question.units)
            rows.append((question.question_text, record.response_text_raw, canonical, record.score))
        self.result_screen.set_results(rows)
        self.stack.setCurrentWidget(self.result_screen)
        self.activity_completed.emit(self.records)

    def _on_session_failed(self, _message: str) -> None:
        self.activity_screen.show_error()

    def _ordered_questions(self) -> list[Question]:
        questions = []
        for story in self.question_bank.stories[:BLOCKS_PER_SESSION]:
            questions.extend(
                sorted(
                    (question for question in self.question_bank.questions if question.story_id == story.story_id),
                    key=lambda question: question.order_in_block,
                )
            )
        return questions

    def _trial_record(self, index: int, question: Question, response, score: ScoreResult) -> TrialRecord:
        return TrialRecord(
            userid=self.user_id,
            sessionid=self.session_id,
            dayindex=self.dayindex,
            activityid=ACTIVITY_ID,
            blockindex=index // QUESTIONS_PER_BLOCK + 1,
            trialindex=index + 1,
            order_in_block=question.order_in_block,
            story_id=question.story_id,
            question_id=question.question_id,
            question_type=question.question_type,
            answer_category=question.answer_category,
            response_text_raw=score.response_text_raw,
            response_units=score.response_units,
            matched_units=score.matched_units,
            wrong_unit_types=score.wrong_unit_types,
            extra_units=score.extra_units,
            status=score.status,
            error_type=score.error_type,
            score=score.score,
            needs_review=score.needs_review,
            t0_ms=response.t0_ms,
            first_key_ms=response.first_key_ms,
            submit_ms=response.submit_ms,
            first_key_latency_ms=response.first_key_latency_ms,
            submit_latency_ms=response.submit_latency_ms,
            typing_duration_ms=response.typing_duration_ms,
            auto_cut=response.auto_submitted,
            wall_clock_iso=datetime.now().isoformat(),
            scoring_version=SCORING_VERSION,
            config_snapshot_id=config_snapshot_id(),
        )

    def _invalid_record(self, index: int, question: Question, phase: str, message: str) -> TrialRecord:
        return TrialRecord(
            userid=self.user_id,
            sessionid=self.session_id,
            dayindex=self.dayindex,
            activityid=ACTIVITY_ID,
            blockindex=index // QUESTIONS_PER_BLOCK + 1,
            trialindex=index + 1,
            order_in_block=question.order_in_block,
            story_id=question.story_id,
            question_id=question.question_id,
            question_type=question.question_type,
            answer_category=question.answer_category,
            response_text_raw="",
            response_units=[],
            matched_units=[],
            wrong_unit_types=[],
            extra_units=[],
            status="invalid",
            error_type=None,
            score=0.0,
            needs_review=False,
            t0_ms=0.0,
            first_key_ms=None,
            submit_ms=0.0,
            first_key_latency_ms=None,
            submit_latency_ms=0.0,
            typing_duration_ms=None,
            wall_clock_iso=datetime.now().isoformat(),
            story_audio_ok=phase != "story",
            question_audio_ok=phase not in ("story", "question"),
            input_ok=True,
            invalid=True,
            invalid_reason=f"{phase}: {message}",
            scoring_version=SCORING_VERSION,
            config_snapshot_id=config_snapshot_id(),
        )
