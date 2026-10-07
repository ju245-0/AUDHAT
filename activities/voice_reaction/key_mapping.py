from typing import Optional

from PyQt5.QtCore import Qt


def map_key_event(key: int, is_auto_repeat: bool) -> Optional[str]:
    """F/J만 반응하고 그 외(Space 포함)는 무시한다. 키 반복(auto-repeat)도 무시한다."""
    if is_auto_repeat:
        return None
    if key == Qt.Key_F:
        return "F"
    if key == Qt.Key_J:
        return "J"
    return None
