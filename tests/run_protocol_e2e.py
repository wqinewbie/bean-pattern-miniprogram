"""Run the real JS protocol helpers against a disposable, loopback-only H2 bridge.

First run Maven test in the backend. For separate checkouts pass --backend
and --frontend. The bridge never accepts a database URL or a remote host.
"""
import argparse
import os
from pathlib import Path
from queue import Queue, Empty
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import xml.etree.ElementTree as ET


def classpath(target):
    report = target / "surefire-reports/TEST-com.beanpattern.service.SaveProtocolDatabaseTest.xml"
    if not report.is_file():
        raise SystemExit("First build the backend with mvn -Dtest=SaveProtocolDatabaseTest test")
    prop = ET.parse(report).find(".//property[@name='java.class.path']")
    cp = prop.attrib["value"] if prop is not None else ""
    entries = [Path(entry).resolve() for entry in cp.split(os.pathsep)]
    if entries[:2] != [target / "test-classes", target / "classes"] or not all(p.exists() for p in entries):
        raise SystemExit("Stale test classpath. Re-run Maven test in this checkout.")
    if any(c in cp for c in '"\r\n'):
        raise SystemExit("Unsupported classpath characters")
    return cp


def main():
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--backend", type=Path, default=here.parent.parent / "bean-pattern-backend")
    parser.add_argument("--frontend", type=Path, default=here.parent)
    args = parser.parse_args()
    target = (args.backend / "target").resolve()
    cp = classpath(target)
    marker = secrets.token_hex(16)
    env = dict(os.environ, PROTOCOL_FIXTURE_RUN=marker)
    ready = Queue()
    pattern = re.compile(r"PROTOCOL_BRIDGE_READY " + marker + r" 127\.0\.0\.1:(\d+)")
    with tempfile.TemporaryDirectory(dir=target) as tmp:
        argfile = Path(tmp) / "classpath.args"
        argfile.write_text('-cp\n"' + cp.replace("\\", "/") + '"\n', encoding="utf-8")
        proc = subprocess.Popen(["java", "@" + str(argfile), "com.beanpattern.service.ProtocolBridgeMain"],
                                cwd=tmp, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, encoding="utf-8", errors="replace")

        def drain():
            for line in proc.stdout:
                match = pattern.fullmatch(line.strip())
                if match:
                    ready.put(match[1])
                else:
                    print(line.rstrip().replace(marker, "[run]"), flush=True)
            ready.put(None)

        reader = threading.Thread(target=drain, daemon=True)
        reader.start()
        try:
            try:
                port = ready.get(timeout=30)
            except Empty:
                raise SystemExit("Bridge startup timed out")
            if not port or proc.poll() is not None:
                raise SystemExit("Bridge exited during startup")
            return subprocess.run(["node", "--test", "--test-reporter=tap", "--test-timeout=15000",
                                    str(here / "protocol-e2e.test.cjs")], timeout=180,
                                  env=dict(env, SOURCE_ROOT=str(args.frontend.resolve()),
                                           PROTOCOL_FIXTURE_PORT=port)).returncode
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
            reader.join(timeout=2)
            proc.stdout.close()


if __name__ == "__main__":
    sys.exit(main())
