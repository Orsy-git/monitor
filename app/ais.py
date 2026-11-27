import asyncio
import json
import logging
import math
import random
from datetime import datetime, timezone
import websockets

from app.config import Settings
from app.store import AISStore

logger = logging.getLogger(__name__)
AISSTREAM_URL = "wss://stream.aisstream.io/v0/stream"


class AISStreamClient:
    def __init__(self, settings: Settings, store: AISStore) -> None:
        self.settings = settings
        self.store = store
        self.connected = False
        self.last_message: str | None = None

    async def run(self) -> None:
        delay = 1
        while True:
            try:
                async with websockets.connect(
                    AISSTREAM_URL, ping_interval=20, ping_timeout=20, open_timeout=15
                ) as websocket:
                    await websocket.send(json.dumps({
                        "APIKey": self.settings.aisstream_api_key,
                        "BoundingBoxes": [[
                            [self.settings.bbox_lat_min, self.settings.bbox_lon_min],
                            [self.settings.bbox_lat_max, self.settings.bbox_lon_max],
                        ]],
                        "FilterMessageTypes": ["PositionReport", "ShipStaticData"],
                    }))
                    self.connected = True
                    delay = 1
                    logger.info("Connected to AISStream.io")
                    async for raw_message in websocket:
                        self._handle_message(raw_message)
            except asyncio.CancelledError:
                raise
            except (OSError, websockets.WebSocketException, json.JSONDecodeError) as error:
                logger.warning("AISStream connection error: %s", error)
            finally:
                self.connected = False
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)

    def _handle_message(self, raw_message: str) -> None:
        message = json.loads(raw_message)
        metadata = message.get("MetaData") or {}
        body = message.get("Message") or {}
        message_type = message.get("MessageType")
        self.last_message = datetime.now(timezone.utc).isoformat()
        mmsi_value = metadata.get("MMSI") or metadata.get("Mmsi")

        if message_type == "ShipStaticData":
            payload = body.get("ShipStaticData") or {}
            mmsi_value = payload.get("UserID") or mmsi_value
            if mmsi_value is not None:
                self.store.update_static_data(str(mmsi_value), payload)
        elif message_type == "PositionReport":
            payload = body.get("PositionReport") or {}
            mmsi_value = payload.get("UserID") or mmsi_value
            if mmsi_value is not None:
                self.store.update_position(str(mmsi_value), payload)
        if mmsi_value is not None and metadata.get("ShipName"):
            self.store.update_static_data(
                str(mmsi_value), {"Name": metadata.get("ShipName")}
            )


class DemoAISSource:
    """Small, explicitly synthetic feed for trying the dashboard without an API key."""

    def __init__(self, settings: Settings, store: AISStore) -> None:
        self.settings = settings
        self.store = store
        self.connected = True
        self.last_message: str | None = None
        self._seed()

    def _seed(self) -> None:
        examples = [
            ("999001001", "DEMO CARGO DAKAR", 14.30, -18.10, 11.5, 55, "DAKAR", 70),
            ("999001002", "DEMO TANKER ABIDJAN", 5.25, -4.15, 0.8, 270, "ABIDJAN", 80),
            ("999001003", "DEMO FERRY ACCRA", 5.55, -0.15, 17.0, 190, "TEMA", 60),
            ("999001004", "DEMO CONTAINER LOME", 6.05, 1.15, 8.0, 120, "LOME", 70),
            ("999001005", "DEMO TUG DAKAR", 14.70, -17.46, 1.2, 45, "DAKAR", 52),
        ]
        for mmsi, name, lat, lon, sog, cog, destination, vessel_type in examples:
            self.store.update_static_data(
                mmsi, {"Name": name, "Destination": destination, "Type": vessel_type}
            )
            self.store.update_position(mmsi, {
                "Latitude": lat, "Longitude": lon, "Sog": sog, "Cog": cog,
                "TrueHeading": cog,
            })
        self.last_message = datetime.now(timezone.utc).isoformat()

    async def run(self) -> None:
        while True:
            await asyncio.sleep(5)
            self.last_message = datetime.now(timezone.utc).isoformat()
            for vessel in self.store.list_vessels():
                if not vessel["mmsi"].startswith("999001"):
                    continue
                sog = float(vessel["sog"])
                heading = float(vessel.get("cog") or 0)
                distance_km = sog * 1.852 * 5 / 3600
                radians_heading = math.radians(heading)
                latitude = vessel["latitude"] + distance_km * math.cos(radians_heading) / 111
                longitude_scale = max(math.cos(math.radians(vessel["latitude"])), 0.1)
                longitude = vessel["longitude"] + distance_km * math.sin(radians_heading) / (111 * longitude_scale)
                self.store.update_position(vessel["mmsi"], {
                    "Latitude": latitude, "Longitude": longitude,
                    "Sog": max(0, sog + random.uniform(-0.15, 0.15)),
                    "Cog": heading, "TrueHeading": heading,
                })
