"""Keep static imports within the service's documented dependency layers."""

import ast
from collections.abc import Iterator
from importlib.util import resolve_name
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[1] / "app"
LAYERS = {
    "asgi": 6,
    "main": 6,
    "chat": 5,
    "agent": 4,
    "tools": 3,
    "safety": 2,
    "quota": 2,
    "llm": 1,
    "clients": 1,
    "facts": 1,
    "intents": 0,
    "config": 0,
    "errors": 0,
    "identity": 0,
    "gateway_trust": 0,
    "eureka": 0,
    "__init__": 0,
}


def _imported_modules(tree: ast.AST, package: str) -> Iterator[tuple[int, str]]:
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for name in node.names:
                yield node.lineno, name.name
        elif isinstance(node, ast.ImportFrom):
            module = node.module or ""
            if node.level:
                module = resolve_name("." * node.level + module, package)
            if module == "app":
                for name in node.names:
                    yield node.lineno, f"app.{name.name}"
            else:
                yield node.lineno, module


def test_app_imports_follow_layer_direction():
    violations = []
    for path in sorted(APP_DIR.rglob("*.py")):
        relative = path.relative_to(APP_DIR)
        source, *_ = relative.with_suffix("").parts
        assert source in LAYERS, f"Assign {relative} to a layer"
        package = ".".join(("app", *relative.parts[:-1]))
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for line, module in _imported_modules(tree, package):
            if not module.startswith("app."):
                continue
            target = module.split(".")[1]
            if target not in LAYERS or LAYERS[target] > LAYERS[source]:
                violations.append(f"{relative}:{line} imports {module}")
    assert not violations, "\n".join(violations)
