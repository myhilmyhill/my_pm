@echo off
cd /d "%~dp0"
echo Starting Petit MIRRY Collection Server (with SQLite Ranking DB) on http://127.0.0.1:8765/ ...
start "" http://127.0.0.1:8765/
python server.py --host 0.0.0.0 --port 8765
