#!/usr/bin/env bash
set -euo pipefail

# ---------------------------------------------------------------------------
# build-deb.sh — package dagsocial-node as a .deb for the build machine's
# architecture, as `dpkg --print-architecture` names it
# (NODE_INTERFACE → "The Linux packages are built for x64 and for arm64,
# each on a machine of its own architecture.").
#
# Requires: node (>=24), pnpm, dpkg-deb, dpkg-shlibdeps (package dpkg-dev)
# Output:   dagsocial-node_<version>_<arch>.deb in the repo root
# ---------------------------------------------------------------------------

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

VERSION=$(node -p "require('./package.json').version")
ARCH=$(dpkg --print-architecture)
PKG="dagsocial-node"
DEB="${PKG}_${VERSION}_${ARCH}.deb"
STAGING=$(mktemp -d)
APP_DIR="$STAGING/opt/dagsocial"

echo "==> Building $DEB"

# ---------------------------------------------------------------------------
# 1. Build all workspace packages
# ---------------------------------------------------------------------------
echo "==> Building workspace packages..."
pnpm build

# ---------------------------------------------------------------------------
# 2. Create staging directory tree
# ---------------------------------------------------------------------------
echo "==> Assembling staging tree in $STAGING"
mkdir -p "$APP_DIR"
mkdir -p "$STAGING/etc/dagsocial"
mkdir -p "$STAGING/usr/bin"
mkdir -p "$STAGING/usr/lib/systemd/system"
mkdir -p "$STAGING/DEBIAN"

# ---------------------------------------------------------------------------
# 3. Bundle the node, miner-consolidate and faucet into $APP_DIR
#    (NODE_INTERFACE → "The packages carry the node as one bundle, beside
#    the native modules it loads."). The script refuses a missing dist
#    itself, so no second check runs here.
# ---------------------------------------------------------------------------
node "$REPO_ROOT/scripts/bundle-node.mjs" --out "$APP_DIR" --faucet

# ---------------------------------------------------------------------------
# 4. Systemd units
# ---------------------------------------------------------------------------
cp "$REPO_ROOT/packages/node/scripts/dagsocial-node.service" \
   "$STAGING/usr/lib/systemd/system/dagsocial-node.service"
cp "$REPO_ROOT/tools/faucet/scripts/dagsocial-faucet.service" \
   "$STAGING/usr/lib/systemd/system/dagsocial-faucet.service"
# `packages/node/scripts/dagsocial-miner.service` is the reference miner
# unit an operator copies in and fills (NODE_INTERFACE → The packaged node
# → "File modes are the operator's"); the .deb does not ship it.

# ---------------------------------------------------------------------------
# 4a. The access-point tool wrapper
#     NODE_INTERFACE → The access-point tool → "The tool is opt-in":
#     /usr/bin/dagsocial-access-point runs dist/access-point.js on the
#     system's Node. The package's install and upgrade never run it.
# ---------------------------------------------------------------------------
cat > "$STAGING/usr/bin/dagsocial-access-point" <<'APEOF'
#!/bin/sh
exec /usr/bin/node /opt/dagsocial/dist/access-point.js "$@"
APEOF
chmod 755 "$STAGING/usr/bin/dagsocial-access-point"

