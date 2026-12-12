"""Shared Gemini model list used by both Gemini chat nodes.

models.txt lives in the repo root and is NOT tracked by git: it is created on first use and
updated by the "Fetch" button of the new chat node (or edited by hand). If it is missing,
empty or unreadable, the built-in defaults below are used.
"""
import os

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MODELS_PATH = os.path.join(ROOT_DIR, "models.txt")

DEFAULT_MODELS = [
    "gemini-pro-latest",
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
    "gemini-3.1-pro-preview",
    "gemini-3.1-flash-lite",
    "gemini-2.5-pro",
    "gemini-2.5-flash",
]


def get_models():
    """Returns the model names from models.txt, creating the file with the defaults if it is missing."""
    if not os.path.exists(MODELS_PATH):
        save_models(DEFAULT_MODELS)
    try:
        with open(MODELS_PATH, "r", encoding="utf-8") as f:
            models = [line.strip() for line in f if line.strip() and not line.lstrip().startswith("#")]
        return models or list(DEFAULT_MODELS)
    except Exception:
        return list(DEFAULT_MODELS)


def save_models(models):
    """Writes the list to models.txt. Fails silently (defaults are used) if the folder is read-only."""
    try:
        with open(MODELS_PATH, "w", encoding="utf-8") as f:
            f.write("# Gemini model list: one model name per line, lines starting with '#' are ignored.\n")
            f.write("# Updated by the Fetch button of the Gemini chat node; safe to edit by hand.\n")
            f.write("\n".join(models) + "\n")
        return True
    except Exception:
        return False
