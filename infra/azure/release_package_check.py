"""Fail closed when an immutable same-SHA package already exists with different bytes."""
import hashlib
from pathlib import Path
import sys


def main():
    first, existing = (Path(value) for value in sys.argv[1:])
    with first.open('rb') as stream:
        expected = hashlib.file_digest(stream, 'sha256').hexdigest()
    with existing.open('rb') as stream:
        actual = hashlib.file_digest(stream, 'sha256').hexdigest()
    if actual != expected:
        raise SystemExit('Immutable package checksum differs; leave existing package and latest pointer unchanged')
    print('Existing immutable package checksum verified; reusing package')


if __name__ == '__main__':
    main()
