import pytest
import json

from PyQt5.QtWidgets import QApplication

from activities.recall_answer.input_capture import CapturedResponse
from activities.recall_answer.question_bank import load_question_bank
from activities.recall_answer.repository import load_session_trials
from speech.pyttsx3_tts import Pyttsx3TTS
from ui.daily_flow.screen_mood_check import MoodCheckScreen
from ui.recall_answer.recall_answer_window import RecallAnswerWindow
from ui.recall_answer.screens import FinalResultScreen

_APP = QApplication.instance() or QApplication([])


@pytest.fixture(autouse=True)
def _all_five_bank_stories_as_blocks(monkeypatch):
    """이 파일의 시나리오는 문제은행 5개 이야기를 모두 쓴다(프로토타입 config 기본값은 2블록)."""
    monkeypatch.setattr("ui.recall_answer.session_worker.BLOCKS_PER_SESSION", 5)
    monkeypatch.setattr("ui.recall_answer.recall_answer_window.BLOCKS_PER_SESSION", 5)


class UnusedTTS:
    def speak(self, _text):
        raise AssertionError("worker must not speak before the start button")


def _responses():
    responses = []
    for index in range(10):
        raw = f"original response {index}"
        responses.append(
            CapturedResponse(
                response_text_raw=raw,
                t0_ms=1000.0 + index * 10000,
                first_key_ms=1200.0 + index * 10000,
                submit_ms=1800.0 + index * 10000,
                first_key_latency_ms=200.0,
                submit_latency_ms=800.0,
                typing_duration_ms=600.0,
                auto_submitted=False,
            )
        )
    return responses


def test_session_records_are_saved_before_mood_and_results_wait_until_mood(tmp_path):
    mood_dir = tmp_path / "mood"
    session_dir = tmp_path / "sessions"
    window = RecallAnswerWindow(
        user_id="user_01",
        session_id="session_01",
        dayindex=3,
            tts=UnusedTTS(),
        sessions_dir=session_dir,
        mood_data_dir=mood_dir,
        question_bank=load_question_bank(),
    )
    try:
        assert window.audio_sequence.tts is not None
        assert isinstance(window.audio_sequence.tts, UnusedTTS)
        assert window.stack.currentWidget() is window.activity_screen
        assert window.worker.isRunning() is False

        for index, response in enumerate(_responses()):
            window._on_trial_recorded(index, response)
        assert len(load_session_trials("session_01", session_dir)) == 10  # saved per trial, before completion
        assert window.stack.currentWidget() is window.activity_screen
        window._on_session_completed([])

        assert len(window.records) == 10
        assert len(load_session_trials("session_01", session_dir)) == 10
        assert window.records[0].response_text_raw == "original response 0"
        assert window.records[0].dayindex == 3
        assert window.stack.currentWidget() is window.mood_screen
        assert isinstance(window.stack.currentWidget(), MoodCheckScreen)
        assert window.result_screen.result_table.rowCount() == 0
        assert not list(mood_dir.glob("mood_checks_*.json"))

        window._on_mood_submitted("good")

        assert window.stack.currentWidget() is window.result_screen
        assert isinstance(window.stack.currentWidget(), FinalResultScreen)
        assert window.result_screen.result_table.rowCount() == 10
        assert window.result_screen.result_table.columnCount() == 4
        assert [window.result_screen.result_table.horizontalHeaderItem(i).text() for i in range(4)] == [
            "질문", "입력", "정답", "점수"
        ]
        assert window.result_screen.result_table.item(0, 1).text() == "original response 0"
        assert window.result_screen.result_table.item(0, 2).text() == "사과"
        assert window.result_screen.total_label.text().startswith("총점:")
        mood_files = list((mood_dir / "user_01").glob("mood_checks_*.json"))
        assert len(mood_files) == 1
        mood_data = json.loads(mood_files[0].read_text(encoding="utf-8"))
        assert mood_data[0]["mood_rating"] == "good"
        assert mood_data[0]["activity_id"] == "recall_answer"
    finally:
        window.close()


def test_window_defaults_to_existing_offline_pyttsx3_without_speaking(tmp_path):
    window = RecallAnswerWindow(
        user_id="user_01",
        session_id="session_offline",
        dayindex=1,
        sessions_dir=tmp_path / "sessions",
        mood_data_dir=tmp_path / "mood",
        question_bank=load_question_bank(),
    )
    try:
        assert isinstance(window.audio_sequence.tts, Pyttsx3TTS)
        assert window.worker.isRunning() is False
    finally:
        window.close()


def test_block_completion_screen_contains_no_progress_or_score_text():
    screen = RecallAnswerWindow(
        user_id="user_01",
        session_id="session_02",
        dayindex=1,
            tts=UnusedTTS(),
        question_bank=load_question_bank(),
    )
    try:
        screen.activity_screen.show_block_complete()
        labels = screen.activity_screen.block_complete_page.findChildren(__import__("PyQt5.QtWidgets", fromlist=["QLabel"]).QLabel)
        assert labels == []  # 블록 완료는 음성으로만 전달한다
    finally:
        screen.close()


def test_invalid_trial_is_saved_excluded_from_result_and_new_fields_are_filled(tmp_path):
    session_dir = tmp_path / "sessions"
    window = RecallAnswerWindow(
        user_id="user_01", session_id="session_inv", dayindex=1, tts=UnusedTTS(),
        sessions_dir=session_dir, mood_data_dir=tmp_path / "mood", question_bank=load_question_bank(),
    )
    try:
        window._on_trial_invalid(0, "story", "missing audio")
        window._on_trial_invalid(1, "story", "missing audio")
        window._on_trial_recorded(2, _responses()[0])
        window._on_session_completed([])
        window._on_mood_submitted("good")

        invalid, valid = window.records[0], window.records[2]
        assert (invalid.invalid, invalid.status, invalid.score, invalid.story_audio_ok) == (True, "invalid", 0.0, False)
        assert invalid.invalid_reason == "story: missing audio"
        assert valid.invalid is False and valid.scoring_version and valid.config_snapshot_id and valid.wall_clock_iso
        assert window.result_screen.result_table.rowCount() == 1
        assert len(load_session_trials("session_inv", session_dir)) == 3
        assert (session_dir / "session_inv.jsonl").read_text(encoding="utf-8").count(chr(10)) == 3
        assert (session_dir / "session_inv.csv").exists()
    finally:
        window.close()
