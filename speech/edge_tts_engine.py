import asyncio
import os
import tempfile

import edge_tts
from playsound3 import playsound

from speech.tts import TextToSpeech

# 한국어 뉴럴 음성. 다른 목소리로 바꾸려면 이 값을 바꾸면 된다
# (예: 남성 목소리는 "ko-KR-InJoonNeural").
DEFAULT_VOICE = "ko-KR-SunHiNeural"


class EdgeTTS(TextToSpeech):
    """Microsoft Edge TTS(클라우드) 기반 한국어 TTS. 인터넷 연결이 필요하다.

    pyttsx3(Windows SAPI, speech/pyttsx3_tts.py)보다 음질이 자연스러워서 기본
    엔진으로 교체했다. 합성은 mp3로 저장한 뒤 playsound3로 재생하며, 재생이
    끝날 때까지 블로킹한다(파이프라인이 "TTS가 끝나야 다음 단계로" 넘어가는
    구조를 그대로 따르기 위함). 오프라인 환경이 필요하면 Pyttsx3TTS로 되돌리면
    되고, 다른 호출부(pipeline.py 등)는 TextToSpeech 인터페이스만 알기 때문에
    수정할 필요가 없다.
    """

    def __init__(self, voice: str = DEFAULT_VOICE, rate: str = "+0%"):
        self.voice = voice
        self.rate = rate

    def speak(self, text: str) -> None:
        audio_path = self._synthesize(text)
        try:
            playsound(audio_path)
        finally:
            os.remove(audio_path)

    def _synthesize(self, text: str) -> str:
        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tmp:
            path = tmp.name
        asyncio.run(self._synthesize_async(text, path))
        return path

    async def _synthesize_async(self, text: str, path: str) -> None:
        communicate = edge_tts.Communicate(text, voice=self.voice, rate=self.rate)
        await communicate.save(path)
