from app.store import AISStore, MAX_TRACKED_VESSELS


def test_store_keeps_only_the_most_recently_seen_vessels(tmp_path):
    store = AISStore(tmp_path / "ais.db", retention_days=30)
    try:
        first_mmsi = "000000001"
        for number in range(MAX_TRACKED_VESSELS + 1):
            mmsi = f"{number + 1:09d}"
            store.update_static_data(mmsi, {"Name": f"Vessel {number}"})
            store.update_position(mmsi, {
                "Latitude": 0,
                "Longitude": 0,
                "Sog": 10,
            })

        tracked = store.list_vessels()
        tracked_mmsi = {vessel["mmsi"] for vessel in tracked}

        assert len(tracked) == MAX_TRACKED_VESSELS
        assert first_mmsi not in tracked_mmsi
        assert "000000101" in tracked_mmsi
        assert first_mmsi not in store.speed_history
        assert first_mmsi not in store.track_history
        assert len(store.static_data) <= MAX_TRACKED_VESSELS
    finally:
        store.close()
