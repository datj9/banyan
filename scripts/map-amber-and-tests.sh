#!/usr/bin/env bash
#
# Second pass: map remaining amber-<shade> utilities in production code,
# and update test selectors to match the new tokenized class names.
#
# Run after scripts/map-ad-hoc-colors.sh.

set -euo pipefail

# Production files (non-test)
FILES=$(find apps/web/src -type f \( -name "*.tsx" -o -name "*.ts" \) -not -name "*.test.*" -not -name "*.spec.*")

apply() {
  while IFS= read -r f; do
    [[ -n "$f" ]] || continue
    perl -i -pe "$1" "$f"
  done <<< "$FILES"
}

VAR='(?:(?:[a-z0-9-]+:)*)'

# amber → amber semantic tokens
apply "s/(${VAR})bg-amber-(?:50|100)\b/\${1}bg-amber-bg/g"
apply "s/(${VAR})bg-amber-(?:200|300|400|500|600|700)\b/\${1}bg-amber/g"
apply "s/(${VAR})bg-amber-(?:800|900|950)\b/\${1}bg-amber-strong/g"
apply "s/(${VAR})text-amber-(?:50|100|200|300|400|500|600|700)\b/\${1}text-amber/g"
apply "s/(${VAR})text-amber-(?:800|900|950)\b/\${1}text-amber-strong/g"
apply "s/(${VAR})border-amber-(?:50|100|200|300)\b/\${1}border-amber-border/g"
apply "s/(${VAR})border-amber-(?:400|500|600|700|800|900|950)\b/\${1}border-amber/g"
apply "s/(${VAR})ring-amber-(?:50|100|200|300)\b/\${1}ring-amber-border/g"
apply "s/(${VAR})ring-amber-(?:400|500|600|700|800|900|950)\b/\${1}ring-amber/g"
for prefix in fill stroke decoration accent caret divide from to via outline placeholder shadow; do
  apply "s/(${VAR})${prefix}-amber-(?:50|100|200|300|400|500|600|700|800|900|950)\b/\${1}${prefix}-amber/g"
done

echo "Production amber done."

# ─── Test files: update className selectors to match new tokenized names ───
TEST_FILES=$(find apps/web/src -type f \( -name "*.test.tsx" -o -name "*.test.ts" -o -name "*.spec.tsx" -o -name "*.spec.ts" \))

apply_test() {
  while IFS= read -r f; do
    [[ -n "$f" ]] || continue
    perl -i -pe "$1" "$f"
  done <<< "$TEST_FILES"
}

# slate → neutral (selectors in tests sometimes hit slate-*)
apply_test 's/\b(text|bg|border|ring|from|to|via|divide|outline)-slate-(\d+)/$1-neutral-$2/g'

# red → danger token classes used in selectors
apply_test "s/\bbg-red-(?:50|100)\b/bg-danger-bg/g"
apply_test "s/\btext-red-(?:50|100|200|300|400|500|600|700)\b/text-danger/g"
apply_test "s/\btext-red-(?:800|900|950)\b/text-danger-strong/g"
apply_test "s/\bborder-red-(?:50|100|200|300)\b/border-danger-border/g"
apply_test "s/\bborder-red-(?:400|500|600|700|800|900|950)\b/border-danger/g"
apply_test "s/\bring-red-(?:50|100|200|300)\b/ring-danger-border/g"
apply_test "s/\bring-red-(?:400|500|600|700|800|900|950)\b/ring-danger/g"

# amber selectors in tests
apply_test "s/\bring-amber-(?:50|100|200|300)\b/ring-amber-border/g"
apply_test "s/\bring-amber-(?:400|500|600|700|800|900|950)\b/ring-amber/g"
apply_test "s/\bbg-amber-(?:50|100)\b/bg-amber-bg/g"
apply_test "s/\btext-amber-(?:50|100|200|300|400|500|600|700)\b/text-amber/g"
apply_test "s/\btext-amber-(?:800|900|950)\b/text-amber-strong/g"
apply_test "s/\bborder-amber-(?:50|100|200|300)\b/border-amber-border/g"

# emerald in tests
apply_test "s/\btext-emerald-(?:50|100|200|300|400|500|600|700)\b/text-success/g"
apply_test "s/\btext-emerald-(?:800|900|950)\b/text-success-strong/g"
apply_test "s/\bbg-emerald-(?:50|100)\b/bg-success-bg/g"
apply_test "s/\bborder-emerald-(?:50|100|200|300)\b/border-success-border/g"

echo "Done."
