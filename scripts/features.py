#!/usr/bin/env python3
"""features.py: copy README.md's feature block into RECIPE.md's opening paragraph.

The herdr.dev gallery card shows RECIPE.md's first paragraph as plain text, cut at 500 characters.
README.md holds the block between <!-- features --> and <!-- /features -->; this writes it under
RECIPE.md's `# Dark Night` heading, so the two never differ.

Usage: scripts/features.py          rewrite RECIPE.md
       scripts/features.py --check  exit 1 when RECIPE.md differs or the card text runs past 500
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
LIMIT = 500  # herdr.dev cuts a card's blurb here


def block() -> str:
    readme = (ROOT / "README.md").read_text()
    match = re.search(r"<!-- features -->\n(.*?)\n<!-- /features -->", readme, re.S)
    if not match:
        sys.exit("features: README.md has no <!-- features --> block")
    text = match.group(1).strip("\n")
    # One paragraph (the gallery reads only the first) shown line by line: two trailing spaces break a line.
    lines = text.split("\n")
    if any(not line.endswith("  ") for line in lines[:-1]) or any(not line.strip() for line in lines):
        sys.exit("features: keep the block one paragraph, every line but the last ending in two spaces")
    return text


def card_text(text: str) -> str:
    """What the gallery shows: markdown markers dropped, whitespace collapsed."""
    return re.sub(r"\s+", " ", re.sub(r"[*`]", "", text)).strip()


def render(recipe: str, text: str) -> str:
    head, sep, rest = recipe.partition("\n\n![Dark Night](preview.png)")
    if not sep or not head.startswith("# Dark Night\n\n"):
        sys.exit("features: RECIPE.md must open with '# Dark Night', a paragraph, then the preview image")
    return "# Dark Night\n\n" + text + sep + rest


def main() -> int:
    text = block()
    path = ROOT / "RECIPE.md"
    current = path.read_text()
    wanted = render(current, text)
    length = len(card_text(text))
    if length > LIMIT:
        print(f"features: card text is {length} characters; herdr.dev shows {LIMIT}", file=sys.stderr)
        return 1
    if "--check" in sys.argv[1:]:
        if current != wanted:
            print("features: RECIPE.md differs from README.md; run scripts/features.py", file=sys.stderr)
            return 1
        print(f"features: in step ({length}/{LIMIT} characters)")
        return 0
    path.write_text(wanted)
    print(f"features: RECIPE.md updated ({length}/{LIMIT} characters)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
