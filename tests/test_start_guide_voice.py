"""활동 안내문(2-2): 화면에 글자로 보이는 문장과 음성으로 읽는 문장이 같고, 음성이 실패해도 활동이 멈추지 않는다."""
import sys
from pathlib import Path

from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from flow_helpers import FakeSpeech, wait_until  # noqa: E402
from flow_host_helpers import FakeRunner, make_host  # noqa: E402

from core.integration.instructions import instruction_for  # noqa: E402
from core.integration.manifests import build_manifest  # noqa: E402

_APP = QApplication.instance() or QApplication([])
ACTIVITIES = ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word")


def test_every_activity_has_an_instruction_text():
    for activity_id in ACTIVITIES:
        assert instruction_for(activity_id).strip(), activity_id


def test_cheonggi_instruction_contains_all_intro_sentences_and_the_practice_notice():
    from activities.cheonggi_baekgi.texts import load_texts

    texts = load_texts()
    text = instruction_for("cheonggi_baekgi")
    for sentence in texts["intro_sentences"] + [texts["practice_notice"]]:
        assert sentence in text


def test_instruction_is_shown_as_text_and_spoken_with_the_system_voice_before_the_activity_starts():
    for activity_id in ACTIVITIES:
        host, runner, speech = make_host(activity_id)
        try:
            host.start_screen.start_button.click()
            assert host.stack.currentWidget() is host.instruction_screen
            assert host.instruction_screen.text_label.text() == instruction_for(activity_id)  # 화면 글자
            assert wait_until(lambda: host.phase == "activity")
            assert speech.system_texts[0] == instruction_for(activity_id)  # 같은 문장을 시스템 음성으로
            assert runner.begin_calls == 1
        finally:
            host.shutdown()


def test_a_failing_voice_does_not_stop_the_activity_from_starting():
    host, runner, speech = make_host("dictation")

    def broken(text, role="system", voice=None):
        raise RuntimeError("tts down")

    speech.speak = broken
    try:
        host.start_screen.start_button.click()
        assert wait_until(lambda: host.phase == "activity") and runner.begin_calls == 1
    finally:
        host.shutdown()


def test_start_screen_is_silent():
    host, runner, speech = make_host("recall_answer")
    try:
        assert speech.spoken == [] and host.phase == "start"  # 시작 화면에서는 음성을 재생하지 않는다
    finally:
        host.shutdown()
