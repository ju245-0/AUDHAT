"""결과 게이트: 참여 평가가 저장되기 전에는 결과·점수 화면을 열 수 없다.

하루 세션이 시작되면 begin()으로 "대기 중인 세션"을 파일에 남기고(앱을 껐다 켜도 유지), 참여 평가 저장이 끝난 뒤에만
release()가 이를 지운다. 잠긴 동안 화면 쪽(GatedStack, 각 화면의 refresh/set_*)이 이 상태를 확인해서 점수를 그리지 않는다.
"""
from __future__ import annotations

from core.integration.storage import IntegrationStore

GATE_FILE = "result_gate"


class ResultGate:
    def __init__(self, store: IntegrationStore | None = None):
        self.store = store or IntegrationStore()
        self.user_id: str | None = None

    def bind(self, user_id: str) -> None:
        self.user_id = user_id

    def pending_session(self, user_id: str | None = None) -> str | None:
        user_id = user_id or self.user_id
        if not user_id:
            return None
        data = self.store.load_plan_file(user_id, GATE_FILE)
        return (data or {}).get("pending_session_id")

    def is_locked(self, user_id: str | None = None) -> bool:
        return self.pending_session(user_id) is not None

    def begin(self, user_id: str, daily_session_id: str) -> None:
        """결과를 아직 볼 수 없는 하루 세션이 시작됐다."""
        self.user_id = user_id
        self.store.save_plan_file(user_id, GATE_FILE, {"pending_session_id": daily_session_id})

    def release(self, user_id: str, daily_session_id: str) -> bool:
        """참여 평가 저장이 끝난 세션만 풀 수 있다. 다른 세션 id로는 풀리지 않는다."""
        if self.pending_session(user_id) != daily_session_id:
            return False
        self.store.save_plan_file(user_id, GATE_FILE, {"pending_session_id": None})
        return True
