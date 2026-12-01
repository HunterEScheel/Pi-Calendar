"""HTTP calls to the Supabase edge functions (device-pair, device-feed)."""
import hashlib
import json
import secrets
from pathlib import Path

import requests

TIMEOUT = 20


class DeviceIdentity:
    """Per-device random secret, generated on first boot. Only its hash ever leaves for pairing."""

    def __init__(self, state_dir: Path):
        self.path = state_dir / "device.json"
        state_dir.mkdir(parents=True, exist_ok=True)
        if self.path.exists():
            self.secret = json.loads(self.path.read_text())["secret"]
        else:
            self.secret = secrets.token_hex(32)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps({"secret": self.secret}))
            tmp.chmod(0o600)
            tmp.replace(self.path)

    @property
    def secret_hash(self) -> str:
        return hashlib.sha256(self.secret.encode()).hexdigest()

    def reset(self) -> None:
        """Forget the secret (after being unpaired on the website)."""
        self.path.unlink(missing_ok=True)
        self.__init__(self.path.parent)


class Api:
    def __init__(self, supabase_url: str, key: str, identity: DeviceIdentity):
        self.base = f"{supabase_url}/functions/v1"
        self.key = key
        self.identity = identity
        self.session = requests.Session()
        self.session.headers.update({"apikey": key, "User-Agent": "picalendar/1.0"})

    def pair(self) -> dict:
        r = self.session.post(f"{self.base}/picalendar-device-pair", json={"secret_hash": self.identity.secret_hash}, timeout=TIMEOUT)
        r.raise_for_status()
        return r.json()

    def feed(self) -> dict | None:
        """Returns the feed, or None if the server no longer knows this device."""
        r = self.session.get(f"{self.base}/picalendar-device-feed", headers={"x-device-secret": self.identity.secret}, timeout=TIMEOUT)
        if r.status_code == 401:
            return None
        r.raise_for_status()
        return r.json()
