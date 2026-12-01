#!/usr/bin/env python3
"""Tạo bộ dữ liệu demo mới qua API Gateway cho kịch bản nghiệm thu.

Luồng: đăng ký 2 tài khoản → tải ảnh → đề xuất Place → REVIEW chờ duyệt →
Admin duyệt → kiểm tra REVIEW đã xuất bản → SHARE + chấm điểm cộng đồng →
đọc điểm Place.

Mỗi lần chạy dùng một mã phiên (run tag) mới nên không phụ thuộc vào dữ liệu
có sẵn trước buổi demo. Script chỉ dùng thư viện chuẩn của Python 3.10+.

Tài khoản Admin không được tạo ở đây: dùng tài khoản ADMIN đã bootstrap theo
NO_DOCKER_SETUP.md và truyền qua biến môi trường DEMO_ADMIN_EMAIL /
DEMO_ADMIN_PASSWORD (không truyền mật khẩu qua tham số dòng lệnh).

Ví dụ:
    $env:DEMO_ADMIN_EMAIL = 'admin@example.com'
    $env:DEMO_ADMIN_PASSWORD = '...'
    python scripts/seed_demo_data.py --api http://localhost:8080
"""
from __future__ import annotations

import argparse
import json
import os
import secrets
import struct
import sys
import time
import urllib.error
import urllib.request
import uuid
import zlib
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_LAT = 10.7735
DEFAULT_LNG = 106.6590
DEFAULT_ADDRESS = "268 Lý Thường Kiệt, Phường 14, Quận 10, TP.HCM"


class StepFailed(RuntimeError):
    pass


def tiny_png(width: int = 64, height: int = 64, rgb=(15, 118, 110)) -> bytes:
    """Ảnh PNG một màu hợp lệ, tạo tại chỗ để không cần file mẫu."""
    row = b"\x00" + bytes(rgb) * width
    raw = row * height

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


class Api:
    def __init__(self, base: str, timeout: float):
        self.base = base.rstrip("/")
        self.timeout = timeout
        self.log: list[dict] = []

    def call(self, step: str, method: str, path: str, *, token: str | None = None,
             body: dict | None = None, raw: bytes | None = None, content_type: str | None = None,
             expect: tuple[int, ...] = (200, 201)) -> dict:
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if method in ("POST", "PUT", "PATCH", "DELETE"):
            headers["Idempotency-Key"] = str(uuid.uuid4())
        data = raw
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        elif content_type:
            headers["Content-Type"] = content_type
        request = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        started = time.monotonic()
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                status, payload = response.status, response.read()
        except urllib.error.HTTPError as error:
            status, payload = error.code, error.read()
        except urllib.error.URLError as error:
            raise StepFailed(f"{step}: không kết nối được {self.base} ({error.reason})") from error
        elapsed = round((time.monotonic() - started) * 1000)
        try:
            parsed = json.loads(payload.decode("utf-8")) if payload else {}
        except ValueError:
            parsed = {"raw": payload[:300].decode("utf-8", "replace")}
        self.log.append({"step": step, "method": method, "path": path, "status": status, "ms": elapsed})
        print(f"  [{status}] {method} {path} ({elapsed} ms) — {step}")
        if status not in expect:
            detail = parsed.get("message") or parsed.get("error") or parsed
            raise StepFailed(f"{step}: HTTP {status} (cần {expect}) — {detail}")
        return parsed.get("data", parsed) if isinstance(parsed, dict) else parsed


