from app.analytics import analyze_vessel, haversine_km


def test_haversine_returns_reasonable_port_distance():
    distance = haversine_km(43.2965, 5.3698, 43.20, 5.25)
    assert 10 < distance < 20


def test_vessel_in_port_approach_at_low_speed_is_flagged():
    vessel = {"mmsi": "123456789", "latitude": 43.20, "longitude": 5.25, "sog": 1.0}
    result = analyze_vessel(vessel, [1.0, 1.2, 0.8], 43.20, 5.25, 12)

    assert result["alerts"][0]["type"] == "anchorage"
    assert result["eta"] is None
    assert result["smoothed_sog"] == 1.0


def test_slowdown_is_flagged_outside_anchorage_radius():
    vessel = {"mmsi": "123456789", "latitude": 43.60, "longitude": 5.25, "sog": 2.0}
    samples = [12.0] * 8 + [2.0] * 5
    result = analyze_vessel(vessel, samples, 43.20, 5.25, 12)

    assert any(alert["type"] == "slowdown" for alert in result["alerts"])


def test_eta_is_unavailable_when_vessel_is_stopped():
    vessel = {"mmsi": "123456789", "latitude": 43.40, "longitude": 5.25, "sog": 0.0}
    result = analyze_vessel(vessel, [0.0, 0.0], 43.20, 5.25, 12)

    assert result["eta"] is None


def test_eta_is_available_for_a_moving_vessel():
    vessel = {"mmsi": "123456789", "latitude": 43.40, "longitude": 5.25, "sog": 10.0}
    result = analyze_vessel(vessel, [10.0, 10.0, 10.0], 43.20, 5.25, 12)

    assert result["eta"] is not None
