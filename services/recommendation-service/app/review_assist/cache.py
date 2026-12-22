"""Bounded cache for draft analysis, shared by the two review-assist services."""

from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import Future
from threading import Lock

_CACHE_SIZE = 256


class DraftCache[Key, Value]:
    def __init__(self) -> None:
        self._values: OrderedDict[Key, Value] = OrderedDict()
        self._in_flight: dict[Key, Future[Value]] = {}
        self._lock = Lock()

    def get_or_compute(self, key: Key, compute: Callable[[], Value]) -> Value:
        # Luồng: 1. Tìm cache hoặc lượt phân tích đang chạy. 2. Chia sẻ kết quả và giới hạn cache.
        # Bước 1: Kiểm tra cache và giữ quyền phân tích bản nháp trong cùng một lần khóa.
        with self._lock:
            if key in self._values:
                self._values.move_to_end(key)
                return self._values[key]
            pending = self._in_flight.get(key)
            if pending is None:
                future: Future[Value] = Future()
                self._in_flight[key] = future
        # Bản nháp trùng chia sẻ một lần gọi AI. Bản nháp khác vẫn chạy song song.
        if pending is not None:
            return pending.result()

        # Bước 2: Chia sẻ kết quả với request đang chờ. Lỗi AI có thể thử lại ở lần gọi sau.
        try:
            result = compute()
        except BaseException as failure:
            future.set_exception(failure)
            raise
        else:
            with self._lock:
                self._values[key] = result
                if len(self._values) > _CACHE_SIZE:
                    self._values.popitem(last=False)
            future.set_result(result)
            return result
        finally:
            with self._lock:
                del self._in_flight[key]
