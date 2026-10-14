"""audhat_engine.js를 PyQt5의 QJSEngine으로 실행하는 테스트 도우미(이 PC에는 Node가 없다)."""
import json
import math
from functools import lru_cache

from PyQt5.QtCore import QCoreApplication
from PyQt5.QtQml import QJSEngine

from core.scoring.engine import SCORING_DIR, load_config

_APP = QCoreApplication.instance() or QCoreApplication([])


class JsEngine:
    def __init__(self, cfg: dict | None = None):
        self.cfg = cfg if cfg is not None else load_config()
        self.engine = QJSEngine()
        source = (SCORING_DIR / "audhat_engine.js").read_text(encoding="utf-8")
        result = self.engine.evaluate("var globalThis = this;\n" + source, "audhat_engine.js")
        if result.isError():
            raise RuntimeError(result.toString())
        self.engine.globalObject().setProperty("CFG_JSON", json.dumps(self.cfg, ensure_ascii=False))

    def call(self, function: str, *args):
        glob = self.engine.globalObject()
        names = []
        for i, arg in enumerate(args):
            glob.setProperty(f"ARG{i}_JSON", json.dumps(arg, ensure_ascii=False))
            names.append(f"JSON.parse(ARG{i}_JSON)")
        result = self.engine.evaluate(f"JSON.stringify(AUDHAT.{function}({', '.join(names)}))", "call")
        if result.isError():
            raise RuntimeError(f"{function}: {result.toString()}")
        text = result.toString()
        return None if text == "undefined" else json.loads(text)

    def with_cfg(self, function: str, *args):
        """첫 인자로 config를 넣어 부르는 함수(분류기·점수)."""
        glob = self.engine.globalObject()
        names = ["JSON.parse(CFG_JSON)"]
        for i, arg in enumerate(args):
            glob.setProperty(f"ARG{i}_JSON", json.dumps(arg, ensure_ascii=False))
            names.append(f"JSON.parse(ARG{i}_JSON)")
        result = self.engine.evaluate(f"JSON.stringify(AUDHAT.{function}({', '.join(names)}))", "call")
        if result.isError():
            raise RuntimeError(f"{function}: {result.toString()}")
        return json.loads(result.toString())


@lru_cache(maxsize=1)
def js_engine() -> JsEngine:
    return JsEngine()


def normalize(value):
    """파이썬 결과를 JSON 왕복으로 JS 결과와 같은 모양(undefined 키 없음, 정수형 실수는 정수)으로 만든다."""
    return json.loads(json.dumps(value, ensure_ascii=False))


def assert_same(python_value, js_value, path="$", rel=1e-9):
    left, right = normalize(python_value), js_value
    _compare(left, right, path, rel)


def _compare(a, b, path, rel):
    if isinstance(a, dict) and isinstance(b, dict):
        assert set(a) == set(b), f"{path}: keys differ {sorted(set(a) ^ set(b))}"
        for key in a:
            _compare(a[key], b[key], f"{path}.{key}", rel)
    elif isinstance(a, list) and isinstance(b, list):
        assert len(a) == len(b), f"{path}: length {len(a)} != {len(b)}"
        for i, (x, y) in enumerate(zip(a, b)):
            _compare(x, y, f"{path}[{i}]", rel)
    elif isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
        assert math.isclose(a, b, rel_tol=rel, abs_tol=1e-9), f"{path}: {a} != {b}"
    else:
        assert a == b, f"{path}: {a!r} != {b!r}"