# ---------------------------------------------------------------------------
# 5. Default environment file
# ---------------------------------------------------------------------------
# The env files ship at the build's default mode (NODE_INTERFACE → The packaged node).
cat > "$STAGING/etc/dagsocial/node.env" <<'ENVEOF'
# DAGsocial node environment — edit after install
NODE_ROLE=server
MINING_SECRET=
PORT=3000
ADMIN_PORT=3001
ADMIN_BIND_ADDRESS=127.0.0.1
DB_PATH=/var/lib/dagsocial/dagsocial.db
# NETWORK_TYPE selects the consensus profile: mainnet, testnet or devnet. An
# unrecognised value stops the node at startup.
NETWORK_TYPE=testnet
LISTEN_ADDRS=/ip4/0.0.0.0/tcp/9733
# MESH_ROLE makes the node a mesh node — "public" or "private" (NODE_INTERFACE
# → Configuration). A fresh install runs no mesh; uncomment to opt in.
#MESH_ROLE=public
# Comma-separated mesh listen multiaddrs; a public node's must hold a
# /webrtc-direct address.
#MESH_LISTEN=/ip4/0.0.0.0/udp/9734/webrtc-direct
# Comma-separated multiaddrs a public node announces in place of its listen
# addresses.
#MESH_ANNOUNCE=
# A public node's STUN server, <ip>:<port> or off; unset, the IP of the first
# WebRTC-direct listen address on the default STUN port.
#MESH_STUN=
# A private node's ICE servers, comma-separated stun:<ip>:<port>.
#MESH_STUN_SERVERS=
# A public node's opt-in secure WebSocket, <ip>:<port>; requires
# MESH_ACME_DIRECTORY (NODE_INTERFACE → Configuration).
#MESH_WSS=
# The ACME directory URL the IP certificate is obtained from.
#MESH_ACME_DIRECTORY=
# The port the node answers the http-01 challenge on — default 80.
#MESH_ACME_CHALLENGE_PORT=80
# Links the mesh node to the public FIPS mesh — "on" or "off", refused
# without MESH_ROLE (NODE_INTERFACE → Configuration).
#FIPS_PUBLIC=off
# Comma-separated <npub>@<host>[:<port>] replacing the built-in FIPS public
# peer list; port defaults to 2121 (NODE_INTERFACE → Configuration).
#FIPS_PUBLIC_PEERS=
# <ip>:<port> or [<ip6>]:<port> the node accepts public FIPS links on; unset,
# it links with no address it did not dial (NODE_INTERFACE → Configuration).
#FIPS_UDP_LISTEN=0.0.0.0:2121
# Makes the mesh node an IPv6 host at its mesh address — "on" or "off",
# refused without MESH_ROLE and off Linux (NODE_INTERFACE → Configuration).
# A UDP listen on 9734 is refused while it is on; a host firewall that drops
# input by default admits UDP 9734 in on notis0 (NODE_INTERFACE → The
# packaged node).
#FIPS_IPV6=off
# The web client's index.html; set, GET /shell/:id answers that shell with a
# post's preview tags.
#WEB_SHELL_PATH=/var/www/notis.fun/web/index.html
ENVEOF

cat > "$STAGING/etc/dagsocial/faucet.env" <<'ENVEOF'
# Notis faucet environment — edit after install, then:
#   systemctl enable --now dagsocial-faucet
#
# The faucet holds an ordinary Ed25519 owner key and does what any member can
# do. No consensus rule names it.

# The node's API base, e.g. https://notis.fun/testnet/api
NODE_URL=http://127.0.0.1:3000
# Decides the invite bond range the service will accept at startup.
# Must match the node's NETWORK_TYPE.
NETWORK_TYPE=testnet

# The PKCS8 DER secret, hex-encoded, mode 0600. NOT SHIPPED — copy it here
# after install. The service refuses to start if the key does not derive
# FAUCET_PUBLIC_KEY below.
FAUCET_KEY_PATH=/etc/dagsocial/faucet.key
# The identity the key must derive, 64 lowercase hex. Stated rather than
# derived so it can be checked.
FAUCET_PUBLIC_KEY=

# The invite bond, and therefore the karma grant — they are equal. Must sit
# inside the network's [inviteBondMin, inviteBondMax].
FAUCET_BOND_AMOUNT=1000
# Credits per /faucet/credits call, in base units (1 credit = 10^8).
FAUCET_CREDIT_AMOUNT=10000000000

# Beside the node's 3000, not colliding with it.
PORT=3100
# Requests per address per hour, per endpoint. An IPv6 caller is keyed by its /64.
RATE_LIMIT_PER_HOUR=5
ENVEOF

# ---------------------------------------------------------------------------
# 6. DEBIAN control files
# ---------------------------------------------------------------------------

# conffiles — dpkg preserves user edits to these on upgrade
cat > "$STAGING/DEBIAN/conffiles" <<'CONFFILES'
/etc/dagsocial/node.env
/etc/dagsocial/faucet.env
CONFFILES

# The shared libraries the native modules under $APP_DIR/node_modules link
# at the versions they were built against — the Depends line below lists
# them, so dpkg refuses to install on a host whose glibc or libstdc++ is
# older (NODE_INTERFACE → The packaged node). Musl-linked *.node files link
# no glibc; dpkg-shlibdeps rejects them, so they are left out.
if ! command -v dpkg-shlibdeps >/dev/null 2>&1; then
  echo "dpkg-shlibdeps is not on PATH (package: dpkg-dev)" >&2
  exit 1
