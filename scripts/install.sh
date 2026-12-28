#!/bin/sh
# ReelShelf one-line installer for macOS.
#   curl -fsSL https://raw.githubusercontent.com/navneet10garg/reelshelf/main/scripts/install.sh | sh
# Free mode (no AI subscription):
#   curl -fsSL https://raw.githubusercontent.com/navneet10garg/reelshelf/main/scripts/install.sh | sh -s -- --free
# Safe to run again: it updates the copy in ~/reelshelf and skips anything already installed.
set -eu

REPO="${REELSHELF_REPO:-https://github.com/navneet10garg/reelshelf.git}"  # a fork: REELSHELF_REPO=https://github.com/you/reelshelf.git
DIR="${REELSHELF_DIR:-$HOME/reelshelf}"
PORT="${PORT:-4747}"
FREE=""
for a in "$@"; do [ "$a" = "--free" ] && FREE="--free"; done

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

[ "$(uname)" = "Darwin" ] || { echo "This installer is for Mac. On Linux, follow the README."; exit 1; }

if ! have brew; then
  say "First, install Homebrew (the Mac's free app installer)"
  echo "Copy this line into Terminal, press Return, and type your Mac password when asked:"
  echo
  echo '  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
  echo
  echo "When it finishes, run the ReelShelf install line again."
  exit 1
fi

say "Installing Node.js and Git if needed"
have node || brew install node
have git || brew install git

say "Getting ReelShelf into $DIR"
# A git copy updates with git. Otherwise use the latest release file (its downloads are counted on GitHub);
# unpacking over an existing copy updates the code and keeps your library (data/, media/).
TARBALL="${REPO%.git}/releases/latest/download/reelshelf.tar.gz"
TMP="$(mktemp -t reelshelf).tar.gz"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull --ff-only
elif curl -fsSL "$TARBALL" -o "$TMP" 2>/dev/null; then
  mkdir -p "$DIR" && tar -xzf "$TMP" -C "$DIR" --strip-components=1
elif git ls-remote "$REPO" >/dev/null 2>&1; then
  git clone --depth 1 "$REPO" "$DIR"
else
  echo "Could not reach $REPO. Check your internet connection. If you're installing a fork, set REELSHELF_REPO to its address."
  exit 1
fi
rm -f "$TMP"
cd "$DIR"

# Without Claude Code there is only one way to run: free mode.
if [ -z "$FREE" ] && ! have claude; then
  echo "Claude Code is not installed, so ReelShelf will use free models on this Mac."
  FREE="--free"
fi

say "Installing the tools ReelShelf uses (this takes a while the first time)"
sh scripts/setup.sh $FREE

say "Adding a ReelShelf launcher to your Desktop"
LAUNCHER="$HOME/Desktop/ReelShelf.command"
cat > "$LAUNCHER" <<EOF
#!/bin/sh
# Double-click to start ReelShelf. Close this window to stop it.
cd "$DIR"
(sleep 2; open "http://127.0.0.1:$PORT") &
PORT=$PORT npm start
EOF
chmod +x "$LAUNCHER"

say "Done"
echo "Double-click ReelShelf on your Desktop whenever you want to use it."
echo "Starting it now…"
(sleep 2; open "http://127.0.0.1:$PORT") &
PORT=$PORT exec npm start
