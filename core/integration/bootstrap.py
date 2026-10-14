"""앱 시작 시 레지스트리와 서비스를 구성한다. 활동 어댑터는 단계별로 여기에 등록된다."""
from __future__ import annotations

from core.integration.adapters.dictation import register_dictation
from core.integration.adapters.cheonggi_baekgi import register_cheonggi_baekgi
from core.integration.adapters.recall_answer import register_recall_answer
from core.integration.adapters.voice_response import register_voice_response
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.services import ServiceContainer, build_services


def build_registry(volume_table: dict | None = None, *, store=None, dictation: dict | None = None,
                   recall_answer: dict | None = None, cheonggi_baekgi: dict | None = None,
                   voice_response: dict | None = None) -> ActivityRegistry:
    """활동 번호(타이브레이크 순서)는 등록 순서다. dictation, recall_answer, cheonggi_baekgi, voice_response 순이며 song_word는 비활성 자리표시.
    store는 모든 어댑터가 공유하는 IntegrationStore, dictation/recall_answer는 활동별 추가 인자(예: sessions_dir)."""
    registry = ActivityRegistry()
    common = {"store": store} if store is not None else {}
    from ui.counselor.adapters.dictation import DictationReportAdapter
    from ui.counselor.adapters.recall_answer import RecallAnswerReportAdapter
    from ui.counselor.adapters.cheonggi_baekgi import CheonggiBaekgiReportAdapter
    from ui.counselor.adapters.voice_response import VoiceResponseReportAdapter

    register_dictation(registry, volume_table, DictationReportAdapter(), **{**common, **(dictation or {})})
    register_recall_answer(registry, volume_table, RecallAnswerReportAdapter(), **{**common, **(recall_answer or {})})
    register_cheonggi_baekgi(registry, volume_table, CheonggiBaekgiReportAdapter(),
                             **{**common, **(cheonggi_baekgi or {})})
    register_voice_response(registry, volume_table, VoiceResponseReportAdapter(), **{**common, **(voice_response or {})})
    registry.register(build_manifest("song_word"))  # 비활성 자리표시
    return registry


def default_services(tts, stt) -> ServiceContainer:
    return build_services(tts=tts, stt=stt)


def build_report_service(registry=None, store=None, include_test: bool = False):
    """상담가 화면용 서비스(레지스트리 + ReportRepository)."""
    from core.integration.report import ReportService
    from core.integration.storage import IntegrationStore, ReportRepository

    store = store or IntegrationStore()
    return ReportService(registry or build_registry(store=store), ReportRepository(store, include_test=include_test))
