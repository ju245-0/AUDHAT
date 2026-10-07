import sys

from PyQt5.QtWidgets import QApplication

from speech.edge_tts_engine import EdgeTTS
from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow


def main():
    app = QApplication(sys.argv)
    window = VoiceReactionWindow(tts=EdgeTTS())
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
