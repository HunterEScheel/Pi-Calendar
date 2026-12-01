import os
from dataclasses import dataclass
from pathlib import Path


def _load_env_file(path: Path) -> None:
    """Minimal KEY=VALUE loader (systemd EnvironmentFile format) for running by hand."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class Config:
    supabase_url: str
    supabase_key: str  # publishable/anon key (public)
    state_dir: Path
    group_mode: str  # "lanes" (column per calendar) or "merged"
    fullscreen: bool
    width: int
    height: int
    refresh_minutes: int


def load() -> Config:
    _load_env_file(Path(os.environ.get("PICAL_ENV_FILE", "/etc/picalendar.env")))
    url = os.environ.get("PICAL_SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("PICAL_SUPABASE_KEY", "")
    if not url or not key:
        raise SystemExit("PICAL_SUPABASE_URL and PICAL_SUPABASE_KEY must be set (see /etc/picalendar.env)")
    return Config(
        supabase_url=url,
        supabase_key=key,
        state_dir=Path(os.environ.get("PICAL_STATE_DIR", "/var/lib/picalendar")),
        group_mode=os.environ.get("PICAL_GROUP_MODE", "lanes"),
        fullscreen=os.environ.get("PICAL_FULLSCREEN", "1") == "1",
        width=int(os.environ.get("PICAL_WIDTH", "800")),
        height=int(os.environ.get("PICAL_HEIGHT", "480")),
        refresh_minutes=int(os.environ.get("PICAL_REFRESH_MINUTES", "15")),
    )
