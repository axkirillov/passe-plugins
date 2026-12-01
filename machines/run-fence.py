import os
import select
import signal
import subprocess
import sys
import time


child = subprocess.Popen(
    [os.environ.get("SHELL") or "/bin/sh", "-c", sys.argv[1]],
    stdin=subprocess.DEVNULL,
    start_new_session=True,
)


def stop(*_):
    try:
        os.killpg(child.pid, signal.SIGTERM)
        time.sleep(0.25)
        os.killpg(child.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
    signal.signal(sig, stop)

while child.poll() is None:
    if select.select([0], [], [], 0.1)[0] and not os.read(0, 1):
        stop()
        break

status = child.wait()
sys.exit(status if status >= 0 else 128 - status)
