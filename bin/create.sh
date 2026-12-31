#!/usr/bin/env bash
set -euo pipefail

# ─── Resolve template directory (sibling of this script's parent) ────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# ─── Colors ──────────────────────────────────────────────────────────────────
bold="\033[1m"
green="\033[0;32m"
cyan="\033[0;36m"
red="\033[0;31m"
reset="\033[0m"

# ─── Usage ───────────────────────────────────────────────────────────────────
usage() {
  echo -e "${bold}Usage:${reset} turbotemplate <project-name | .> [options]"
  echo ""
  echo "  turbotemplate my-app                   Create a lean project in ./my-app"
  echo "  turbotemplate my-app --with-mcp        Include the canonical MCP server and CLI"
  echo "  turbotemplate my-app --with-assistant  Include the in-app context-aware assistant"
  echo "  turbotemplate my-app --all             Include both MCP/CLI and in-app assistant"
  echo "  turbotemplate .                        Scaffold into the current directory"
  echo ""
  exit 1
}

# ─── Parse args ──────────────────────────────────────────────────────────────
PROJECT_ARG=""
WITH_MCP="false"
WITH_ASSISTANT="false"

while [ $# -gt 0 ]; do
  case "$1" in
    --with-mcp)
      WITH_MCP="true"
      shift
      ;;
    --with-assistant)
      WITH_ASSISTANT="true"
      shift
      ;;
    --all)
      WITH_MCP="true"
      WITH_ASSISTANT="true"
      shift
      ;;
    -h|--help)
      usage
      ;;
    -*)
      echo -e "${red}Error:${reset} Unknown option '$1'."
      usage
      ;;
    *)
      if [ -n "$PROJECT_ARG" ]; then
        echo -e "${red}Error:${reset} Unexpected argument '$1'."
        usage
      fi
      PROJECT_ARG="$1"
      shift
      ;;
  esac
done

if [ -z "$PROJECT_ARG" ]; then
  usage
fi

# ─── Determine target directory and project name ─────────────────────────────
if [ "$PROJECT_ARG" = "." ]; then
  TARGET_DIR="$(pwd)"
  PROJECT_NAME="$(basename "$TARGET_DIR")"
else
  PROJECT_NAME="$PROJECT_ARG"
  TARGET_DIR="$(pwd)/$PROJECT_NAME"
fi

# Guard: don't scaffold into the template repo itself
REAL_TARGET="$(cd "$TARGET_DIR" 2>/dev/null && pwd -P || echo "$TARGET_DIR")"
REAL_TEMPLATE="$(cd "$TEMPLATE_DIR" && pwd -P)"
if [ "$REAL_TARGET" = "$REAL_TEMPLATE" ]; then
  echo -e "${red}Error:${reset} You are inside the turbotemplate repo itself. Run this from a different directory."
  exit 1
fi

# Guard: target directory already exists (only when not using ".")
if [ "$PROJECT_ARG" != "." ] && [ -d "$TARGET_DIR" ]; then
  echo -e "${red}Error:${reset} Directory '${TARGET_DIR}' already exists."
  exit 1
fi

