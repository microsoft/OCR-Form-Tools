# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License. See License.txt in the project
# root for license information.

import unicodedata


def first_char(item: str) -> str:
    """Apply Aa0 across Unicode scripts, keeping OCR span offsets stable."""
    masked = []
    for char in item:
        # Recognize compatibility forms such as circled letters, but emit only
        # one character even when normalization expands a ligature or syllable.
        normalized = remove_diacritics(char)
        if char.isnumeric() or any(part.isnumeric() for part in normalized):
            masked.append("0")
        elif any(part.isupper() or part.istitle() for part in normalized):
            masked.append("A")
        elif (
            char.isalpha()
            or any(part.isalpha() for part in normalized)
            or unicodedata.category(char).startswith("M")
            or char == "🙰"  # Script ligature et ornament.
        ):
            masked.append("a")
        else:
            masked.append(char)
    return "".join(masked)


def remove_diacritics(input_str: str) -> str:
    """Remove diacritics and typographical ligatures from the string.

    - All diacritics (i.e. accents) will be removed.
    - Typographical ligatures (e.g. ﬃ) are broken into separated characters.
    - True linguistic ligatures (e.g. œ) will remain.
    - This normalization step does not mask text.

    Args:
        input_str (str): The original string with diacritics and ligatures.

    Returns:
        str: The string without diacritics and typographical ligatures.
    """
    nfkd_form = unicodedata.normalize("NFKD", input_str)
    return "".join([c for c in nfkd_form if not unicodedata.combining(c)])
