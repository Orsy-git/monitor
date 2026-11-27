import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.ais import AISStreamClient, DemoAISSource
from app.analytics import analyze_vessel
from app.config import load_settings
from app.store import AISStore

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)
settings = load_settings()
store: AISStore
source: AISStreamClient | DemoAISSource
worker: asyncio.Task[None]
STATIC_DIR = Path(__file__).parent.parent / "static"


def get_vessels() -> list[dict[str, Any]]:
    analyzed = [
        analyze_vessel(
            vessel,
            store.get_speed_history(vessel["mmsi"]),
            settings.port_lat,
            settings.port_lon,
            settings.anchorage_radius_km,
        )
        for vessel in store.list_vessels()
    ]
    return sorted(analyzed, key=lambda vessel: vessel["distance_to_port_km"])


def get_status() -> dict[str, Any]:
    return {
        "source": "live" if settings.aisstream_api_key else "demo",
        "connected": source.connected,
        "last_message": source.last_message,
        "port_name": settings.port_name,
        "port": {"latitude": settings.port_lat, "longitude": settings.port_lon},
    }


@asynccontextmanager
async def lifespan(_: FastAPI):
    global store, source, worker
    store = AISStore(settings.database_path, settings.history_retention_days)
    source = AISStreamClient(settings, store) if settings.aisstream_api_key else DemoAISSource(settings, store)
    worker = asyncio.create_task(source.run(), name="ais-source")
    try:
        yield
    finally:
        worker.cancel()
        try:
            await worker
        except asyncio.CancelledError:
            pass
        store.close()


app = FastAPI(title="HarborWatch AIS", version="1.0.0", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/vessels")
async def vessels() -> dict[str, Any]:
    return {"vessels": get_vessels(), "status": get_status()}


@app.get("/api/history/{mmsi}")
async def vessel_history(mmsi: str) -> dict[str, Any]:
    if mmsi not in store.vessels:
        raise HTTPException(status_code=404, detail="Vessel not found")
    return {"mmsi": mmsi, "track": store.get_history(mmsi)}


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.websocket("/ws")
async def live_updates(websocket: WebSocket) -> None:
    await websocket.accept()
    try:
        while True:
            await websocket.send_json({
                "type": "snapshot",
                "vessels": get_vessels(),
                "status": get_status(),
            })
            await asyncio.sleep(2)
    except WebSocketDisconnect:
        logger.debug("Dashboard client disconnected")
