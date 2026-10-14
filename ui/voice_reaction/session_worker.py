import random
import threading
import time
from pathlib import Path

import edge_tts
import winsound
from playsound3 import playsound
from PyQt5.QtCore import QThread, pyqtSignal

from activities.dictation.pipeline import SIGNAL_BEEP_DURATION_MS, SIGNAL_BEEP_FREQUENCY_HZ
from activities.voice_reaction.attribution import ProblemAttributor
from activities.voice_reaction.audio_player import AudioPlayer
from activities.voice_reaction.config import (
    BETWEEN_PROBLEMS_S,
    BLOCKS_PER_SESSION,
    CONFIRM_FADE_MS,
    CONFIRM_HOLD_MS,
    CONFIRM_RAMP_UP_MS,
    GAP_MS,
    IMPLAUSIBLE_MS,
    MODE,
    NORMAL_MS,
    PROBLEMS_PER_BLOCK,
    SCRIPT_IDS,
    VOICE_POOL,
    WINDOW_MS,
)
from activities.voice_reaction.manifest import load_manifest
from activities.voice_reaction.problem_builder import build_problem
from activities.voice_reaction.repository import save_session
from activities.voice_reaction.schema import ProblemRecord, SessionConfigSnapshot
from activities.voice_reaction.scripts_loader import load_scripts
from ui.dictation_session_worker import BLOCK_ENCOURAGEMENT_TEMPLATES

_REPO_ROOT = Path(__file__).resolve().parents[2]