# Validate project name (basic check for valid npm package name characters)
if ! [[ "$PROJECT_NAME" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo -e "${red}Error:${reset} Invalid project name '${PROJECT_NAME}'. Use only alphanumeric characters, hyphens, dots, or underscores."
  exit 1
fi

echo -e "${cyan}Creating project ${bold}${PROJECT_NAME}${reset}${cyan} in ${TARGET_DIR}...${reset}"
echo -e "  Optional features: mcp=${bold}${WITH_MCP}${reset}, assistant=${bold}${WITH_ASSISTANT}${reset}"
echo ""

# ─── Stage, rename, and prune before writing to target ──────────────────────
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT

echo -e "  ${bold}Copying${reset} template files..."

rsync -a \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='.next' \
  --exclude='.turbo' \
  --exclude='.vercel' \
  --exclude='dist' \
  --exclude='/bin' \
  --exclude='packages/i18n/src/check-template.ts' \
  --include='.env.example' \
  --exclude='.env*' \
  --exclude='.clerk' \
  --exclude='coverage' \
  "$TEMPLATE_DIR/" "$STAGE_DIR/"

# ─── Replace "turbotemplate" → project name in all text files ────────────────
echo -e "  ${bold}Renaming${reset} turbotemplate → ${PROJECT_NAME} in all files..."

find "$STAGE_DIR" -type f \
  ! -path '*/.git/*' \
  ! -path '*/node_modules/*' \
  ! -name '*.ico' \
  ! -name '*.png' \
  ! -name '*.jpg' \
  ! -name '*.jpeg' \
  ! -name '*.gif' \
  ! -name '*.webp' \
  ! -name '*.woff' \
  ! -name '*.woff2' \
  ! -name '*.ttf' \
  ! -name '*.eot' \
  -print0 | while IFS= read -r -d '' file; do
    if grep -q 'turbotemplate' "$file" 2>/dev/null; then
      if [[ "$OSTYPE" == "darwin"* ]]; then
        sed -i '' "s/turbotemplate/${PROJECT_NAME}/g" "$file"
      else
        sed -i "s/turbotemplate/${PROJECT_NAME}/g" "$file"
      fi
    fi
  done

# ─── Rename files/directories containing "turbotemplate" ────────────────────
echo -e "  ${bold}Renaming${reset} files with turbotemplate in their name..."

find "$STAGE_DIR" -depth -name '*turbotemplate*' | while IFS= read -r filepath; do
  dir="$(dirname "$filepath")"
  base="$(basename "$filepath")"
  new_base="${base//turbotemplate/$PROJECT_NAME}"
  mv "$filepath" "$dir/$new_base"
done

# ─── Configure optional features in staging directory ───────────────────────
echo -e "  ${bold}Configuring${reset} optional features..."
bun "$TEMPLATE_DIR/bin/configure-features.ts" \
  --target "$STAGE_DIR" \
  --project "$PROJECT_NAME" \
  --mcp "$WITH_MCP" \
  --assistant "$WITH_ASSISTANT"

# ─── Copy finalized template files into target directory ────────────────────
mkdir -p "$TARGET_DIR"
rsync -a "$STAGE_DIR/" "$TARGET_DIR/"

# ─── Initialize git repo (only if not already one) ──────────────────────────
if [ -d "$TARGET_DIR/.git" ]; then
  echo -e "  ${bold}Git${reset} repo already exists, skipping init."
else
  echo -e "  ${bold}Initializing${reset} git repository..."
  git -C "$TARGET_DIR" init --quiet
fi

# ─── Install dependencies ───────────────────────────────────────────────────
echo -e "  ${bold}Installing${reset} dependencies with bun..."
(cd "$TARGET_DIR" && bun install)

# ─── Normalize formatting and import order on generated files only ──────────
echo -e "  ${bold}Formatting${reset} generated files..."
BIOME_BIN="$TARGET_DIR/node_modules/.bin/biome"
if [ -x "$BIOME_BIN" ]; then
  for stage_pkg in "$STAGE_DIR"/apps/* "$STAGE_DIR"/packages/*; do
    [ -f "$stage_pkg/biome.json" ] || continue
    rel_pkg="${stage_pkg#"$STAGE_DIR"/}"
    if [ "$rel_pkg" = "packages/ui" ]; then
      (cd "$stage_pkg" && "$BIOME_BIN" check --write src >/dev/null)
    else
      (cd "$stage_pkg" && "$BIOME_BIN" check --write >/dev/null)
    fi
    rsync -a --checksum "$stage_pkg/" "$TARGET_DIR/$rel_pkg/"
  done
fi

# ─── Done ────────────────────────────────────────────────────────────────────
echo ""
echo -e "${green}${bold}✔ Project '${PROJECT_NAME}' is ready!${reset}"
echo ""
echo -e "  ${cyan}cd ${TARGET_DIR}${reset}"
echo -e "  ${cyan}bun run dev${reset}"
echo ""
