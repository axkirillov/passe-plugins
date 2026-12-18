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


INVALID = 3


def parsed(text, name):
    try:
        return tomllib.loads(text)
    except tomllib.TOMLDecodeError as error:
        raise ValueError(f"the {name} config.toml is not valid TOML ({error})") from error


def preferences(config, name):
    values = {key: config[key] for key in FIELDS if key in config}
    if not values:
        raise ValueError(f"the {name} config.toml sets none of {', '.join(FIELDS)}")
    wrong = [key for key, value in values.items() if type(value) is not FIELDS[key]]
    if wrong:
        raise ValueError(f"the {name} config.toml has the wrong type for {', '.join(wrong)}")
    return values


def updated_config(source, contents):
    desired = preferences(parsed(source, "Mac"), "Mac")
    current = parsed(contents, "guest")
    local = {key: value for key, value in current.items() if key not in FIELDS}
    expected = {**local, **desired}
    if current == expected and preferences(current, "guest") == desired:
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
        raise ValueError("the guest config.toml could not keep its local settings")
    return result


def sync(source, target):
    if target.is_symlink() or not target.is_file() or target.samefile(source):
        raise ValueError("the guest config.toml must exist as its own regular file, not a link to the Mac file")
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
                raise ValueError("a config.toml changed during the sync")
            os.replace(temporary, target)
        finally:
            temporary.unlink(missing_ok=True)
    if target.read_bytes() != result:
        raise ValueError("the guest config.toml could not be verified after writing")


if __name__ == "__main__":
    try:
        sync(Path(sys.argv[1]), Path.home() / ".codex" / "config.toml")
    except ValueError as error:
        print(error, file=sys.stderr)
        sys.exit(INVALID)
    except OSError as error:
        print(f"{error.filename or 'a config.toml'} could not be read or written ({error.strerror})", file=sys.stderr)
        sys.exit(INVALID)