def multipart(fields: dict[str, str], file_field: str, filename: str, blob: bytes, mime: str) -> tuple[bytes, str]:
    boundary = "----demo" + secrets.token_hex(12)
    parts = []
    for name, value in fields.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    parts.append((f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
                  f"Content-Type: {mime}\r\n\r\n").encode() + blob + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def items(value) -> list:
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        for key in ("content", "items", "posts", "data"):
            if isinstance(value.get(key), list):
                return value[key]
    return []


def post_id(response: dict, step: str) -> str:
    """POST /api/posts trả `data.postId`; dừng sớm nếu phản hồi không có ID để không gọi tiếp với None."""
    value = response.get("postId") or response.get("id") if isinstance(response, dict) else None
    if not value:
        raise StepFailed(f"{step}: phản hồi không có postId — {response}")
    return str(value)


def listed_ids(posts: list) -> set[str]:
    """ID bài trong danh sách /api/places/{id}/posts (projection có `postId`, bản cũ có `id`)."""
    return {str(p.get("postId") or p.get("id")) for p in posts if isinstance(p, dict)}


def new_account(api: Api, tag: str, slug: str, full_name: str) -> dict:
    password = "Demo-" + secrets.token_urlsafe(12)
    account = {
        "email": f"{slug}.{tag}@demo.example.com",
        "password": password,
        "fullName": full_name,
        "phone": "09" + "".join(secrets.choice("0123456789") for _ in range(8)),
    }
    data = api.call(f"Đăng ký {full_name}", "POST", "/api/auth/register", body=account, expect=(200, 201))
    account["id"] = data.get("accountId")
    account["token"] = data.get("accessToken")
    if not account["token"]:
        login = api.call(f"Đăng nhập {full_name}", "POST", "/api/auth/login",
                         body={"email": account["email"], "password": password})
        account["id"], account["token"] = login.get("accountId"), login.get("accessToken")
    return account


def run(args) -> dict:
    api = Api(args.api, args.timeout)
    tag = args.tag or datetime.now(timezone.utc).strftime("%m%d%H%M") + secrets.token_hex(2)
    place_name = f"Cà phê Demo {tag}"
    result: dict = {"runTag": tag, "api": api.base, "startedAt": datetime.now(timezone.utc).isoformat()}

    admin_email = os.environ.get("DEMO_ADMIN_EMAIL", "").strip()
    admin_password = os.environ.get("DEMO_ADMIN_PASSWORD", "")
    if not admin_email or not admin_password:
        raise StepFailed("Thiếu DEMO_ADMIN_EMAIL / DEMO_ADMIN_PASSWORD của tài khoản ADMIN đã bootstrap.")

    print("1. Kiểm tra danh mục Place")
    categories = items(api.call("Danh mục", "GET", "/api/categories"))
    ids = {str(c.get("id")) for c in categories if isinstance(c, dict)}
    if args.category not in ids:
        raise StepFailed(f"Không có danh mục '{args.category}' (hiện có: {sorted(ids)})")

    print("2. Đăng nhập Admin và tạo tài khoản demo")
    admin = api.call("Đăng nhập Admin", "POST", "/api/auth/login",
                     body={"email": admin_email, "password": admin_password})
    admin_token = admin.get("accessToken")
    author = new_account(api, tag, "minh", "Minh Demo")
    rater = new_account(api, tag, "lan", "Lan Demo")

    print("3. Minh tải ảnh và gửi đề xuất Place")
    blob = Path(args.image).read_bytes() if args.image else tiny_png()
    mime = "image/jpeg" if args.image and args.image.lower().endswith((".jpg", ".jpeg")) else "image/png"
    body, ctype = multipart({"purpose": "POST"}, "file", Path(args.image).name if args.image else "storefront.png", blob, mime)
    media = api.call("Tải ảnh mặt tiền", "POST", "/api/media/upload", token=author["token"], raw=body, content_type=ctype)
    proposal = api.call("Tạo đề xuất Place", "POST", "/api/place-proposals", token=author["token"], body={
        "name": place_name, "primaryCategoryId": args.category, "imageIds": [media["id"]],
        "address": args.address, "latitude": args.lat, "longitude": args.lng,
    }, expect=(201,))
    result["proposalId"] = proposal["id"]

    print("4. Minh viết REVIEW gắn đề xuất (chờ duyệt)")
    review = api.call("REVIEW chờ duyệt", "POST", "/api/posts", token=author["token"], body={
        "postType": "REVIEW", "placeProposalId": proposal["id"], "visibility": "PUBLIC",
        "content": "Không gian yên tĩnh, ổ cắm đủ dùng, phù hợp học nhóm buổi tối.",
        "review": {"authorScore": 4},
    }, expect=(201,))
    result["reviewId"] = post_id(review, "REVIEW chờ duyệt")
    result["reviewStatusBeforeApproval"] = review.get("publishStatus")

    print("5. Admin duyệt đề xuất và xác nhận vị trí")
    decision = api.call("Duyệt đề xuất", "POST", f"/api/place-proposals/{proposal['id']}/decision", token=admin_token,
                        body={"decision": "APPROVE",
                              "location": {"address": args.address, "latitude": args.lat, "longitude": args.lng}})
    place_id = decision.get("placeId")
    if not place_id:
        raise StepFailed(f"Duyệt xong nhưng không nhận được placeId: {decision}")
    result["placeId"] = place_id

    print("6. Kiểm tra Place và REVIEW đã xuất bản")
    place = api.call("Chi tiết Place", "GET", f"/api/places/{place_id}")
    # Trang Place trên web chỉ tải postType=REVIEW, nên kiểm tra đúng danh sách đó.
    reviews = items(api.call("REVIEW tại Place", "GET", f"/api/places/{place_id}/posts?postType=REVIEW"))
    if result["reviewId"] not in listed_ids(reviews):
        raise StepFailed("REVIEW chờ duyệt chưa xuất hiện trên trang Place sau khi Admin duyệt.")

    print("7. Lan đăng SHARE và chấm điểm cộng đồng cho REVIEW của Minh")
    share = api.call("SHARE công khai", "POST", "/api/posts", token=rater["token"], body={
        "postType": "SHARE", "placeId": place_id, "visibility": "PUBLIC",
        "content": "Ghé thử theo review của Minh, quán mở đến 22h.",
    }, expect=(201,))
    result["shareId"] = post_id(share, "SHARE công khai")
    # SHARE không hiện trên trang Place (UI chỉ tải REVIEW): xác nhận qua API bằng postId vừa tạo.
    shares = items(api.call("SHARE tại Place", "GET", f"/api/places/{place_id}/posts?postType=SHARE"))
    if result["shareId"] not in listed_ids(shares):
        raise StepFailed("SHARE vừa đăng chưa có trong GET /api/places/{id}/posts?postType=SHARE.")
    result["communityRating"] = api.call("Chấm điểm cộng đồng 5", "PUT", f"/api/reviews/{result['reviewId']}/community-rating",
             token=rater["token"], body={"score": 5})
    rating = api.call("Điểm Place", "GET", f"/api/places/{place_id}/rating")

    result.update({
        "placeName": place.get("name", place_name),
        "placeRating": rating,
        "accounts": [{k: a[k] for k in ("fullName", "email", "password", "id")} for a in (author, rater)],
        "uiUrls": {
            "place": f"{args.web.rstrip('/')}/places/{place_id}",
            "search": f"{args.web.rstrip('/')}/places?q={tag}",
        },
        "calls": api.log,
        "finishedAt": datetime.now(timezone.utc).isoformat(),
    })
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default=os.environ.get("DEMO_API_BASE", "http://localhost:8080"), help="URL API Gateway")
    parser.add_argument("--web", default=os.environ.get("DEMO_WEB_BASE", "http://localhost:3000"), help="URL giao diện web")
    parser.add_argument("--tag", help="Mã phiên tự đặt (mặc định sinh mới mỗi lần chạy)")
    parser.add_argument("--category", default="cafe")
    parser.add_argument("--address", default=DEFAULT_ADDRESS)
    parser.add_argument("--lat", type=float, default=DEFAULT_LAT)
    parser.add_argument("--lng", type=float, default=DEFAULT_LNG)
    parser.add_argument("--image", help="Ảnh JPEG/PNG thật cho đề xuất (mặc định tạo ảnh PNG một màu)")
    parser.add_argument("--out-dir", default=".runtime/demo", help="Thư mục lưu manifest (đã nằm trong .gitignore)")
    parser.add_argument("--timeout", type=float, default=30.0)
    args = parser.parse_args()

    try:
        result = run(args)
    except StepFailed as error:
        print(f"\nTHẤT BẠI: {error}", file=sys.stderr)
        return 1
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = out_dir / f"seed-{result['runTag']}.json"
    manifest.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\nĐẠT. Place: {result['placeName']} ({result['placeId']})")
    print(f"Trang Place: {result['uiUrls']['place']}")
    print(f"Manifest (có mật khẩu tài khoản demo, không commit): {manifest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
