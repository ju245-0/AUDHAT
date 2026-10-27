"""pytest 공통 설정: 프로젝트 루트와 tests/를 import 경로에 둔다. PyQt5는 슬롯 안의 처리되지 않은 예외가 있으면 프로세스를 바로
종료(qFatal)시키므로, 테스트 중에는 예외를 출력만 하고 계속해서 어디서 실패했는지 보이게 한다."""
import sys
import traceback

sys.excepthook = lambda kind, value, tb: traceback.print_exception(kind, value, tb)