fi
SHLIBS_WORK=$(mktemp -d)
mkdir -p "$SHLIBS_WORK/debian"
cat > "$SHLIBS_WORK/debian/control" <<'CTLEOF'
Source: x

Package: x
Architecture: any
CTLEOF
SHLIBS_NODES=()
while IFS= read -r -d '' f; do
  case "$f" in *musl*) continue;; esac
  SHLIBS_NODES+=("$f")
done < <(find "$APP_DIR/node_modules" -type f -name '*.node' -print0)
if [ ${#SHLIBS_NODES[@]} -eq 0 ]; then
  echo "build-deb: no non-musl *.node file under $APP_DIR/node_modules — dpkg-shlibdeps has nothing to read" >&2
  rm -rf "$SHLIBS_WORK"
  exit 1
fi
SHLIBS=$( (cd "$SHLIBS_WORK" && dpkg-shlibdeps -O "${SHLIBS_NODES[@]}") \
  | sed -n 's/^shlibs:Depends=//p' )
rm -rf "$SHLIBS_WORK"
if [ -z "$SHLIBS" ]; then
  echo "build-deb: dpkg-shlibdeps produced no shlibs:Depends line for ${SHLIBS_NODES[*]}" >&2
  exit 1
fi

# control
cat > "$STAGING/DEBIAN/control" <<EOF
Package: $PKG
Version: $VERSION
Section: net
Priority: optional
Architecture: ${ARCH}
Depends: nodejs (>= 24), socat, iproute2, systemd, $SHLIBS
Suggests: iw, network-manager, dnsmasq-base, nftables
Maintainer: DAGsocial
Description: DAGsocial node — decentralized notice board
 DAGsocial is a decentralized notice board with an author-owned content DAG
 and a UTXO-based karma/credit ledger. This package provides the node
 daemon (Express API, libp2p networking, SQLite store, AVL+ state proofs)
 and the faucet service, which holds an ordinary owner key and invites.
EOF

# postinst
cat > "$STAGING/DEBIAN/postinst" <<'POSTINST'
#!/bin/bash
set -e

# Create data directory
mkdir -p /var/lib/dagsocial
# The store is root's (NODE_INTERFACE → The packaged node).
chown -R root:root /var/lib/dagsocial

# Enable and start the service if this is an install (not upgrade)
if [ "$1" = "configure" ] && [ -z "${2:-}" ]; then
  systemctl daemon-reload
  systemctl enable dagsocial-node
  systemctl start dagsocial-node || true
  echo "dagsocial-node installed and started."
  echo "Edit /etc/dagsocial/node.env to configure, then: systemctl restart dagsocial-node"
  # The faucet is installed but not started: it needs a secret key this package
  # does not ship, and a service restarting against a missing key says nothing
  # useful in the journal.
  echo "The faucet is installed and stopped. Copy its key to"
  echo "/etc/dagsocial/faucet.key (mode 0600), fill in /etc/dagsocial/faucet.env,"
  echo "then: systemctl enable --now dagsocial-faucet"
elif [ "$1" = "configure" ] && [ -n "${2:-}" ]; then
  # Upgrade — restart the service to pick up the new binary
  systemctl daemon-reload
  systemctl try-restart dagsocial-node || true
  systemctl try-restart dagsocial-faucet || true
  echo "dagsocial-node upgraded and restarted."
fi

exit 0
POSTINST
chmod 755 "$STAGING/DEBIAN/postinst"

# prerm
cat > "$STAGING/DEBIAN/prerm" <<'PRERM'
#!/bin/bash
set -e
if [ "$1" = "remove" ] || [ "$1" = "purge" ]; then
  systemctl stop dagsocial-faucet 2>/dev/null || true
  systemctl disable dagsocial-faucet 2>/dev/null || true
  systemctl stop dagsocial-node 2>/dev/null || true
  systemctl disable dagsocial-node 2>/dev/null || true
fi
exit 0
PRERM
chmod 755 "$STAGING/DEBIAN/prerm"

# ---------------------------------------------------------------------------
# 7. Build the .deb
# ---------------------------------------------------------------------------
echo "==> Building .deb package..."
dpkg-deb --root-owner-group --build "$STAGING" "$REPO_ROOT/$DEB"

# ---------------------------------------------------------------------------
# 8. Cleanup
# ---------------------------------------------------------------------------
rm -rf "$STAGING"

echo "==> Done: $DEB"
du -h "$REPO_ROOT/$DEB"
