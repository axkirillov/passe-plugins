import json
import os
import re
import sys
import tempfile
import tomllib
from pathlib import Path

FIELDS = {
    "model": str,
    "model_reasoning_effort": str,
    "service_tier": str,
    "personality": str,
    "model_auto_compact_token_limit": int,
}


def preferences(config):
    values = {key: config[key] for key in FIELDS if key in config}
    if not values or any(type(value) is not FIELDS[key] for key, value in values.items()):
        raise ValueError("Invalid Codex preferences")
    return values


def updated_config(source, contents):
    desired = preferences(tomllib.loads(source))
    current = tomllib.loads(contents)
    local = {key: value for key, value in current.items() if key not in FIELDS}
    expected = {**local, **desired}
    if current == expected and preferences(current) == desired:
        return contents
    lines = contents.splitlines(keepends=True)
    for index, line in enumerate(lines):
        if line.lstrip().startswith("["):
            break
        match = re.match(r"\s*(\w+)\s*=", line)
        if match and match[1] in FIELDS:
            lines[index] = ""
    header = "".join(f"{key} = {json.dumps(value, ensure_ascii=False)}\n" for key, value in desired.items())
    result = header + "".join(lines)
    if tomllib.loads(result) != expected:
        raise ValueError("Cannot preserve local Codex settings")
    return result


def sync(source, target):
    if target.is_symlink() or not target.is_file() or target.samefile(source):
        raise ValueError("Expected a separate guest file")
    before = target.read_bytes()
    original = source.read_bytes()
    result = updated_config(original.decode(), before.decode()).encode()
    if before == result:
        return
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as output:
        temporary = Path(output.name)
        try:
            output.write(result)
            output.flush()
            os.fsync(output.fileno())
            if target.is_symlink() or target.read_bytes() != before or source.read_bytes() != original:
                raise ValueError("Codex settings changed during sync")
            os.replace(temporary, target)
        finally:
            temporary.unlink(missing_ok=True)
    if target.read_bytes() != result:
        raise ValueError("Could not verify Codex settings")


if __name__ == "__main__":
    try:
        sync(Path(sys.argv[1]), Path.home() / ".codex" / "config.toml")
    except (ValueError, OSError):
        sys.exit("Unable to sync Codex settings")
