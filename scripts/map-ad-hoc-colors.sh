#!/usr/bin/env bash
#
# Map remaining ad-hoc Tailwind color utilities to design tokens.
# Idempotent: re-runs safely. Restricted to non-test .ts/.tsx files
# under apps/web/src. Run from repo root.
#
# Mapping rules (variant prefix `hover:` / `focus:` / `active:` etc. preserved):
#
#   bg-red-{50,100}                → bg-danger-bg
#   bg-red-{200,...,700}           → bg-danger
#   bg-red-{800,900}               → bg-danger-strong
#   text-red-*                     → text-danger (800/900 → text-danger-strong)
#   border-red-{50..300}           → border-danger-border
#   border-red-{400..900}          → border-danger
#   ring-red-{50..300}             → ring-danger-border
#   ring-red-{400..900}            → ring-danger
#
# Same shape for: emerald → success, amber → amber, blue/cyan/indigo → info,
# orange → amber (semantic adjacency), zinc/gray → neutral.
# Eliminates: purple, pink, rose, violet (no brand role).
# Manual review needed for: yellow (chart vs warning?), teal (?).

set -euo pipefail

FILES=$(find apps/web/src -type f \( -name "*.tsx" -o -name "*.ts" \) -not -name "*.test.*" -not -name "*.spec.*")

run() {
  local prog="$1"
  while IFS= read -r f; do
    [[ -n "$f" ]] || continue
    perl -i -pe "$prog" "$f"
  done <<< "$FILES"
}

# Variant prefix `(hover:|focus:|active:|disabled:|peer-hover:|peer-focus:|group-hover:|lg:|md:|sm:|dark:)*` — accept any number.
VAR='(?:(?:[a-z0-9-]+:)*)'

map_palette() {
  local raw="$1"        # red / emerald / amber / ...
  local tok="$2"        # danger / success / amber / info / neutral

  # bg
  run "s/(${VAR})bg-${raw}-(?:50|100)\b/\${1}bg-${tok}-bg/g"
  run "s/(${VAR})bg-${raw}-(?:200|300|400|500|600|700)\b/\${1}bg-${tok}/g"
  run "s/(${VAR})bg-${raw}-(?:800|900|950)\b/\${1}bg-${tok}-strong/g"

  # text
  run "s/(${VAR})text-${raw}-(?:50|100|200|300|400|500|600|700)\b/\${1}text-${tok}/g"
  run "s/(${VAR})text-${raw}-(?:800|900|950)\b/\${1}text-${tok}-strong/g"

  # border (50..300 = soft border, 400+ = main)
  run "s/(${VAR})border-${raw}-(?:50|100|200|300)\b/\${1}border-${tok}-border/g"
  run "s/(${VAR})border-${raw}-(?:400|500|600|700|800|900|950)\b/\${1}border-${tok}/g"

  # ring (50..300 = soft, 400+ = main)
  run "s/(${VAR})ring-${raw}-(?:50|100|200|300)\b/\${1}ring-${tok}-border/g"
  run "s/(${VAR})ring-${raw}-(?:400|500|600|700|800|900|950)\b/\${1}ring-${tok}/g"

  # fill, stroke, decoration, accent, caret, divide, from, to, via, outline
  for prefix in fill stroke decoration accent caret divide from to via outline placeholder shadow; do
    run "s/(${VAR})${prefix}-${raw}-(?:50|100|200|300|400|500|600|700|800|900|950)\b/\${1}${prefix}-${tok}/g"
  done
}

# Semantic mappings
map_palette red       danger
map_palette emerald   success
map_palette blue      info
map_palette cyan      info
map_palette indigo    info
map_palette orange    amber
map_palette zinc      neutral
map_palette gray      neutral

# Note: amber → amber (already correct token name).
# But shades 800/900 don't exist as -strong yet for amber via this script;
# we keep amber as-is here. Manual review for any non-50/100/700 amber hits.

# Tokens that simply don't have a brand role — eliminate them by routing
# through a safe neutral (purple/pink/rose/violet/teal/yellow are accents
# we don't keep). For now route to neutral; manual review may upgrade some.
map_palette purple    neutral
map_palette pink      danger
map_palette rose      danger
map_palette violet    info
map_palette teal      info
map_palette yellow    amber

echo "Done."
