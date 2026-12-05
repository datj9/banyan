#!/usr/bin/env python3
"""Convert relative imports to @/ alias imports in a TypeScript project.

Usage:
    python3 convert-relative-imports.py <app_dir> <dry_run|apply>
    Examples:
        python3 convert-relative-imports.py apps/api dry_run
        python3 convert-relative-imports.py apps/api apply
        python3 convert-relative-imports.py apps/web apply
"""

import os
import re
import sys
from pathlib import Path


def resolve_relative(rel_path: str, from_dir: Path) -> Path:
    """Resolve a relative import path from a given source directory."""
    path = rel_path.strip("'\"")
    current = from_dir
    parts = path.split("/")
    for part in parts:
        if part == "..":
            current = current.parent
        elif part == "." or part == "":
            pass
        else:
            current = current / part
    return current


def convert_file(filepath: Path, src_root: Path) -> tuple[str, list[str]]:
    """Convert all relative imports in a file to @/ aliases.
    Returns (new_content, errors).
    """
    content = filepath.read_text()

    # Match: from './foo', from "../bar", from "../../baz/qux"
    # Does NOT match: from '@/foo' (already alias), from 'some-module' (absolute/package)
    pattern = re.compile(r"(from\s+)(['\"])(\.\.[^'\"]+|\.[^'\"]+)\2")

    def replacer(m):
        prefix = m.group(1)
        quote = m.group(2)
        rel_path = m.group(3)
        from_dir = filepath.parent

        resolved = resolve_relative(rel_path, from_dir)

        try:
            rel_to_src = resolved.relative_to(src_root)
        except ValueError:
            # Does not resolve under src — keep original (node_modules, generated, etc.)
            return m.group(0)

        # Build @/ path (e.g. db/schema, hr/employees)
        alias_parts = rel_to_src.parts
        alias_path = "@/" + "/".join(alias_parts)

        return f"{prefix}{quote}{alias_path}{quote}"

    new_content = pattern.sub(replacer, content)
    return new_content, []


def main():
    if len(sys.argv) != 3:
        print(f"Usage: {sys.argv[0]} <app_dir> <dry_run|apply>", file=sys.stderr)
        sys.exit(1)

    app_dir = Path(sys.argv[1]).resolve()
    mode = sys.argv[2]  # 'dry_run' or 'apply'

    if mode not in ("dry_run", "apply"):
        print(f"Mode must be 'dry_run' or 'apply', got: {mode}", file=sys.stderr)
        sys.exit(1)

    if not app_dir.exists():
        print(f"Directory not found: {app_dir}", file=sys.stderr)
        sys.exit(1)

    src_root = app_dir / "src"
    if not src_root.exists():
        print(f"src/ not found under: {app_dir}", file=sys.stderr)
        sys.exit(1)

    # Directories and files to skip
    skip_dirs = {"node_modules", "dist", ".next", "__generated__", "migrations"}
    skip_names = {"index.ts", "index.tsx"}  # barrel shims

    files_processed = 0
    files_changed = 0
    total_replacements = 0
    skipped = 0
    errors = []

    for root, dirs, files in os.walk(src_root):
        # Prune skip dirs in-place
        dirs[:] = [d for d in dirs if d not in skip_dirs]

        for fname in files:
            if not (fname.endswith(".ts") or fname.endswith(".tsx")):
                continue
            if fname in skip_names:
                skipped += 1
                continue

            fpath = Path(root) / fname
            try:
                new_content, file_errors = convert_file(fpath, src_root)
            except Exception as e:
                errors.append(f"ERROR {fpath}: {e}")
                continue

            files_processed += 1

            # Count how many relative patterns were removed
            orig_content = fpath.read_text()
            old_count = len(re.findall(r"from\s+['\"]\.\.?/", orig_content))
            new_count = len(re.findall(r"from\s+['\"]\.\.?/", new_content))
            replacements = old_count - new_count

            if replacements > 0:
                files_changed += 1
                total_replacements += replacements
                print(f"  {fpath.relative_to(app_dir)}: {replacements} replacement(s)")
                if mode == "apply":
                    fpath.write_text(new_content)
            else:
                skipped += 1

            if file_errors:
                errors.extend(file_errors)

    print(f"\nSummary:")
    print(f"  Files processed:  {files_processed}")
    print(f"  Files changed:    {files_changed}")
    print(f"  Total replacements: {total_replacements}")
    print(f"  Skipped (no change): {skipped}")
    if errors:
        print(f"  Errors: {len(errors)}")
        for e in errors:
            print(f"    {e}")

    if mode == "dry_run":
        print("\n(Dry run — no files modified)")


if __name__ == "__main__":
    main()