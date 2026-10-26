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

from activities.song_word.pack import SongPack, load_playlist
from core.integration import config as integration_config
from core.integration.contracts import ActivityPlan, ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore
from core.integration.volume import volume_for
from core.scoring.engine import config_info, load_config, song_word_params
from core.scoring.hook import save_session_scoring
from core.scoring.raw import song_raw
from core.scoring.session import evaluate
from ui.song_word.song_word_window import DEFAULT_GRACE_MS, SongWordWindow

ACTIVITY_ID = "song_word"
CLOCK_SOURCE = "perf_counter"
SCORING_VERSION = "sw-0.1"
TEMPORARY_NOTICE = "반응 창 길이와 늦은 구간 폭이 임시값(미확정)입니다"
OUTCOME_SCORE = {"HIT": 100.0, "LAT": 50.0, "OMI": 0.0, "COM": 0.0, "정상 거부": 100.0}  # LAT = 1 - 오류 크기(0.5)
OUTCOME_LABEL = {"HIT": "hit", "LAT": "lat", "OMI": "omi", "COM": "com", "정상 거부": "correct_rejection"}


class SongWordRunner(ActivityRunner):
    """문제 1개 = 노래 1곡(반응 + 사후 보고). 블록 수와 블록당 문제 수는 ACTIVITY_VOLUME에서 온다(plan.block_count / trials_per_block).
    곡은 audio_packs/song_word/ 의 팩에서 순서대로 가져오고, 팩이 모자라면 되풀이한다(경고를 남긴다)."""

    shows_input_dot = True  # Space 반응을 입력하는 활동

    def __init__(self, plan: ActivityPlan, services, *, store: IntegrationStore | None = None, now: Callable[[], datetime] = datetime.now,
                 pack_id: str | None = None, pack_root: Path | None = None, window_kwargs: dict | None = None, cfg: dict | None = None,
                 volume_table: dict | None = None):
        super().__init__(plan)
        self.services = services
        self.store = store or IntegrationStore()
        self._now = now
        self.cfg = cfg or load_config()
        self.params = song_word_params(self.cfg)
        self.packs: list[SongPack] = load_playlist(self.cfg, pack_root, pack_id)
        self.pack: SongPack = self.packs[0]
        self.volume = volume_for(ACTIVITY_ID, volume_table)
        self.problems_per_block = plan.trials_per_block or self.volume.items_per_block
        self.session_id = f"SESSION_{now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.result: ActivitySessionResult | None = None
        self.evaluation: dict | None = None
        self.evaluations: list[dict | None] = []
        self._started_wall = now()
        self._result_panel: QWidget | None = None
        total = plan.block_count * self.problems_per_block
        self.warnings: list[str] = []
        if len(self.packs) < total:
            self.warnings.append(f"음원 팩이 {len(self.packs)}개라 {total}개 문제 중 일부 곡을 되풀이합니다.")
        if any(not p.verified for p in self.packs[:total]):  # 사람이 확인하지 않은 팩의 기록은 자동으로 테스트 세션
            plan.settings_snapshot["test_mode"] = True
        kwargs = dict(window_kwargs or {})
        grace = kwargs.pop("grace_ms", self.params["graceMs"] if self.params["graceMs"] is not None else DEFAULT_GRACE_MS)
        kwargs.pop("speak", None)
        self._window = SongWordWindow(self.packs, grace_ms=grace, audio_player=kwargs.pop("audio_player", None),
                                      blocks=plan.block_count, problems_per_block=self.problems_per_block, **kwargs)
        self.planned_items = total
        self._window.activity_completed.connect(self._on_completed)
        self._window.aborted.connect(self._on_window_aborted)
        self.connect_flow(self._window)

    def widget(self) -> QWidget:
        return self._window

    def _do_start(self) -> None:
        self._started_wall = self._now()  # started_at = start() 호출 시각

    # ------------------------------------------------------------ 결과 만들기
    def _used_packs(self) -> list[SongPack]:
        return [self._window.pack_for(i) for i in range(self._window.planned_problems)]

    def _settings_snapshot(self) -> dict:
        used = self._used_packs()
        snapshot = dict(self.plan.settings_snapshot)
        snapshot.update({
            "pack": {**self.pack.identity(), "nontarget": self.pack.nontarget_info()}, "target_word": self.pack.target_word,
            "packs": [p.identity() for p in used], "problems_per_block": self.problems_per_block,
            "config": config_info(self.cfg),
            "window_ms": self.params["windowMs"], "late_tol_ms": self.params["lateTolMs"], "grace_ms": self.params["graceMs"],
            "response_window_temporary": self.params["response_window_temporary"], "late_tolerance_temporary": self.params["late_tolerance_temporary"],
            "temporary": bool(self.params["response_window_temporary"] or self.params["late_tolerance_temporary"]),
            "clock_source": CLOCK_SOURCE, "pack_errors": [e for p in used for e in p.errors],
            "pack_warnings": [w for p in used for w in p.warnings] + list(self.warnings),
        })
        return snapshot

    def _on_completed(self, results: list) -> None:
        if self._ended or self.is_stopped:
            return
        self._finish("completed", results)

    def _on_window_aborted(self, reason: str) -> None:
        if self._ended:
            return
        partial = self._window.partial_results()
        self._finish("partial" if any(not r["skipped"] for r in partial) else "aborted", partial, reason)

    def _warnings(self, evs: list, snapshot: dict) -> list[str]:
        warnings = list(self.warnings)
        if snapshot["temporary"]:
            warnings.append(TEMPORARY_NOTICE)
        for pack in self._used_packs():
            if not pack.verified:
                warnings.append("사람이 확인하지 않은 음원 팩(verified: false)이라 테스트 세션으로 저장됨")
            if pack.placeholder:
                warnings.append("임시 값, 점수 의미 없음")
            warnings += [f"음원 팩 검증 실패: {e}" for e in pack.errors]
        for ev in evs:
            if not ev:
                continue
            warnings += ev["quality"]["notes"]
            if ev["insufficient"]:
                warnings.append(ev["insufficient"])
            flags = ev["quality"]["flags"]
            if flags.get("INP"):
                warnings.append(f"입력·장치 오류(INP) {flags['INP']}건은 점수에서 제외")
            if flags.get("UNA"):
                warnings.append(f"미배정 입력(UNA) {flags['UNA']}건은 점수에서 제외")
        return list(dict.fromkeys(warnings))

    def _evaluate(self, results: list) -> tuple[list, list]:
        """곡마다 따로 채점한다. (원자료 목록, 채점 결과 목록) - 건너뛴 곡은 None."""
        raws, evs = [], []
        for entry in results:
            if entry["skipped"] or entry["report"] is None:
                raws.append(None)
                evs.append(None)
                continue
            raw = song_raw(entry["pack"], self.params, entry["presses"], entry["report"])
            raws.append(raw)
            evs.append(evaluate(self.cfg, {"config_activity": "song_word", "activity_id": ACTIVITY_ID, "raw": raw}))
        return raws, evs

    def _finish(self, status: str, results: list | None, reason: str | None = None) -> None:
        ended = self._now()
        results = list(results or [])
        snapshot = self._settings_snapshot()
        raws, evs = self._evaluate(results)
        self.evaluations = evs
        self.evaluation = next((ev for ev in evs if ev), None)
        trials = self._common_trials(results, evs)
        quality = QualitySummary(total_trials=len(trials), invalid_trials=0, low_confidence_trials=None, analysis_failures=0,
                                 warnings=self._warnings(evs, snapshot))
        scores = [ev["score"]["S"] for ev in evs if ev and ev["score"]]
        score = sum(scores) / len(scores) if scores else None
        done_problems = sum(1 for r in results)
        completed_blocks = done_problems // self.problems_per_block if status != "completed" else self.plan.block_count
        result = ActivitySessionResult(
            activity_id=ACTIVITY_ID, session_id=self.session_id, day_session_id=self.plan.day_session_id, user_id=self.plan.user_id,
            status=status, planned_blocks=self.plan.block_count, completed_blocks=completed_blocks,
            started_at=self._started_wall.isoformat(), ended_at=ended.isoformat(),
            duration_sec=max(0.0, (ended - self._started_wall).total_seconds()), allocation_score=score,
            allocation_score_basis="activity_summary_score", quality=quality, trials_path=None, summary_path=None,
            settings_snapshot=snapshot, scoring_version=SCORING_VERSION)
        session_date = ended.date().isoformat()
        folder = self.store.session_dir(self.plan.user_id, session_date, ACTIVITY_ID, self.session_id)
        result.trials_path, result.summary_path = str(folder / "trials.json"), str(folder / "summary.json")
        summary = self._summary(results, evs, quality, snapshot, score) if any(evs) else None
        self.store.save_activity_result(session_date, result, trials, summary)
        self._save_scoring(session_date, results, raws)
        self.result = result
        if status == "completed":
            self._result_panel = self._build_result_panel(results, evs)
            self.emit_finished(result)
        else:
            self.emit_aborted(reason or "stopped before completion")

    def _save_scoring(self, session_date: str, results: list, raws: list) -> None:
        """첫 곡은 평소 위치(scoring.json)에, 나머지 곡은 {session_id}-s{n} 이름으로 같은 날짜 폴더에 따로 남긴다(상담가 목록에는 안 나온다)."""
        original = self.session_id
        try:
            for number, (entry, raw) in enumerate(zip(results, raws), start=1):
                if raw is None:
                    continue
                self.session_id = original if number == 1 else f"{original}-s{number}"
                save_session_scoring(self, ACTIVITY_ID, session_date, raw, audio_pack=entry["pack"].identity())
        finally:
            self.session_id = original

    def _common_trials(self, results: list, evs: list) -> list[CommonTrial]:
        out = []
        for problem_index, (entry, ev) in enumerate(zip(results, evs)):
            if not ev:
                continue
            pack = entry["pack"]
            block = problem_index // self.problems_per_block + 1
            for row in ev["rows"]:
                if row.get("excluded"):
                    continue
                kind = "target" if row["item"].startswith("T") else "nontarget"
                out.append(CommonTrial(
                    user_id=self.plan.user_id, session_id=self.session_id, day_session_id=self.plan.day_session_id, activity_id=ACTIVITY_ID,
                    trial_index=len(out) + 1, block_index=block, item_index=problem_index + 1, stimulus_id=f"{pack.pack_id}:{row['item']}",
                    difficulty_level=None,
                    condition={"opportunity": kind, "onset_ms": float(row["item"][1:]), "target_word": pack.target_word,
                               "pack_id": pack.pack_id},
                    stimulus_start_ms=float(row["item"][1:]), response_start_ms=None, score=OUTCOME_SCORE.get(row["auto"]),
                    outcome_label=OUTCOME_LABEL.get(row["auto"], row["auto"]),
                    response_delay_sec=None if row["rt"] is None else row["rt"] / 1000, scoring_version=SCORING_VERSION,
                    low_confidence=None if pack.verified else True,
                    detail={"auto": row["auto"], "input": row["input"], "note": row["note"], "pack": pack.identity(),
                            "tags": list(entry.get("tags", []))}))
        return out

    def _summary(self, results: list, evs: list, quality: QualitySummary, snapshot: dict, score) -> CommonSessionSummary:
        total = {"HIT": 0, "LAT": 0, "OMI": 0, "COM": 0}
        blocks = []
        for block in range(1, self.plan.block_count + 1):
            counts = {key: 0 for key in total}
            block_scores, n_trials = [], 0
            for i, ev in enumerate(evs):
                if ev is None or i // self.problems_per_block + 1 != block:
                    continue
                for key in counts:
                    counts[key] += ev["counts"].get(key, 0)
                n_trials += len([r for r in ev["rows"] if not r.get("excluded")])
                if ev["score"]:
                    block_scores.append(ev["score"]["S"])
            if n_trials:
                blocks.append(CommonBlockSummary(block, sum(block_scores) / len(block_scores) if block_scores else None, n_trials,
                                                 {"counts": counts}))
            for key in total:
                total[key] += counts[key]
        targets = total["HIT"] + total["LAT"] + total["OMI"]
        first = next(ev for ev in evs if ev)
        n_nt = sum((ev["d"].get("n_nt") or 0) for ev in evs if ev)
        metrics = {"counts": total, "targets": targets, "nontargets": n_nt or None,
                   "hit_rate": total["HIT"] / targets if targets else None, "late_rate": total["LAT"] / targets if targets else None,
                   "omission_rate": total["OMI"] / targets if targets else None,
                   "false_alarm_rate": total["COM"] / n_nt if n_nt else None,
                   "report": first["report_extra"], "reports": [ev["report_extra"] for ev in evs if ev], "rt": first["rt"],
                   "insufficient": first["insufficient"], "songs": len(results)}
        return CommonSessionSummary(ACTIVITY_ID, self.session_id, self.plan.user_id, blocks, metrics, quality, snapshot)

    def _build_result_panel(self, results: list, evs: list) -> QWidget:
        """결과 표: 곡마다 기회마다 결과(결과 확인하기를 누른 뒤에만 보인다)."""
        rows = []
        for entry, ev in zip(results, evs):
            for r in (ev["rows"] if ev else []):
                if not r.get("excluded"):
                    rows.append((entry["pack"].title or entry["pack"].pack_id, r))
        table = QTableWidget(len(rows), 4)
        table.setHorizontalHeaderLabels(["곡", "기회", "시각", "결과"])
        names = {"HIT": "제때 눌렀어요", "LAT": "조금 늦게 눌렀어요", "OMI": "누르지 않았어요", "COM": "목표가 아닌 곳에서 눌렀어요", "정상 거부": "누르지 않아도 되는 곳"}
        for r, (title, row) in enumerate(rows):
            kind = "목표 단어" if row["item"].startswith("T") else "다른 단어"
            for c, text in enumerate((title, kind, f"{float(row['item'][1:]) / 1000:.1f}초", names.get(row["auto"], row["auto"]))):
                table.setItem(r, c, QTableWidgetItem(text))
        table.horizontalHeader().setSectionResizeMode(QHeaderView.Stretch)
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        return table

    def result_panel(self) -> QWidget | None:
        return self._result_panel

    def _do_stop(self) -> None:
        self._window.stop_session(int(integration_config.STOP_WAIT_SECONDS * 1000))
        if not self._ended and self._started:
            partial = self._window.partial_results()
            self._finish("partial" if any(not r["skipped"] for r in partial) else "aborted", partial, "stopped before completion")


def register_song_word(registry: ActivityRegistry, volume_table: dict | None = None, report_adapter=None, *, daily_plan: bool = False,
                       **runner_kwargs) -> None:
    """daily_plan=False: 매니페스트는 비활성이라 오늘의 활동 선정에 들어가지 않지만 러너·상담가 어댑터는 쓸 수 있다."""
    registry.register(
        build_manifest(ACTIVITY_ID, volume_table, enabled=daily_plan),
        lambda plan, services: SongWordRunner(plan, services, volume_table=volume_table, **runner_kwargs),
        report_adapter,
    )
