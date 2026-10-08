"""ActivityRunner / ReportAdapter 기반 클래스. 활동 어댑터가 상속한다."""
from __future__ import annotations

from typing import Optional

from PyQt5.QtCore import QObject, pyqtSignal
from PyQt5.QtWidgets import QWidget

from core.integration.contracts import (
    ActivityPlan,
    ActivitySessionResult,
    ErrorCategorySpec,
    MetricSpec,
)


class ActivityRunner(QObject):
    """활동 1회 실행의 공통 인터페이스.

    - widget(): DailyFlow의 QStackedWidget에 넣을 위젯
    - start(): 활동 시작(통합 모드)
    - stop(): 어떤 상태에서도, 여러 번 호출해도 안전. 실제 정리는 _do_stop()이 하고 stopped는 정확히 1번 나간다.
    - result_panel(): 결과 공개용 위젯(없으면 None -> 기본 카드)
    시그널: finished(ActivitySessionResult), aborted(str), stopped().
    """

    finished = pyqtSignal(object)
    aborted = pyqtSignal(str)
    stopped = pyqtSignal()

    def __init__(self, plan: ActivityPlan, parent=None):
        super().__init__(parent)
        self.plan = plan
        self._started = False
        self._stopped = False
        self._ended = False  # finished/aborted 중 하나가 이미 나갔는지

    # --- 어댑터가 구현
    def widget(self) -> QWidget:
        raise NotImplementedError

    def _do_start(self) -> None:
        raise NotImplementedError

    def _do_stop(self) -> None:
        """오디오·스레드·타이머·전역 필터 정리. 멱등일 필요는 없다(base가 한 번만 부른다)."""

    def result_panel(self) -> Optional[QWidget]:
        return None

    # --- 공통
    def start(self) -> None:
        if self._started or self._stopped:
            return
        self._started = True
        self._do_start()

    def stop(self) -> None:
        if self._stopped:
            return
        self._stopped = True
        try:
            self._do_stop()
        finally:
            self.stopped.emit()

    def emit_finished(self, result: ActivitySessionResult) -> None:
        if self._ended:
            return
        self._ended = True
        self.finished.emit(result)

    def emit_aborted(self, reason: str) -> None:
        if self._ended:
            return
        self._ended = True
        self.aborted.emit(reason)

    @property
    def is_stopped(self) -> bool:
        return self._stopped


class ReportAdapter:
    """상담가 화면용 활동 어댑터. 선언(지표/오류 범주/열/품질/템플릿/한계 문구)은 공통 코드가 처리하고,
    활동은 코드로 raw_rows, trial_detail_widget, detail_panels 세 가지만 제공한다."""

    metrics: tuple[MetricSpec, ...] = ()
    error_categories: tuple[ErrorCategorySpec, ...] = ()
    trial_columns: tuple[str, ...] = ()
    templates: tuple[str, ...] = ()
    limitation_texts: tuple[str, ...] = ()

    def raw_rows(self, trials: list) -> list[dict]:
        raise NotImplementedError

    def trial_detail_widget(self, trial) -> QWidget:
        raise NotImplementedError

    def detail_panels(self, trials: list, summary: dict) -> list[QWidget]:
        raise NotImplementedError
