import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv


@dataclass(frozen=True)
class Settings:
    aisstream_api_key: str
    port_name: str
    port_lat: float
    port_lon: float
    anchorage_radius_km: float
    bbox_lat_min: float
    bbox_lon_min: float
    bbox_lat_max: float
    bbox_lon_max: float
    database_path: Path
    history_retention_days: int


def load_settings() -> Settings:
    load_dotenv()
    return Settings(
        aisstream_api_key=os.getenv("AISSTREAM_API_KEY", "").strip(),
        port_name=os.getenv("PORT_NAME", "Dakar · Afrique de l'Ouest"),
        port_lat=float(os.getenv("PORT_LAT", "14.6928")),
        port_lon=float(os.getenv("PORT_LON", "-17.4467")),
        anchorage_radius_km=float(os.getenv("ANCHORAGE_RADIUS_KM", "12")),
        bbox_lat_min=float(os.getenv("BBOX_LAT_MIN", "-40")),
        bbox_lon_min=float(os.getenv("BBOX_LON_MIN", "-30")),
        bbox_lat_max=float(os.getenv("BBOX_LAT_MAX", "40")),
        bbox_lon_max=float(os.getenv("BBOX_LON_MAX", "60")),
        database_path=Path(os.getenv("DATABASE_PATH", "data/ais_monitor.db")),
        history_retention_days=int(os.getenv("HISTORY_RETENTION_DAYS", "30")),
    )
