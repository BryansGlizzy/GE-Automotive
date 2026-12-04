#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p osm-data/osrm osm-data/photon

PBF="osm-data/osrm/virginia-latest.osm.pbf"
if [ ! -f "$PBF" ]; then
  echo "Downloading Geofabrik Virginia OSM extract (~300 MB)..."
  curl -L -o "$PBF" "https://download.geofabrik.de/north-america/us/virginia-latest.osm.pbf"
fi

echo "Extracting OSRM car routing graph..."
docker run --rm -t -v "$(pwd)/osm-data/osrm:/data" ghcr.io/project-osrm/osrm-backend:latest \
  osrm-extract -p /opt/car.lua /data/virginia-latest.osm.pbf

echo "Partitioning & customizing OSRM graph..."
docker run --rm -t -v "$(pwd)/osm-data/osrm:/data" ghcr.io/project-osrm/osrm-backend:latest \
  osrm-partition /data/virginia-latest.osrm
docker run --rm -t -v "$(pwd)/osm-data/osrm:/data" ghcr.io/project-osrm/osrm-backend:latest \
  osrm-customize /data/virginia-latest.osrm

echo "✓ Virginia OSRM graph ready! Start with:"
echo "  docker compose -f docker/docker-compose.osm.yml up -d"
