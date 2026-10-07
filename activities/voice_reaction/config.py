GAP_MS = 500
NORMAL_MS = 800
WINDOW_MS = 1000
MIN_UTT_MS = 1000
BETWEEN_PROBLEMS_S = 5
PROBLEMS_PER_BLOCK = 2
BLOCKS_PER_SESSION = 1
IMPLAUSIBLE_MS = 150
CONFIRM_RAMP_UP_MS = 100
CONFIRM_HOLD_MS = 100
CONFIRM_FADE_MS = 200

MODE = "3p"
VOICE_POOL = ["ko-KR-SunHiNeural", "ko-KR-InJoonNeural", "ko-KR-HyunsuMultilingualNeural"]
SCRIPT_IDS = ["proto_001", "proto_002"]

GUIDE_TEXT = "내 목소리를 맞추면 돼. 목소리가 바뀔 때, 내 목소리로 바뀌면 F, 다른 목소리로 바뀌면 J를 눌러. 바뀌지 않으면 누르지 마."
CUE_TEXT = "이번엔 내 목소리를 맞추면 돼"

SCRIPTS_PATH = "data/voice_scripts.json"
AUDIO_DIR = "data/voice_reaction/audio"
MANIFEST_PATH = "data/voice_reaction/manifest.json"
SESSIONS_DIR = "data/voice_reaction/sessions"
