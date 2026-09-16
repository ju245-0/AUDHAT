import pyttsx3

from speech.tts import TextToSpeech


class Pyttsx3TTS(TextToSpeech):
    """Windows SAPI5(pyttsx3) 기반 한국어 TTS. 오프라인으로 동작한다."""

    def __init__(self, voice_name_contains: str = "Korean", rate: int = 170):
        self.engine = pyttsx3.init()
        self.engine.setProperty("rate", rate)

        for voice in self.engine.getProperty("voices"):
            if voice_name_contains.lower() in voice.name.lower():
                self.engine.setProperty("voice", voice.id)
                break

    def speak(self, text: str) -> None:
        self.engine.say(text)
        self.engine.runAndWait()