class VoiceReactionSessionWorker(QThread):
    """받아말하기 DictationSessionWorker와 같은 패턴: TTS/오디오 재생은 블로킹이라
    백그라운드 스레드에서 돌리고, 화면 전환 시점마다 시그널만 emit한다."""

    guide_started = pyqtSignal()
    cue_stage_started = pyqtSignal()
    cue_playback_done = pyqtSignal()
    beep_started = pyqtSignal()
    utterance_started = pyqtSignal(int, int)  # index, duration_ms
    utterance_ended = pyqtSignal()
    problem_ended = pyqtSignal()
    block_praise = pyqtSignal()
    session_completed = pyqtSignal(list)  # list[UtteranceEvent]

    def __init__(self, session_id: str, user_id: str, tts, on_session_completed=None, parent=None,
                 sessions_dir=None, audio_player=None, play_sound=None, beep=None):
        super().__init__(parent)
        self.session_id = session_id
        self.user_id = user_id
        self.tts = tts
        self.on_session_completed = on_session_completed
        self.audio_player = audio_player or AudioPlayer()
        # 통합 계층/테스트가 저장 위치와 재생 장치를 바꿔 끼울 수 있게 하는 선택 인자(기본값은 기존 동작)
        self.sessions_dir = sessions_dir
        self._play_sound = play_sound or playsound
        self._beep = beep or winsound.Beep

        self.manifest = load_manifest()
        self.scripts = load_scripts()

        self._stop_event = threading.Event()
        self._cue_event = threading.Event()
        self._replay_requested = False
        self._pending_presses: list[tuple[str, float, str, bool]] = []
        self.listening = False  # 신호음~마지막 간격까지만 True (cue/안내/칭찬 중 입력은 버림)
        self._start_latencies: list[float] = []

        self._all_presses = []
        self._all_events = []
        self._all_problems = []
        self._raw_problems: list[dict] = []  # 새 채점 체계용 원자료(문제별 발화 onset, 원 키 입력, 기준 음성 다시 듣기)

    # --- 외부(GUI 스레드)에서 호출 ---
    @property
    def stop_requested(self) -> bool:
        return self._stop_event.is_set()

    @property
    def presses(self) -> list:
        return list(self._all_presses)

    @property
    def raw_problems(self) -> list[dict]:
        return list(self._raw_problems)

    @property
    def events(self) -> list:
        return list(self._all_events)

    @property
    def problems(self) -> list:
        return list(self._all_problems)

    @property
    def start_latencies(self) -> list[float]:
        return list(self._start_latencies)

    def stop(self) -> None:
        """통합 모드의 중단 요청. 여러 번 불러도 안전하다. 재생 중인 한 발화/안내가 끝나는 즈음에
        다음 단계로 넘어가지 않고 스레드가 끝나며, 중단된 세션은 저장·완료 알림을 하지 않는다."""
        self._stop_event.set()
        self.listening = False
        self._cue_event.set()

    def continue_from_cue(self, replay: bool) -> None:
        self._replay_requested = replay
        self._cue_event.set()

    def record_key(self, key: str, ts: float, event_type: str = "KeyPress", is_autorepeat: bool = False) -> None:
        if self.listening:
            self._pending_presses.append((key, ts, event_type, is_autorepeat))

    # --- 스레드 본체 ---
    def run(self) -> None:
        total_problems = BLOCKS_PER_SESSION * PROBLEMS_PER_BLOCK
        problems = []
        for i in range(total_problems):
            script_id = SCRIPT_IDS[i % len(SCRIPT_IDS)]
            seed = random.randint(0, 2**31 - 1)
            problems.append(build_problem(script_id, self.scripts[script_id], self.manifest, seed))

        # 재생 직전 디코딩으로 발화 간격이 500ms보다 늘어나지 않도록 미리 전부 디코드해 둔다.
        for problem in problems:
            for u in problem.utterances:
                self.audio_player.preload(str(_REPO_ROOT / u.file))

        if self._stop_event.is_set():
            return
        self.guide_started.emit()
        ref_voice = problems[0].speaker_voice_map[problems[0].reference_speaker]
        guide_entry = self.manifest.voice_line("guide", ref_voice)
        self._play_sound(str(_REPO_ROOT / guide_entry.file))

        index = 0
        for _block in range(BLOCKS_PER_SESSION):
            for _ in range(PROBLEMS_PER_BLOCK):
                if self._stop_event.is_set():
                    return
                self._run_problem(index, problems[index])
                if self._stop_event.is_set():
                    return
                index += 1
            phrase = random.choice(BLOCK_ENCOURAGEMENT_TEMPLATES).format(count=index)
            self.block_praise.emit()
            self.tts.speak(phrase)

        snapshot = SessionConfigSnapshot(
            session_id=self.session_id,
            edge_tts_version=getattr(edge_tts, "__version__", "unknown"),
            voice_pool=VOICE_POOL,
            mode=MODE,
            manifest_hash=self.manifest.hash(),
            config={
                "gap_ms": GAP_MS, "normal_ms": NORMAL_MS, "window_ms": WINDOW_MS,
                "between_problems_s": BETWEEN_PROBLEMS_S, "problems_per_block": PROBLEMS_PER_BLOCK,
                "blocks_per_session": BLOCKS_PER_SESSION, "implausible_ms": IMPLAUSIBLE_MS,
                "confirm_ramp_up_ms": CONFIRM_RAMP_UP_MS, "confirm_hold_ms": CONFIRM_HOLD_MS,
                "confirm_fade_ms": CONFIRM_FADE_MS,
            },
        )
        if self._stop_event.is_set():
            return
        if self.sessions_dir is None:
            save_session(self.session_id, self._all_presses, self._all_events, self._all_problems, snapshot)
        else:
            save_session(self.session_id, self._all_presses, self._all_events, self._all_problems, snapshot,
                         base_dir=str(self.sessions_dir))
        latency_ms = [latency * 1000 for latency in self._start_latencies]
        latency_summary = (
            f"start_latency_ms_mean={sum(latency_ms) / len(latency_ms):.1f} "
            f"start_latency_ms_max={max(latency_ms):.1f}"
            if latency_ms else "start_latency_ms=unavailable"
        )
        print(f"[voice-reaction] session={self.session_id} presses={len(self._all_presses)} {latency_summary}")
        self.session_completed.emit(self._all_events)
        if self.on_session_completed:
            self.on_session_completed(self._all_events)

    def _run_problem(self, index: int, problem) -> None:
        self._pending_presses = []
        self._cue_event.clear()
        self._replay_requested = False

        ref_voice = problem.speaker_voice_map[problem.reference_speaker]
        cue_entry = self.manifest.voice_line("cue", ref_voice)

        self.cue_stage_started.emit()
        self._play_sound(str(_REPO_ROOT / cue_entry.file))
        if self._stop_event.is_set():
            return
        self.cue_playback_done.emit()  # 재생이 끝난 뒤에야 버튼이 보여야 함
        self._cue_event.wait()
        if self._stop_event.is_set():
            return
        if self._replay_requested:
            self._play_sound(str(_REPO_ROOT / cue_entry.file))
            # 재생 후 자동으로 진행(추가 대기 없음)
            if self._stop_event.is_set():
                return

        self._beep(SIGNAL_BEEP_FREQUENCY_HZ, SIGNAL_BEEP_DURATION_MS)
        self.beep_started.emit()
        self.listening = True  # 신호음 직후부터 입력을 받는다(첫 발화 onset 전 입력은 pre_onset)

        onsets_ts: list[float] = []
        for u in problem.utterances:
            def on_onset(onset_ts: float, utterance_index: int = u.index) -> None:
                onsets_ts.append(onset_ts)
                self.utterance_started.emit(utterance_index, u.duration_ms)

            _, start_latency = self.audio_player.play(str(_REPO_ROOT / u.file), on_onset=on_onset)
            self._start_latencies.append(start_latency)
            self.utterance_ended.emit()
            time.sleep(GAP_MS / 1000)
            if self._stop_event.is_set():
                self.listening = False
                return

        self.listening = False
        attributor = ProblemAttributor(self.session_id, index, problem, onsets_ts)
        for key, ts, event_type, is_autorepeat in self._pending_presses:
            attributor.record_press(key, ts, event_type, is_autorepeat)
        events = attributor.finalize()
        self._raw_problems.append({
            "problem_index": index, "script_id": problem.script_id, "reference_speaker": problem.reference_speaker,
            "replays": 1 if self._replay_requested else 0,
            "utterances": [{"index": u.index, "spk": u.script_speaker, "t_ms": onsets_ts[i] * 1000, "duration_ms": u.duration_ms,
                            "voice": u.tts_voice_id} for i, u in enumerate(problem.utterances)],
            "presses": [{"key": key, "t_ms": ts * 1000, "event_type": event_type, "autorepeat": is_autorepeat}
                        for key, ts, event_type, is_autorepeat in self._pending_presses],
        })

        self._all_presses.extend(attributor.presses())
        self._all_events.extend(events)
        self._all_problems.append(
            ProblemRecord(
                session_id=self.session_id, problem_index=index, script_id=problem.script_id, mode=problem.mode,
                speaker_voice_map=problem.speaker_voice_map, reference_speaker=problem.reference_speaker,
                seed=problem.seed, n=problem.n, m=problem.m, quality_flags=problem.quality_flags,
            )
        )

        self.problem_ended.emit()
        self._stop_event.wait(BETWEEN_PROBLEMS_S)  # 정상 진행에서는 sleep과 같고, 중단 요청이면 바로 깨어난다
