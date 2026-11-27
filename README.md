# HarborWatch AIS

Prototype de supervision maritime et portuaire en temps réel : positions AIS, carte interactive, estimation d’ETA, historique des trajectoires et alertes de ralentissement ou de mouillage.

## Démarrage rapide

Prérequis : Python 3.10+.

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload
```

Ouvrir ensuite [http://127.0.0.1:8000](http://127.0.0.1:8000). Sans clé, l’application utilise un flux synthétique de démonstration, signalé dans l’interface.

## Activer le flux AIS réel

Créer une clé sur AISStream.io, puis renseigner `AISSTREAM_API_KEY` dans `.env`. Le worker serveur s’abonne aux messages `PositionReport` et `ShipStaticData` dans la zone géographique configurée. La clé n’est jamais envoyée au navigateur.

Les paramètres du port de référence, de la bounding box et du stockage SQLite sont configurables dans `.env`. La zone par défaut couvre l’Afrique entière et les eaux voisines, de l’Atlantique à la Méditerranée et à l’océan Indien; Dakar sert de repère indicatif pour l’ETA et la distance, pas de destination universelle.

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `PORT_NAME`, `PORT_LAT`, `PORT_LON` | Port de référence ETA | Dakar, `14.6928`, `-17.4467` |
| `BBOX_LAT_MIN`, `BBOX_LON_MIN`, `BBOX_LAT_MAX`, `BBOX_LON_MAX` | Zone de souscription AIS | `-40, -30, 40, 60` |
| `ANCHORAGE_RADIUS_KM` | Rayon de détection du mouillage | `12` |
| `DATABASE_PATH` | Base SQLite de l’historique | `data/ais_monitor.db` |
| `HISTORY_RETENTION_DAYS` | Rétention de l’historique nettoyée au démarrage | `30` |

## Fonctionnalités

- Globe terrestre Three.js texturé, centré sur l’Afrique et les eaux voisines, avec les positions AIS cliquables; bascule possible vers la carte Leaflet 2D.
- Vue régionale disponible en plein écran avec panneau latéral indépendant pour les informations du navire sélectionné.
- Textures terrestres Solar System Scope, licence CC BY 4.0, créditées dans l’interface.
- Carte Leaflet avec les positions AIS en Afrique et dans les eaux voisines, le cap, Dakar comme repère et la trajectoire récente sélectionnée.
- Jusqu’à 100 navires suivis simultanément; le navire le moins récemment signalé est remplacé lorsqu’un nouveau est détecté.
- Tableau de flotte filtrable par alerte et proximité de Dakar, avec pagination de 20 navires par page.
- ETA indicative calculée sur la distance orthodromique et la moyenne des cinq dernières vitesses; elle n’est pas affichée pour un navire arrêté ou détecté au mouillage.
- Alerte de mouillage à moins de 2,5 nd dans le rayon configuré.
- Alerte de ralentissement lorsque la vitesse lissée passe sous 55 % de la vitesse de croisière observée, hors zone de mouillage.
- API REST (`/api/vessels`, `/api/history/{mmsi}`, `/api/health`) et snapshots WebSocket (`/ws`).

## Tests

```powershell
pip install pytest
pytest
```

Les données de démonstration sont fictives et réparties entre Dakar et le golfe de Guinée. L’ETA est une estimation en ligne droite vers Dakar, sans routage côtier, météo, courants ni contraintes de navigation. Les alertes ne sont pas un système certifié et ne doivent pas être utilisées pour la navigation ou la sécurité maritime.
