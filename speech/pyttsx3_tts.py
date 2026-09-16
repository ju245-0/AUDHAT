import pyttsx3

from speech.tts import TextToSpeech


class Pyttsx3TTS(TextToSpeech):
    """Windows SAPI5(pyttsx3) 기반 한국어 TTS. 오프라인으로 동작한다.

    pyttsx3는 같은 엔진 인스턴스로 say()+runAndWait()를 반복 호출하면 두 번째
    호출부터 소리 없이 끝나버리는 잘 알려진 문제가 있다(SAPI5 드라이버 재사용 버그).
    그래서 speak()마다 엔진을 새로 만든다.
    """

    def __init__(self, voice_name_contains: str = "Korean", rate: int = 170):
        self.voice_name_contains = voice_name_contains
        self.rate = rate

    def speak(self, text: str) -> None:
        engine = pyttsx3.init()
        engine.setProperty("rate", self.rate)

        for voice in engine.getProperty("voices"):
            if self.voice_name_contains.lower() in voice.name.lower():
                engine.setProperty("voice", voice.id)
                break

        engine.say(text)
        engine.runAndWait()
        engine.stop()
