"""song_word(노래 속 단어 찾기) 어댑터. 목소리 반응하기·청기백기와 같은 방식으로 ActivityRunner에 감싼다.

- 음원 팩(audio_packs/song_word/<pack_id>/)을 읽고 검증한다. 검증에 실패한 팩은 점수를 계산하지 않고 이유를 기록한다.
- 반응 창·늦은 구간 폭·graceMs는 config에서 읽는다(임시값이면 기록과 화면에 "임시값(미확정)"으로 표시).
- verified: false 팩의 기록은 자동으로 테스트 세션(test_mode)으로 저장된다(주간 집계·일반 보고서 제외).
- 실시간 입력 자료와 사후 보고 자료는 분리해 저장한다(scoring.json의 raw.input.presses / raw.report). 정답 횟수는 보고 제출 뒤에야 쓰인다.
- 분류는 엔진이 자동으로 한다. 상담가 정정은 별도 파일(scoring_corrections.json)에 쌓인다.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from pathlib import Path
from typing import Callable

from PyQt5.QtWidgets import QHeaderView, QTableWidget, QTableWidgetItem, QWidget

from activities.song_word.pack import SongPack, default_pack_id, load_pack
from core.integration import config as integration_config
from core.integration.contracts import ActivityPlan, ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore
from core.scoring.engine import config_info, load_config, song_word_params
from core.scoring.hook import save_session_scoring
from core.scoring.raw import song_raw
from core.scoring.session import build_record, evaluate
from ui.song_word.song_word_window import DEFAULT_GRACE_MS, SongWordWindow

ACTIVITY_ID = "song_word"
CLOCK_SOURCE = "perf_counter"
SCORING_VERSION = "sw-0.1"
TEMPORARY_NOTICE = "반응 창 길이와 늦은 구간 폭이 임시값(미확정)입니다"
OUTCOME_SCORE = {"HIT": 100.0, "LAT": 50.0, "OMI": 0.0, "COM": 0.0, "정상 거부": 100.0}  # LAT = 1 - 오류 크기(0.5)
OUTCOME_LABEL = {"HIT": "hit", "LAT": "lat", "OMI": "omi", "COM": "com", "정상 거부": "correct_rejection"}


class SongWordRunner(ActivityRunner):
    def __init__(self, plan: ActivityPlan, services, *, store: IntegrationStore | None = None, now: Callable[[], datetime] = datetime.now,
                 pack_id: str | None = None, pack_root: Path | None = None, window_kwargs: dict | None = None, cfg: dict | None = None,
                 volume_table: dict | None = None):
        super().__init__(plan)
        self.services = services
        self.store = store or IntegrationStore()
        self._now = now
        self.cfg = cfg or load_config()
        self.params = song_word_params(self.cfg)
        self.pack: SongPack = load_pack(pack_id or default_pack_id(pack_root), self.cfg, pack_root)
        self.session_id = f"SESSION_{now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.result: ActivitySessionResult | None = None
        self.evaluation: dict | None = None
        self._started_wall = now()
        self._result_panel: QWidget | None = None
        if not self.pack.verified:  # 사람이 확인하지 않은 팩의 기록은 자동으로 테스트 세션
            plan.settings_snapshot["test_mode"] = True
        kwargs = dict(window_kwargs or {})
        grace = kwargs.pop("grace_ms", self.params["graceMs"] if self.params["graceMs"] is not None else DEFAULT_GRACE_MS)
        self._window = SongWordWindow(self.pack, grace_ms=grace, audio_player=kwargs.pop("audio_player", None),
                                      speak=kwargs.pop("speak", getattr(services.tts, "speak", None) if getattr(services, "tts", None) else None), **kwargs)
        self._window.activity_completed.connect(self._on_completed)
        self._window.aborted.connect(self._on_window_aborted)

    def widget(self) -> QWidget:
        return self._window

    def _do_start(self) -> None:
        self._started_wall = self._now()  # started_at = start() 호출 시각

    # ------------------------------------------------------------ 결과 만들기
    def _settings_snapshot(self) -> dict:
        snapshot = dict(self.plan.settings_snapshot)
        snapshot.update({
            "pack": {**self.pack.identity(), "nontarget": self.pack.nontarget_info()}, "target_word": self.pack.target_word,
            "config": config_info(self.cfg),
            "window_ms": self.params["windowMs"], "late_tol_ms": self.params["lateTolMs"], "grace_ms": self.params["graceMs"],
            "response_window_temporary": self.params["response_window_temporary"], "late_tolerance_temporary": self.params["late_tolerance_temporary"],
            "temporary": bool(self.params["response_window_temporary"] or self.params["late_tolerance_temporary"]),
            "clock_source": CLOCK_SOURCE, "pack_errors": list(self.pack.errors), "pack_warnings": list(self.pack.warnings),
        })
        return snapshot

    def _on_completed(self, data: dict) -> None:
        if self._ended or self.is_stopped:
            return
        self._finish("completed", data)

    def _on_window_aborted(self, reason: str) -> None:
        if self._ended:
            return
        self._finish("aborted", None, reason)

    def _warnings(self, ev: dict | None, snapshot: dict) -> list[str]:
        warnings = []
        if snapshot["temporary"]:
            warnings.append(TEMPORARY_NOTICE)
        if not self.pack.verified:
            warnings.append("사람이 확인하지 않은 음원 팩(verified: false)이라 테스트 세션으로 저장됨")
        if self.pack.placeholder:
            warnings.append("임시 값, 점수 의미 없음")
        warnings += [f"음원 팩 검증 실패: {e}" for e in self.pack.errors]
        if ev:
            warnings += ev["quality"]["notes"]
            if ev["insufficient"] and not self.pack.errors:
                warnings.append(ev["insufficient"])
            flags = ev["quality"]["flags"]
            if flags.get("INP"):
                warnings.append(f"입력·장치 오류(INP) {flags['INP']}건은 점수에서 제외")
            if flags.get("UNA"):
                warnings.append(f"미배정 입력(UNA) {flags['UNA']}건은 점수에서 제외")
        return warnings

    def _finish(self, status: str, data: dict | None, reason: str | None = None) -> None:
        ended = self._now()
        snapshot = self._settings_snapshot()
        raw = song_raw(self.pack, self.params, data["presses"], data["report"]) if data else None
        ev = None
        if raw is not None:
            record = {"config_activity": "song_word", "activity_id": ACTIVITY_ID, "raw": raw}
            ev = self.evaluation = evaluate(self.cfg, record)
        trials = self._common_trials(ev)
        quality = QualitySummary(total_trials=len(trials), invalid_trials=0, low_confidence_trials=None, analysis_failures=0,
                                 warnings=self._warnings(ev, snapshot))
        score = ev["score"]["S"] if ev and ev["score"] else None
        result = ActivitySessionResult(
            activity_id=ACTIVITY_ID, session_id=self.session_id, day_session_id=self.plan.day_session_id, user_id=self.plan.user_id,
            status=status, planned_blocks=self.plan.block_count, completed_blocks=1 if status == "completed" else 0,
            started_at=self._started_wall.isoformat(), ended_at=ended.isoformat(),
            duration_sec=max(0.0, (ended - self._started_wall).total_seconds()), allocation_score=score,
            allocation_score_basis="activity_summary_score", quality=quality, trials_path=None, summary_path=None,
            settings_snapshot=snapshot, scoring_version=SCORING_VERSION)
        session_date = ended.date().isoformat()
        folder = self.store.session_dir(self.plan.user_id, session_date, ACTIVITY_ID, self.session_id)
        result.trials_path, result.summary_path = str(folder / "trials.json"), str(folder / "summary.json")
        summary = self._summary(ev, quality, snapshot, score) if ev else None
        self.store.save_activity_result(session_date, result, trials, summary)
        if raw is not None:
            save_session_scoring(self, ACTIVITY_ID, session_date, raw, audio_pack=self.pack.identity())
        self.result = result
        if status == "completed":
            self._result_panel = self._build_result_panel(ev)
            self.emit_finished(result)
        else:
            self.emit_aborted(reason or "stopped before completion")

    def _common_trials(self, ev: dict | None) -> list[CommonTrial]:
        if not ev:
            return []
        out = []
        for row in ev["rows"]:
            if row.get("excluded"):
                continue
            kind = "target" if row["item"].startswith("T") else "nontarget"
            out.append(CommonTrial(
                user_id=self.plan.user_id, session_id=self.session_id, day_session_id=self.plan.day_session_id, activity_id=ACTIVITY_ID,
                trial_index=len(out) + 1, block_index=1, item_index=None, stimulus_id=row["item"], difficulty_level=None,
                condition={"opportunity": kind, "onset_ms": float(row["item"][1:]), "target_word": self.pack.target_word},
                stimulus_start_ms=float(row["item"][1:]), response_start_ms=None, score=OUTCOME_SCORE.get(row["auto"]),
                outcome_label=OUTCOME_LABEL.get(row["auto"], row["auto"]),
                response_delay_sec=None if row["rt"] is None else row["rt"] / 1000, scoring_version=SCORING_VERSION,
                low_confidence=None if self.pack.verified else True,
                detail={"auto": row["auto"], "input": row["input"], "note": row["note"], "pack": self.pack.identity()}))
        return out

    def _summary(self, ev: dict, quality: QualitySummary, snapshot: dict, score) -> CommonSessionSummary:
        counts = ev["counts"]
        targets = counts["HIT"] + counts["LAT"] + counts["OMI"]
        blocks = [CommonBlockSummary(1, score, len(self._common_trials(ev)), {"counts": counts})]
        metrics = {"counts": counts, "targets": targets, "nontargets": ev["d"].get("n_nt"),
                   "hit_rate": counts["HIT"] / targets if targets else None, "late_rate": counts["LAT"] / targets if targets else None,
                   "omission_rate": counts["OMI"] / targets if targets else None,
                   "false_alarm_rate": counts["COM"] / ev["d"]["n_nt"] if ev["d"].get("n_nt") else None,
                   "report": ev["report_extra"], "rt": ev["rt"], "insufficient": ev["insufficient"]}
        return CommonSessionSummary(ACTIVITY_ID, self.session_id, self.plan.user_id, blocks, metrics, quality, snapshot)

    def _build_result_panel(self, ev: dict | None) -> QWidget:
        """결과 표: 기회마다 결과(보고 제출 뒤에만 DailyFlow가 보여 준다)."""
        rows = [r for r in (ev["rows"] if ev else []) if not r.get("excluded")]
        table = QTableWidget(len(rows), 3)
        table.setHorizontalHeaderLabels(["기회", "시각", "결과"])
        names = {"HIT": "제때 눌렀어요", "LAT": "조금 늦게 눌렀어요", "OMI": "누르지 않았어요", "COM": "목표가 아닌 곳에서 눌렀어요", "정상 거부": "누르지 않아도 되는 곳"}
        for r, row in enumerate(rows):
            kind = "목표 단어" if row["item"].startswith("T") else "다른 단어"
            for c, text in enumerate((kind, f"{float(row['item'][1:]) / 1000:.1f}초", names.get(row["auto"], row["auto"]))):
                table.setItem(r, c, QTableWidgetItem(text))
        table.horizontalHeader().setSectionResizeMode(QHeaderView.Stretch)
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        return table

    def result_panel(self) -> QWidget | None:
        return self._result_panel

    def _do_stop(self) -> None:
        self._window.stop_session(int(integration_config.STOP_WAIT_SECONDS * 1000))
        if not self._ended and self._started:
            self._finish("aborted", None, "stopped before completion")


def register_song_word(registry: ActivityRegistry, volume_table: dict | None = None, report_adapter=None, *, daily_plan: bool = False,
                       **runner_kwargs) -> None:
    """daily_plan=False(기본): 매니페스트는 비활성 그대로라 오늘의 활동 선정에 들어가지 않지만 러너·상담가 어댑터는 쓸 수 있다."""
    registry.register(
        build_manifest(ACTIVITY_ID, volume_table, enabled=daily_plan),
        lambda plan, services: SongWordRunner(plan, services, volume_table=volume_table, **runner_kwargs),
        report_adapter,
    )
