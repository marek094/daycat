"""Common checks for browser state read by Daycat's isolated helper."""

import re
from urllib.parse import urlsplit


def clean_url(url):
    if not isinstance(url, str) or any(ord(c) < 32 for c in url):
        return None
    try:
        parts = urlsplit(url)
        if parts.username is not None:
            return None
        if url.startswith(('http://', 'https://')) and parts.hostname:
            return url
        if parts.scheme == 'file' and url.startswith('file:///'):
            return url
    except ValueError:
        pass
    return None


def match_title(titles, windows, target):
    """Use a page title only if it singles out one window on both sides."""
    def page(window):
        return re.sub(r' [-–—] (?:Brave|Google Chrome|Mozilla Firefox|Firefox)$',
                      '', window.get('title') or '').strip()
    name = page(windows[target])
    if not name or sum(page(w) == name for w in windows) != 1:
        return None
    matches = [key for key, title in titles.items() if title and title.strip() == name]
    return matches[0] if len(matches) == 1 else None
