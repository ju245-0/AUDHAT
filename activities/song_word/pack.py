"""노래 속 단어 찾기 음원 팩 로더·검증.

팩 폴더: audio_packs/song_word/<pack_id>/ 아래 meta.json (+ 음원). meta.json 필드:
pack_id, version, duration_ms, target_word, target_onsets_ms(목표 단어가 들리기 시작하는 시각, t0 기준, 사람이 확인),
nontarget_opportunities_ms(사전에 정의한 비목표 기회 시각), actual_count, verified, (audio_file: 팩 폴더 기준 상대 경로 또는 null).
선택 필드 nontarget_auto({"step_ms": N}): nontarget_opportunities_ms가 비어 있을 때만 로더가 비목표 기회를 자동으로 만든다.
  0ms부터 step_ms 간격으로 시각을 만들고, 목표 반응 창과 겹치는 시각과 음원 길이를 넘는 시각은 뺀다. step_ms가 없으면
  response_window_ms + late_hit.tolerance_ms(config). 직접 값이 들어 있으면 그것을 우선 쓰고 자동 생성은 하지 않는다.

검증에 실패한 팩(errors가 있음)은 점수 계산에 쓰지 않고, 이유를 화면/로그에 보여 준다.
반응 창 길이와 늦은 구간 폭은 config에서 읽는다(여기서 값을 만들지 않는다).
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
PACK_ROOT = REPO_ROOT / "audio_packs" / "song_word"
REQUIRED = ("pack_id", "version", "duration_ms", "target_word", "target_onsets_ms", "nontarget_opportunities_ms", "actual_count", "verified")
PLACEHOLDER_NOTICE = "임시 값, 점수 의미 없음"
DEFAULT_PACK_PREFERENCE = ("dev_rabbit_play", "dev_placeholder")


class PackNotFound(FileNotFoundError):
    pass


@dataclass
class SongPack:
    pack_id: str
    version: str
    duration_ms: float
    target_word: str
    target_onsets_ms: list[float]
    nontarget_opportunities_ms: list[float]
    actual_count: int
    verified: bool
    audio_path: Path | None
    placeholder: bool = False
    title: str = ""
    meta: dict = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    nontarget_generated: bool = False  # 비목표 기회를 로더가 자동 생성했는지
    nontarget_step_ms: float | None = None

    def nontarget_info(self) -> dict:
        """기록(scoring.json)과 상담가 화면에 남기는 비목표 기회 출처."""
        return {"generated": self.nontarget_generated, "step_ms": self.nontarget_step_ms, "count": len(self.nontarget_opportunities_ms)}

    @property
    def ok(self) -> bool:
        return not self.errors

    @property
    def is_test_pack(self) -> bool:
        """사람이 확인하지 않은(verified: false) 팩의 기록은 테스트 세션이다."""
        return not self.verified

    def identity(self) -> dict:
        return {"id": self.pack_id, "version": self.version, "verified": self.verified, "placeholder": self.placeholder}


def _numbers(value) -> list[float] | None:
    if not isinstance(value, list) or any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in value):
        return None
    return [float(v) for v in value]


def validate(meta: dict, window_ms, tolerance_ms, audio_path: Path | None, audio_declared: bool) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    for key in REQUIRED:
        if key not in meta:
            errors.append(f"meta.json에 '{key}'가 없음")
    if errors:
        return errors, warnings
    duration = meta["duration_ms"]
    if isinstance(duration, bool) or not isinstance(duration, (int, float)) or duration <= 0:
        errors.append("duration_ms는 0보다 큰 숫자여야 함")
        return errors, warnings
    if not isinstance(meta["verified"], bool):
        errors.append("verified는 true/false여야 함")
    if not isinstance(meta["actual_count"], int) or isinstance(meta["actual_count"], bool) or meta["actual_count"] < 0:
        errors.append("actual_count는 0 이상의 정수여야 함")
    targets, nontargets = _numbers(meta["target_onsets_ms"]), _numbers(meta["nontarget_opportunities_ms"])
    if targets is None:
        errors.append("target_onsets_ms는 숫자 목록이어야 함")
    if nontargets is None:
        errors.append("nontarget_opportunities_ms는 숫자 목록이어야 함")
    if errors:
        return errors, warnings
    for name, values in (("target_onsets_ms", targets), ("nontarget_opportunities_ms", nontargets)):
        if any(v < 0 or v > duration for v in values):
            errors.append(f"{name}의 시각은 0 이상 duration_ms({duration}) 이하여야 함")
        if any(b <= a for a, b in zip(values, values[1:])):
            errors.append(f"{name}은 오름차순(중복 없음)으로 정렬돼 있어야 함")
    if not targets:
        errors.append("목표 단어 시각이 하나도 없음")
    if meta["actual_count"] != len(targets):
        warnings.append(f"actual_count({meta['actual_count']})가 target_onsets_ms 길이({len(targets)})와 다름")
    if audio_declared and (audio_path is None or not audio_path.is_file()):
        errors.append(f"음원 파일을 찾을 수 없음: {meta.get('audio_file')}")
    if window_ms is None or tolerance_ms is None:
        warnings.append("반응 창 길이 또는 늦은 구간 폭이 config에서 미확정(null)이라 겹침 검사를 건너뜀")
    elif not errors:
        for t in targets:  # 목표 반응 창(정상+늦은 구간)과 비목표 기회가 겹치면 안 된다
            for n in nontargets:
                if t <= n <= t + window_ms + tolerance_ms or n <= t <= n + window_ms:
                    errors.append(f"목표 {t:g} ms의 반응 창과 비목표 기회 {n:g} ms가 겹침")
        events = sorted([(t, "목표") for t in targets] + [(n, "비목표") for n in nontargets])
        for (a, ka), (b, kb) in zip(events, events[1:]):
            if b < a + window_ms and not (ka == "목표" and kb == "비목표") and not (ka == "비목표" and kb == "목표"):
                errors.append(f"{ka} {a:g} ms와 {kb} {b:g} ms의 반응 창이 겹침")
    return errors, warnings


def generate_nontargets(targets: list[float], duration_ms: float, window_ms: float, tolerance_ms: float, step_ms: float) -> list[float]:
    """0ms부터 step_ms 간격의 시각 중, 목표 반응 창과 겹치는 것과 음원 길이를 넘는 것을 뺀다.

    겹침 기준은 로더 검증과 같다: 목표 t에 대해 [t, t + 창 + 늦은 구간 폭] 안(목표 뒤)과, 비목표 반응 창이 목표 시각을 덮는
    [t - 창, t](목표 앞)을 모두 뺀다. 그래서 자동 생성한 기회는 검증을 그대로 통과한다."""
    out: list[float] = []
    k = 0
    while k * step_ms <= duration_ms:
        n = k * step_ms
        if not any(t - window_ms <= n <= t + window_ms + tolerance_ms for t in targets):
            out.append(n)
        k += 1
    return out


def load_pack(pack_id: str, cfg: dict, root: Path | None = None) -> SongPack:
    """팩을 읽고 검증한다. meta.json이 없으면 PackNotFound, 검증 실패는 pack.errors에 담아 돌려준다(점수 계산 금지)."""
    root = Path(root) if root else PACK_ROOT
    folder = root / pack_id
    meta_path = folder / "meta.json"
    if not meta_path.is_file():
        raise PackNotFound(f"음원 팩 없음: {meta_path}")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    act = cfg["activities"]["song_word"]
    window, tolerance = act.get("response_window_ms"), (act.get("late_hit") or {}).get("tolerance_ms")
    declared = meta.get("audio_file") is not None
    generated, step_ms, gen_errors, gen_warnings = False, None, [], []
    auto = meta.get("nontarget_auto")
    direct = meta.get("nontarget_opportunities_ms")
    if auto is not None and not direct:  # 직접 값이 있으면 그것을 우선 쓰고 자동 생성은 하지 않는다
        targets, duration = _numbers(meta.get("target_onsets_ms")), meta.get("duration_ms")
        step = auto.get("step_ms") if isinstance(auto, dict) else None
        if step is None and window is not None and tolerance is not None:
            step = window + tolerance  # 기본 칸 = 반응 창 + 늦은 구간 폭(config)
        if window is None or tolerance is None:
            gen_warnings.append("반응 창 길이 또는 늦은 구간 폭이 config에서 미확정(null)이라 비목표 기회를 자동 생성하지 못함")
        elif targets is None or not isinstance(duration, (int, float)) or isinstance(duration, bool):
            gen_errors.append("비목표 기회 자동 생성에 필요한 target_onsets_ms / duration_ms가 올바르지 않음")
        elif isinstance(step, bool) or not isinstance(step, (int, float)) or step <= 0:
            gen_errors.append("nontarget_auto.step_ms는 0보다 큰 숫자여야 함")
        else:
            meta = {**meta, "nontarget_opportunities_ms": generate_nontargets(targets, float(duration), window, tolerance, step)}
            generated, step_ms = True, float(step)
    audio_path = None
    if declared:
        candidate = (folder / meta["audio_file"]).resolve()
        if root.resolve() in candidate.parents:  # 팩 폴더 밖(앱 코드 등)을 가리키는 경로는 허용하지 않는다
            audio_path = candidate
    errors, warnings = validate(meta, window, tolerance, audio_path, declared)
    errors, warnings = gen_errors + errors, gen_warnings + warnings
    if declared and audio_path is None and not any("음원 파일" in e for e in errors):
        errors.append("audio_file이 audio_packs/song_word 밖을 가리킴")
    return SongPack(
        pack_id=str(meta.get("pack_id", pack_id)), version=str(meta.get("version", "")), duration_ms=float(meta.get("duration_ms") or 0),
        target_word=str(meta.get("target_word", "")), target_onsets_ms=[float(v) for v in (_numbers(meta.get("target_onsets_ms")) or [])],
        nontarget_opportunities_ms=[float(v) for v in (_numbers(meta.get("nontarget_opportunities_ms")) or [])],
        actual_count=meta.get("actual_count") if isinstance(meta.get("actual_count"), int) else 0, verified=meta.get("verified") is True,
        audio_path=audio_path, placeholder=bool(meta.get("placeholder")), title=str(meta.get("title", "")), meta=meta,
        errors=errors, warnings=warnings, nontarget_generated=generated, nontarget_step_ms=step_ms)


def available_pack_ids(root: Path | None = None) -> list[str]:
    root = Path(root) if root else PACK_ROOT
    return sorted(p.name for p in root.iterdir() if p.is_dir() and (p / "meta.json").is_file()) if root.is_dir() else []


def default_pack_id(root: Path | None = None) -> str | None:
    """사용할 팩을 정하는 기본 순서: 개발용 음원이 있으면 그것, 없으면 임시 팩."""
    ids = available_pack_ids(root)
    for preferred in DEFAULT_PACK_PREFERENCE:
        if preferred in ids:
            return preferred
    return ids[0] if ids else None


def load_playlist(cfg: dict, root: Path | None = None, pack_id: str | None = None) -> list[SongPack]:
    """출제할 곡 목록. pack_id를 주면 그 팩 하나. 주지 않으면 audio_packs/song_word/ 아래의 쓸 수 있는 팩 전부
    (개발용 선호 순서 먼저, 나머지는 이름순; 임시 팩·검증 실패 팩은 쓸 수 있는 팩이 하나도 없을 때만). 폴더를 추가하면 코드 수정 없이 늘어난다."""
    if pack_id:
        return [load_pack(pack_id, cfg, root)]
    loaded = []
    for candidate in available_pack_ids(root):
        try:
            loaded.append(load_pack(candidate, cfg, root))
        except (PackNotFound, ValueError, OSError):
            continue
    usable = [p for p in loaded if p.ok and not p.placeholder]
    chosen = usable or loaded
    order = {name: i for i, name in enumerate(DEFAULT_PACK_PREFERENCE)}
    chosen.sort(key=lambda p: (order.get(p.pack_id, len(order)), p.pack_id))
    if not chosen:
        raise PackNotFound("음원 팩이 하나도 없음: audio_packs/song_word/")
    return chosen
