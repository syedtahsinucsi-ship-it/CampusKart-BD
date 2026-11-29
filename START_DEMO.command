#!/bin/bash
cd "$(dirname "$0")"
if [ -d "campuskart-bd-simple" ]; then cd "campuskart-bd-simple"; fi
node scripts/start.mjs
read -r -p "Press Enter to close."
