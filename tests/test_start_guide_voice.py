"""활동 시작 안내 지시문: 화면 글자와 같은 내용이 음성으로도 먼저 읽히고, 음성이 실패해도 멈추지 않는다."""
import json
import sys
from pathlib import Path

from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from cheonggi_baekgi_helpers import make_window, pump, start_session  # noqa: E402

from speech.fallback_tts import speak_guide  # noqa: E402

_APP = QApplication.instance() or QApplication([])


def test_cheonggi_intro_is_spoken_in_full_before_practice_and_trials(tmp_path):
    window, ft, pb, tts = make_window(tmp_path)
    try:
        lines = window.texts["intro_sentences"]
        began = []
        window.controller.begin = lambda: began.append(list(tts.spoken))  # 본 시행(연습 포함)이 시작되는 시점의 음성 목록
        start_session(window)
        assert began == [lines + [window.texts["practice_notice"]]]  # 안내 3문장과 연습 안내를 모두 말한 뒤에야 시행이 시작된다
    finally:
        window.close()


def test_cheonggi_continues_with_text_only_when_the_voice_fails(tmp_path):
    window, ft, pb, tts = make_window(tmp_path)

    def broken(text):
        raise RuntimeError("tts down")

    tts.speak = broken
    try:
        start_session(window)
        assert window.stack.currentWidget() is not window.guide_screen  # 안내 글자만으로 시행 단계까지 진행했다
    finally:
        window.close()


def test_dictation_intro_text_is_what_is_spoken_and_a_failing_voice_is_skipped():
    from ui.dictation_session_worker import INTRO_ANNOUNCEMENT_TEXT
    from ui.dictation_screens import StartScreen

    assert StartScreen().instruction_label.text() == INTRO_ANNOUNCEMENT_TEXT

    class Rec:
        spoken = []

        def speak(self, text):
            self.spoken.append(text)

    rec = Rec()
    assert speak_guide(rec, INTRO_ANNOUNCEMENT_TEXT) and rec.spoken == [INTRO_ANNOUNCEMENT_TEXT]

    class Broken:
        def speak(self, text):
            raise RuntimeError("down")

    assert speak_guide(Broken(), "x") is False


def test_recall_intro_notices_are_spoken_in_the_order_shown_on_screen(tmp_path):
    from activities.recall_answer.tts_audio_sequence import RecallTTSAudioSequence
    from ui.recall_answer.screens import RecallAnswerScreen

    spoken = []

    class Rec:
        def speak(self, text):
            spoken.append(text)

    seq = RecallTTSAudioSequence(Rec())
    seq.play_intro()
    seq.play_answer_word_notice()
    seq.play_answer_time_notice()
    seq.play_multi_answer_notice()
    shown = RecallAnswerScreen.__init__.__code__  # noqa: F841 - 화면 쪽 문구는 아래 창으로 확인한다
    from activities.recall_answer.question_bank import load_question_bank
    from ui.recall_answer.recall_answer_window import RecallAnswerWindow

    window = RecallAnswerWindow("u", "S", 1, tts=Rec(), sessions_dir=tmp_path / "s", mood_data_dir=tmp_path / "m",
                                question_bank=load_question_bank())
    try:
        assert window.activity_screen.instruction_label.text().split("\n") == spoken
    finally:
        window.close()


def test_voice_reaction_guide_is_a_prerendered_file_with_the_text_shown_on_screen():
    from activities.voice_reaction import config
    from ui.voice_reaction.entry_screen import EntryScreen

    manifest = json.loads(Path(config.MANIFEST_PATH).read_text(encoding="utf-8"))
    guides = [v for v in manifest["voice_lines"] if v["kind"] == "guide"]
    assert guides and all(Path(v["file"]).is_file() for v in guides)
    assert EntryScreen().instruction_label.text() == config.GUIDE_TEXT
