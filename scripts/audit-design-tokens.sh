#!/usr/bin/env bash
#
# Design-token audit for hr-portal web. Flags use of raw Tailwind color
# palettes that should be replaced by the design tokens defined in
# `apps/web/src/index.css`. Run after every screen migration MR.
#
# Usage:
#   ./scripts/audit-design-tokens.sh             # full report
#   ./scripts/audit-design-tokens.sh --strict    # exit non-zero on any hit
#
# The check is grep-based, not AST-based. False positives are possible in
# strings/comments — eyeball before committing fixes.

set -euo pipefail

ROOT="apps/web/src"
STRICT=false
[[ "${1:-}" == "--strict" ]] && STRICT=true

# Palettes that must not appear in screens or components.
# Tailwind utilities use the form `text-<palette>-<shade>`, `bg-...`, `border-...`, `ring-...`, `fill-...`, `stroke-...`, `from-...`, `to-...`, `via-...`, `divide-...`, `outline-...`, `decoration-...`, `accent-...`, `caret-...`, `shadow-...`.
PROHIBITED_PALETTES=(slate emerald red amber blue cyan purple orange indigo pink rose violet fuchsia teal sky lime yellow stone zinc gray)

UTIL_PREFIXES='(text|bg|border|ring|fill|stroke|from|to|via|divide|outline|decoration|accent|caret|shadow|placeholder)'

total_hits=0

for palette in "${PROHIBITED_PALETTES[@]}"; do
  pattern="${UTIL_PREFIXES}-${palette}-[0-9]+"
  count=$({ grep -rE "$pattern" "$ROOT" --include='*.tsx' --include='*.ts' --include='*.css' 2>/dev/null || true; } | wc -l | tr -d ' ')
  if [[ "$count" -gt 0 ]]; then
    printf "  %-12s %5s hits\n" "$palette" "$count"
    total_hits=$((total_hits + count))
  fi
done

echo ""
echo "Total disallowed-palette utilities: $total_hits"

if [[ "$STRICT" == true && "$total_hits" -gt 0 ]]; then
  echo ""
  echo "FAIL: strict mode — disallowed Tailwind palettes still present."
  echo "See apps/web/src/index.css for the migration mapping."
  exit 1
fi
