#!/usr/bin/env python3
"""features.py: copy README.md's feature block into RECIPE.md's opening paragraph.

The herdr.dev gallery card shows RECIPE.md's first paragraph as plain text, cut at 500 characters.
README.md holds the block between <!-- features --> and <!-- /features -->; this writes it under
RECIPE.md's `# Dark Night` heading, so the two never differ.

It also checks that every feature the block names is shown in a preview: README.md's "What each preview
shows" table maps a phrase of the block to the preview images that show it. Each comma-separated part of each
bullet must contain a mapped phrase, and each mapped image must exist and be shown in README.md.

Usage: scripts/features.py          rewrite RECIPE.md
       scripts/features.py --check  exit 1 when RECIPE.md differs, the card text runs past 500 or a feature has no preview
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


def inventory(readme: str) -> list[tuple[str, list[str]]]:
    """The "What each preview shows" table: [(feature phrase, [preview images])]."""
    match = re.search(r"^## What each preview shows\n(.*?)(?=^## |\Z)", readme, re.S | re.M)
    if not match:
        return []
    rows = []
    for line in match.group(1).splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) < 2 or not line.startswith("|") or set(cells[0]) <= set("-: ") or cells[0] == "Feature":
            continue
        rows.append((cells[0].strip("*"), re.findall(r"`([\w./-]+\.png)`", cells[1])))
    return rows


def preview_gaps(readme: str, text: str, exists) -> list[str]:
    """What keeps the feature block and its previews apart; empty when every feature has a preview."""
    rows = inventory(readme)
    if not rows:
        return ["README.md has no 'What each preview shows' table"]
    gaps = []
    for phrase, images in rows:
        if phrase.lower() not in text.lower():
            gaps.append(f"'{phrase}' is in the preview table but not in the feature block")
        if not images:
            gaps.append(f"'{phrase}' names no preview image")
        for image in images:
            if not exists(image):
                gaps.append(f"'{phrase}': {image} does not exist")
            elif f"]({image})" not in readme:
                gaps.append(f"'{phrase}': {image} is not shown in README.md")
    for line in text.splitlines():
        if not line.lstrip().startswith("•"):
            continue
        for part in line.strip().lstrip("•").strip().rstrip(".").split(","):
            if part.strip() and not any(phrase.lower() in part.lower() for phrase, _ in rows):
                gaps.append(f"'{part.strip()}' has no row in the preview table")
    return gaps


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
    gaps = preview_gaps((ROOT / "README.md").read_text(), text, lambda image: (ROOT / image).is_file())
    if gaps:
        print("features: a feature without a preview:\n  " + "\n  ".join(gaps), file=sys.stderr)
    if "--check" in sys.argv[1:]:
        if current != wanted:
            print("features: RECIPE.md differs from README.md; run scripts/features.py", file=sys.stderr)
            return 1
        if gaps:
            return 1
        print(f"features: in step ({length}/{LIMIT} characters)")
        return 0
    path.write_text(wanted)
    print(f"features: RECIPE.md updated ({length}/{LIMIT} characters)")
    return 1 if gaps else 0


if __name__ == "__main__":
    sys.exit(main())
