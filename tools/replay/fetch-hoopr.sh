#!/usr/bin/env bash
# Downloads the hoopR NBA box scores the season replay reads (the same files the app reads), into
# tools/replay/data/hoopr (not committed). Usage: tools/replay/fetch-hoopr.sh [season ...]   default: 2025 2026 2027
set -euo pipefail
cd "$(dirname "$0")"
SEASONS=("${@:-2025 2026 2027}"); SEASONS=(${SEASONS[@]})
rm -rf data/hoopr-src && mkdir -p data
git clone --depth 1 --filter=blob:none --sparse https://github.com/sportsdataverse/hoopR-nba-data.git data/hoopr-src
paths=(); for s in "${SEASONS[@]}"; do paths+=("/nba/player_box/parquet/player_box_${s}.parquet" "/nba/team_box/parquet/team_box_${s}.parquet"); done
git -C data/hoopr-src sparse-checkout set --no-cone "${paths[@]}"
rm -rf data/hoopr && mv data/hoopr-src/nba data/hoopr && rm -rf data/hoopr-src
find data/hoopr -name "*.parquet" -exec ls -la {} \;
