"""pytest 공통 설정: 프로젝트 루트와 tests/를 import 경로에 둔다. PyQt5는 슬롯 안의 처리되지 않은 예외가 있으면 프로세스를 바로
종료(qFatal)시키므로, 테스트 중에는 예외를 출력만 하고 계속해서 어디서 실패했는지 보이게 한다."""
import atexit
import os
import shutil
import sys
import tempfile
import traceback

# 테스트가 만드는 계정·세션·일일 기록은 실제 data/가 아니라 임시 폴더에 쓴다(core 모듈이 import되기 전에 지정해야 한다).
_TEST_DATA_DIR = tempfile.mkdtemp(prefix="audhat_test_data_")
os.environ["AUDHAT_DATA_DIR"] = _TEST_DATA_DIR
atexit.register(shutil.rmtree, _TEST_DATA_DIR, ignore_errors=True)

sys.excepthook = lambda kind, value, tb: traceback.print_exception(kind, value, tb)

