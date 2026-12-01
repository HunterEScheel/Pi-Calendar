"""Tiny Supabase Realtime (Phoenix channels v1) client for one public broadcast topic.

Pure websocket-client (apt: python3-websocket); no supabase SDK, which has
dependencies without ARMv6 wheels. The server only ever sends 'changed' pings;
the app refetches the feed over HTTPS when one arrives.
"""
import json
import logging
import threading
import time
from urllib.parse import urlparse

import websocket

log = logging.getLogger("realtime")
HEARTBEAT_S = 25


class BroadcastListener:
    def __init__(self, supabase_url: str, key: str, on_ping, on_status=None):
        host = urlparse(supabase_url).netloc
        self.url = f"wss://{host}/realtime/v1/websocket?apikey={key}&vsn=1.0.0"
        self.on_ping = on_ping
        self.on_status = on_status or (lambda connected: None)
        self.topic: str | None = None
        self._ws: websocket.WebSocketApp | None = None
        self._ref = 0
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def _next_ref(self) -> str:
        self._ref += 1
        return str(self._ref)

    def _send(self, topic: str, event: str, payload: dict) -> None:
        ws = self._ws
        if ws and ws.sock and ws.sock.connected:
            ws.send(json.dumps({"topic": topic, "event": event, "payload": payload, "ref": self._next_ref()}))

    def subscribe(self, channel: str) -> None:
        """(Re)join "picalendar-device-<channel>". Safe to call repeatedly."""
        topic = f"realtime:picalendar-device-{channel}"
        with self._lock:
            if topic == self.topic:
                return
            if self.topic:
                self._send(self.topic, "phx_leave", {})
            self.topic = topic
            self._join()
        if not self._thread:
            self._thread = threading.Thread(target=self._run, daemon=True, name="realtime")
            self._thread.start()

    def _join(self) -> None:
        if self.topic:
            self._send(self.topic, "phx_join", {
                "config": {"broadcast": {"self": False, "ack": False}, "presence": {"key": ""}, "private": False},
            })

    def _run(self) -> None:
        backoff = 1
        while not self._stop.is_set():
            self._ws = websocket.WebSocketApp(
                self.url,
                on_open=self._on_open,
                on_message=self._on_message,
                on_error=lambda _ws, e: log.warning("ws error: %s", e),
                on_close=lambda *_: self.on_status(False),
            )
            hb = threading.Thread(target=self._heartbeat, args=(self._ws,), daemon=True)
            hb.start()
            started = time.monotonic()
            self._ws.run_forever(ping_interval=0)
            if time.monotonic() - started > 60:
                backoff = 1
            log.info("realtime disconnected; retrying in %ss", backoff)
            self._stop.wait(backoff)
            backoff = min(backoff * 2, 60)

    def _heartbeat(self, ws) -> None:
        while not self._stop.is_set() and ws is self._ws:
            time.sleep(HEARTBEAT_S)
            try:
                self._send("phoenix", "heartbeat", {})
            except Exception:  # socket closing
                return

    def _on_open(self, _ws) -> None:
        log.info("realtime connected")
        with self._lock:
            self._join()

    def _on_message(self, _ws, raw: str) -> None:
        try:
            msg = json.loads(raw)
        except ValueError:
            return
        event = msg.get("event")
        if event == "phx_reply" and msg.get("topic") == self.topic:
            ok = msg.get("payload", {}).get("status") == "ok"
            self.on_status(ok)
            # A (re)join can mean we missed pings while offline: refetch.
            if ok:
                self.on_ping()
        elif event == "broadcast" and msg.get("topic") == self.topic:
            self.on_ping()
        elif event in ("phx_error", "phx_close") and msg.get("topic") == self.topic:
            log.warning("channel %s: %s", event, msg.get("payload"))
            self.on_status(False)

    def stop(self) -> None:
        self._stop.set()
        if self._ws:
            self._ws.close()
