#!/usr/bin/env python3
"""Start both the Platform API (:8780) and Dashboard dev servers locally."""

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PLATFORM_DIR = ROOT / "platform"
DASHBOARD_DIR = ROOT / "dashboard"


def get_venv_python() -> Path:
    if os.name == "nt":
        return PLATFORM_DIR / ".venv" / "Scripts" / "python.exe"
    return PLATFORM_DIR / ".venv" / "bin" / "python"


def ensure_platform_venv() -> Path:
    venv_python = get_venv_python()
    if venv_python.exists():
        return venv_python

    print("[run.py] Creating platform/.venv and installing dependencies...")
    subprocess.run([sys.executable, "-m", "venv", str(PLATFORM_DIR / ".venv")], check=True)
    subprocess.run(
        [str(venv_python), "-m", "pip", "install", "-e", "pipeline", "-e", "api", "pytest"],
        cwd=PLATFORM_DIR,
        check=True,
    )
    return venv_python


def main() -> int:
    venv_python = ensure_platform_venv()

    platform_cmd = [
        str(venv_python),
        "-m",
        "uvicorn",
        "wayfinding_api.main:app",
        "--app-dir",
        "api",
        "--port",
        "8780",
        "--reload",
    ]
    dashboard_cmd = ["npm", "run", "dev"]

    print("[run.py] Starting Platform API on http://127.0.0.1:8780 ...")
    platform_proc = subprocess.Popen(platform_cmd, cwd=PLATFORM_DIR)

    print("[run.py] Starting Dashboard dev server ...")
    dashboard_proc = subprocess.Popen(
        dashboard_cmd,
        cwd=DASHBOARD_DIR,
        shell=(os.name == "nt"),
    )

    try:
        while True:
            if platform_proc.poll() is not None:
                print(f"[run.py] Platform API exited with code {platform_proc.returncode}")
                break
            if dashboard_proc.poll() is not None:
                print(f"[run.py] Dashboard exited with code {dashboard_proc.returncode}")
                break
            try:
                platform_proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                continue
    except KeyboardInterrupt:
        print("\n[run.py] Shutting down...")
    finally:
        for proc in (dashboard_proc, platform_proc):
            if proc.poll() is None:
                proc.terminate()
        for proc in (dashboard_proc, platform_proc):
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
