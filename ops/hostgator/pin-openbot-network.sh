#!/usr/bin/env bash
set -euo pipefail

source_dir=/opt/digibusca/ops/hostgator
instance_dir=/opt/openbot-docker/instances
manager="$instance_dir/openbot-instance"
backup=/etc/digibusca/hostgator/openbot-instance.before-static-addresses

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root." >&2
  exit 1
fi

if [ "$(docker network inspect openbot --format '{{.Driver}}|{{(index .IPAM.Config 0).Subnet}}' 2>/dev/null || true)" != "bridge|172.30.0.0/16" ]; then
  echo "The OpenBot bridge must be the expected 172.30.0.0/16 network." >&2
  exit 1
fi

if [ ! -f "$source_dir/openbot-ops.network.compose.yaml" ]; then
  echo "Required OpenBot Ops network override is missing." >&2
  exit 1
fi

python3 - "$manager" "$backup" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
backup = Path(sys.argv[2])
source = path.read_text()
ops_marker = 'files+=(--file "$HERE/digibot-ops.network.compose.yaml")'
retired_whatsapp_blocks = (
    '  elif [ "$name" = "digibot-whatsapp" ]; then\n'
    '    files+=(--file "$HERE/digibot-whatsapp.network.compose.yaml")\n',
    '  if [ "$name" = "digibot-whatsapp" ]; then\n'
    '    files+=(--file "$HERE/digibot-whatsapp.network.compose.yaml")\n'
    '  fi\n',
    '  elif [ "$name" = "digibot-whatsapp" ]; then\n'
    '    files+=(--file "$HERE/digibot-whatsapp.compose.yaml")\n',
    '  if [ "$name" = "digibot-whatsapp" ]; then\n'
    '    files+=(--file "$HERE/digibot-whatsapp.compose.yaml")\n'
    '  fi\n',
)
if any(source.count(block) > 1 for block in retired_whatsapp_blocks):
    raise SystemExit("Multiple retired WhatsApp selectors found; inspect the manager before changing it.")

needle = '  local files=(--file "$COMPOSE")\n'
if source.count(needle) != 1:
    raise SystemExit("Could not safely locate the OpenBot Compose selector; no manager changes were made.")

updated = source
for block in retired_whatsapp_blocks:
    updated = updated.replace(block, '', 1)
if ops_marker not in updated:
    updated = updated.replace(
        needle,
        needle +
        '  if [ "$name" = "digibot-ops" ]; then\n'
        '    files+=(--file "$HERE/digibot-ops.network.compose.yaml")\n'
        '  fi\n',
        1,
    )
if updated == source:
    raise SystemExit(0)

if not backup.exists():
    backup.parent.mkdir(parents=True, exist_ok=True)
    backup.write_bytes(path.read_bytes())
    backup.chmod(0o600)

path.write_text(updated)
path.chmod(0o755)
PY

install -m 0644 "$source_dir/openbot-ops.network.compose.yaml" "$instance_dir/digibot-ops.network.compose.yaml"

bash -n "$manager"
echo "Pinned OpenBot Ops to 172.30.0.2 and removed retired WhatsApp Compose selectors."
