"""한국어 조사 자동 선택."""

_HANGUL_BASE = 0xAC00
_HANGUL_LAST = 0xD7A3
_JONGSEONG_COUNT = 28


def has_final_consonant(word: str) -> bool | None:
    """마지막 글자가 받침으로 끝나면 True, 받침 없는 한글이면 False, 한글이 아니면 None."""
    for char in reversed(word.strip()):
        code = ord(char)
        if _HANGUL_BASE <= code <= _HANGUL_LAST:
            return (code - _HANGUL_BASE) % _JONGSEONG_COUNT != 0
        if char.isalnum():
            return None  # 영문/숫자로 끝나는 이름은 받침 여부를 알 수 없다
    return None


def eul_reul(word: str) -> str:
    """목적격 조사: 받침이 있으면 '을', 없으면 '를'. 한글이 아니면 '를'(판단 불가 기본값)."""
    return "을" if has_final_consonant(word) else "를"


def with_object_particle(word: str) -> str:
    return f"{word}{eul_reul(word)}"
