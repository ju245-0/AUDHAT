from PyQt5.QtWidgets import QApplication

from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow


def test_session_starts_only_after_start_button_click(monkeypatch):
    app = QApplication.instance() or QApplication([])
    starts = []
    monkeypatch.setattr(VoiceReactionWindow, "_start_session", lambda self: starts.append(self))

    window = VoiceReactionWindow(tts=object())
    try:
        assert starts == []
        assert window.worker is None

        window.entry_screen.start_button.click()
        assert starts == [window]
        assert not window.entry_screen.start_button.isEnabled()

        window.entry_screen.start_button.click()
        assert starts == [window]
    finally:
        window.close()
        app.processEvents()
