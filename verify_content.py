"""Verify the book's exact, read-only transcription of its source document.

Pass the path to the original Word document. Use --write only to regenerate content.js
from the original document; neither mode writes to the Word document.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from docx import Document


EXPECTED_SOURCE_SHA256 = "b7943aeb224b5f53b820ca264cafbf5b7f63c0b96a462fcbb9ad6082d94b5c9a"
PROJECT_DIRECTORY = Path(__file__).resolve().parent
CONTENT_PATH = PROJECT_DIRECTORY / "dist" / "content.js"
ASSIGNMENT_PREFIX = "globalThis.BOOK = "

SECTION_HEADINGS = [
    "The Social Regulation of Emotion",
    "Emotional Expression in the Classroom",
    "Emotion Management in Personal Relationships",
    "Emotional Labor at White Castle",
    "Relationships and the Sense of Self",
    "Integrating Emotion Management and Identity",
    "Conclusion",
]


def source_digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def extract_book(path: Path) -> dict:
    """Read source paragraph strings without normalizing any nonblank text."""
    before = source_digest(path)
    if before != EXPECTED_SOURCE_SHA256:
        raise AssertionError(
            "The source file differs from the approved document. "
            "Do not regenerate from changed wording without the user's direction."
        )

    document = Document(path)
    if document.tables:
        raise AssertionError("Unexpected tables require an explicit transcription check.")
    paragraphs = [paragraph.text for paragraph in document.paragraphs if paragraph.text.strip()]
    if len(paragraphs) < 5:
        raise AssertionError("The source document does not contain the expected book text.")

    sections = [{"id": "opening", "title": "", "paragraphs": []}]
    found_headings = []
    for paragraph in paragraphs[4:]:
        # Whitespace is considered only when recognizing a heading. The title
        # stored and displayed remains the exact original paragraph string.
        recognized_heading = paragraph.strip()
        if recognized_heading in SECTION_HEADINGS:
            found_headings.append(recognized_heading)
            sections.append(
                {
                    "id": recognized_heading.lower().replace(" ", "-"),
                    "title": paragraph,
                    "paragraphs": [],
                }
            )
        else:
            sections[-1]["paragraphs"].append(paragraph)

    if found_headings != SECTION_HEADINGS:
        raise AssertionError("The expected source headings were not found in their original order.")
    if any(not section["paragraphs"] for section in sections):
        raise AssertionError("An expected section has no source paragraphs.")
    if source_digest(path) != before:
        raise AssertionError("The Word document changed during the read-only extraction.")

    return {
        "title": paragraphs[3],
        "author": paragraphs[0],
        "metadata": paragraphs[1:3],
        "sourceSha256": before,
        "originalParagraphs": paragraphs,
        "sections": sections,
    }


def reconstruct_paragraphs(book: dict) -> list[str]:
    paragraphs = [book["author"], *book["metadata"], book["title"]]
    for section in book["sections"]:
        if section["title"]:
            paragraphs.append(section["title"])
        paragraphs.extend(section["paragraphs"])
    return paragraphs


def read_content() -> dict:
    script = CONTENT_PATH.read_text(encoding="utf-8")
    if not script.startswith(ASSIGNMENT_PREFIX) or not script.endswith(";\n"):
        raise AssertionError("content.js does not use the expected plain data assignment.")
    return json.loads(script[len(ASSIGNMENT_PREFIX) : -2])


def verify(book: dict, expected: dict, source_path: Path) -> dict:
    if book != expected:
        raise AssertionError("The website content differs from the source document.")
    restored = reconstruct_paragraphs(book)
    if restored != expected["originalParagraphs"]:
        raise AssertionError("Source paragraph text or paragraph order was changed.")
    if source_digest(source_path) != EXPECTED_SOURCE_SHA256:
        raise AssertionError("The original Word document's hash changed.")
    return {
        "verified": True,
        "source_unchanged": True,
        "exact_nonblank_paragraphs": len(restored),
        "sections": len(book["sections"]),
        "words_including_title_and_metadata": len("\n".join(restored).split()),
        "body_words": sum(
            len(paragraph.split())
            for section in book["sections"]
            for paragraph in section["paragraphs"]
        ),
        "title": book["title"],
        "source_sha256": book["sourceSha256"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Path to the original Word document.")
    parser.add_argument("--write", action="store_true", help="Regenerate content.js, leaving the source untouched.")
    arguments = parser.parse_args()
    expected = extract_book(arguments.source)
    if arguments.write:
        CONTENT_PATH.parent.mkdir(parents=True, exist_ok=True)
        CONTENT_PATH.write_text(
            ASSIGNMENT_PREFIX + json.dumps(expected, ensure_ascii=False, indent=2) + ";\n",
            encoding="utf-8",
            newline="\n",
        )
    result = verify(read_content(), expected, arguments.source)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
