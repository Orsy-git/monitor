import sqlite3
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any


MAX_TRACKED_VESSELS = 100


class AISStore:
    def __init__(self, database_path: Path, retention_days: int) -> None:
        database_path.parent.mkdir(parents=True, exist_ok=True)
        self.connection = sqlite3.connect(database_path, check_same_thread=False)
        self.connection.row_factory = sqlite3.Row
        self.connection.execute("PRAGMA journal_mode=WAL")
        self.connection.execute(
            """
            CREATE TABLE IF NOT EXISTS positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mmsi TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                sog REAL NOT NULL,
                cog REAL,
                heading REAL,
                destination TEXT,
                vessel_type INTEGER,
                ship_name TEXT,
                draught REAL
            )
            """
        )
        self.connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_positions_mmsi_timestamp "
            "ON positions (mmsi, timestamp)"
        )
        self.connection.commit()
        cutoff = (datetime.now(timezone.utc) - timedelta(days=retention_days)).isoformat()
        self.connection.execute("DELETE FROM positions WHERE timestamp < ?", (cutoff,))
        self.connection.commit()
        self.vessels: dict[str, dict[str, Any]] = {}
        self.speed_history: dict[str, deque[float]] = defaultdict(lambda: deque(maxlen=100))
        self.track_history: dict[str, deque[dict[str, Any]]] = defaultdict(lambda: deque(maxlen=100))
        self.static_data: dict[str, dict[str, Any]] = {}

    def update_static_data(self, mmsi: str, data: dict[str, Any]) -> None:
        normalized = {
            "name": _clean_name(data.get("Name") or data.get("ShipName")),
            "destination": _clean_name(data.get("Destination")),
            "vessel_type": _as_int(data.get("Type") or data.get("ShipType")),
            "draught": _as_float(data.get("MaximumStaticDraught") or data.get("Draught")),
        }
        if mmsi not in self.static_data and len(self.static_data) >= MAX_TRACKED_VESSELS:
            self.static_data.pop(next(iter(self.static_data)))
        self.static_data[mmsi] = {
            key: value for key, value in normalized.items() if value is not None
        }
        vessel = self.vessels.get(mmsi)
        if vessel:
            vessel.update(self.static_data[mmsi])

    def update_position(self, mmsi: str, position: dict[str, Any]) -> None:
        latitude = _as_float(position.get("Latitude"))
        longitude = _as_float(position.get("Longitude"))
        if latitude is None or longitude is None or not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
            return

        if mmsi not in self.vessels and len(self.vessels) >= MAX_TRACKED_VESSELS:
            oldest_mmsi = min(
                self.vessels,
                key=lambda tracked_mmsi: self.vessels[tracked_mmsi]["last_seen"],
            )
            self._remove_tracked_vessel(oldest_mmsi)

        metadata = self.static_data.get(mmsi, {})
        existing = self.vessels.get(mmsi, {})
        sog = max(0.0, _as_float(position.get("Sog")) or 0.0)
        timestamp = datetime.now(timezone.utc).isoformat()
        vessel = {
            **existing,
            **metadata,
            "mmsi": mmsi,
            "latitude": latitude,
            "longitude": longitude,
            "sog": sog,
            "cog": _as_float(position.get("Cog")),
            "heading": _as_float(position.get("TrueHeading")),
            "last_seen": timestamp,
        }
        self.vessels[mmsi] = vessel
        self.speed_history[mmsi].append(sog)
        point = {"latitude": latitude, "longitude": longitude, "timestamp": timestamp}
        self.track_history[mmsi].append(point)
        self.connection.execute(
            """
            INSERT INTO positions
                (mmsi, timestamp, latitude, longitude, sog, cog, heading,
                 destination, vessel_type, ship_name, draught)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                mmsi, timestamp, latitude, longitude, sog, vessel["cog"],
                vessel["heading"], vessel.get("destination"), vessel.get("vessel_type"),
                vessel.get("name"), vessel.get("draught"),
            ),
        )
        self.connection.commit()

    def _remove_tracked_vessel(self, mmsi: str) -> None:
        self.vessels.pop(mmsi, None)
        self.speed_history.pop(mmsi, None)
        self.track_history.pop(mmsi, None)
        self.static_data.pop(mmsi, None)

    def list_vessels(self) -> list[dict[str, Any]]:
        return [dict(vessel) for vessel in self.vessels.values()]

    def get_speed_history(self, mmsi: str) -> list[float]:
        return list(self.speed_history[mmsi])

    def get_history(self, mmsi: str, limit: int = 100) -> list[dict[str, Any]]:
        rows = self.connection.execute(
            """
            SELECT timestamp, latitude, longitude, sog, cog
            FROM positions WHERE mmsi = ?
            ORDER BY id DESC LIMIT ?
            """,
            (mmsi, limit),
        ).fetchall()
        return [dict(row) for row in reversed(rows)]

    def close(self) -> None:
        self.connection.close()


def _clean_name(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = " ".join(value.replace("@", "").split()).strip()
    return cleaned or None


def _as_float(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number else None


def _as_int(value: Any) -> int | None:
    number = _as_float(value)
    return int(number) if number is not None else None
