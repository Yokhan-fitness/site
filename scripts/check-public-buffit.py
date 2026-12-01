#!/usr/bin/env python3
"""Smoke-check public BUFF IT landing pages, assets, data maps, and yokhan.xyz services."""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from typing import Iterable
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen


DEFAULT_BASE_URL = "https://yokhan.xyz/"
GUIDE_URL = "https://yokhan.xyz/guide/"
PERSONAL_SURVEY_URL = "https://fitness.yokhan.xyz/onboarding/personal-survey"
GUEST_TRIAL_URL = "https://fitness.yokhan.xyz/train/guest"
FITNESS_PASS_URL = "https://fitness.yokhan.xyz/store?offer=fitness-pass-monthly-rub"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 Chrome/125 Safari/537.36"
)


@dataclass(frozen=True)
class PageCheck:
    path: str
    markers: tuple[str, ...]


@dataclass(frozen=True)
class ServiceCheck:
    name: str
    url: str
    expected_status: tuple[int, ...]
    content_type: str
    markers: tuple[str, ...] = ()


HTML_CHECKS = (
    PageCheck(
        "index.html",
        (
            GUEST_TRIAL_URL,
            FITNESS_PASS_URL,
            PERSONAL_SURVEY_URL,
            "1 990",
            "32 000",
            "48 000",
            "5 000",
        ),
    ),
    PageCheck(
        "account.html",
        (
            "BUFF IT ID",
            "https://auth.yokhan.xyz/",
            "https://fitness.yokhan.xyz/",
            "https://connect.yokhan.xyz/",
            "https://kitchen.yokhan.xyz/",
            "https://coach.yokhan.xyz/",
            "https://yokhan.xyz/dayflow/",
            GUIDE_URL,
            "css/buffit-page-blocks.css",
        ),
    ),
    PageCheck("programs.html", ("BUFF IT", "css/buffit-page-blocks.css")),
    PageCheck(
        "coaching.html",
        (
            "Онлайн-тренировки с Игорем Назаровым",
            "4 000",
            "5 000",
            "32 000",
            "48 000",
            "333 часа",
            PERSONAL_SURVEY_URL,
            "https://fitness.yokhan.xyz/store?offer=coaching-single-rub",
            "https://fitness.yokhan.xyz/store?offer=coaching-personal-8-rub",
            "https://fitness.yokhan.xyz/store?offer=coaching-personal-12-rub",
            "https://t.me/yokhan_yokhan",
        ),
    ),
    PageCheck(
        "coach/",
        (
            "Игорь Назаров",
            "Помогаю людям за компьютером привести тело в порядок",
            "/coaching.html?from=coach",
            PERSONAL_SURVEY_URL,
            "32 000",
            "48 000",
            "5 000",
            "333 часа",
            "медицинская диагностика",
        ),
    ),
    PageCheck(
        "start.html",
        (
            GUEST_TRIAL_URL,
            FITNESS_PASS_URL,
            PERSONAL_SURVEY_URL,
            "1 990",
            "32 000",
            "48 000",
            "5 000",
        ),
    ),
    PageCheck("training.html", ("BUFF IT", "css/buffit-page-blocks.css")),
    PageCheck("method.html", ("BUFF IT", "css/buffit-page-blocks.css")),
    PageCheck("guide.html", ("BUFF IT", "/guide/")),
    PageCheck("app.html", ("BUFF IT", "css/buffit-page-blocks.css")),
    PageCheck("health.html", ("BUFF IT", "врач")),
    PageCheck("safety.html", ("BUFF IT", "врач")),
    PageCheck("nutrition.html", ("https://kitchen.yokhan.xyz/", "BUFF IT")),
)

JSON_CHECKS = (
    PageCheck("data/proof-map.json", ("sources", "assets", "routeProof")),
    PageCheck("data/cta-map.json", ("coreCtas", "programCtas", "postBotRoutes")),
    PageCheck("data/product-matrix.json", ("routes", "32 000", "48 000", "5 000", "1 990")),
    PageCheck("data/program-catalog.json", ("programs",)),
    PageCheck("data/tool-map.json", ("tools",)),
    PageCheck(
        "data/sso-map.json",
        ("https://auth.yokhan.xyz/realms/yokhan", "smartcart-web", "yokhan-callservice-web"),
    ),
)

ASSET_CHECKS = (
    PageCheck("css/buffit-page-blocks.css", ("text/css",)),
    PageCheck("js/nav-menu.js", ("javascript",)),
    PageCheck("og/home.jpg", ("image/jpeg",)),
    PageCheck("og/coaching.jpg", ("image/jpeg",)),
    PageCheck("og/account.jpg", ("image/jpeg",)),
    PageCheck("landing-media/igor-author-portrait-20261005-r15.webp", ("image/webp",)),
)

SERVICE_CHECKS = (
    ServiceCheck(
        "auth-discovery",
        "https://auth.yokhan.xyz/realms/yokhan/.well-known/openid-configuration",
        (200,),
        "application/json",
        ("issuer", "authorization_endpoint"),
    ),
    ServiceCheck("fitness-app", "https://fitness.yokhan.xyz/", (200,), "text/html"),
    ServiceCheck("kitchen-smartcart", "https://kitchen.yokhan.xyz/", (200,), "text/html"),
    ServiceCheck("connect", "https://connect.yokhan.xyz/", (200,), "text/html"),
    ServiceCheck("guide", GUIDE_URL, (200,), "text/html"),
    ServiceCheck("dayflow", "https://yokhan.xyz/dayflow/", (200,), "text/html"),
)

BANNED_HTML_MARKERS = (
    "yokhanfitness.ru",
    "3500",
    "4/8/12",
    "Workouts%20with%20injuries",
    "buffit_safety_guide",
    "лист ожидания",
    "гарантирует",
)

COACH_FORBIDDEN_MARKERS = (
    'href="#"',
    "unpkg.com",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
    "t.me/yokhangym_bot",
    "yokhanfitness.ru",
)

COACHING_FORBIDDEN_MARKERS = (
    "26 000",
    "34 000",
    "42 000",
    "стартовая цена",
    "на запуске",
    "первые два месяца",
    "5-8к",
    "5–8к",
    "t.me/YokhanGym_bot?start=buffit_coaching",
    "yokhanfitness.ru",
)

FIXED_PRICE_PAGES = (
    "index.html",
    "coaching.html",
    "coach/",
    "start.html",
    "training.html",
    "programs.html",
    "personal.html",
    "self-training.html",
    "program-athlete-body.html",
    "program-entry-fitness.html",
    "program-flexible-body.html",
    "program-front-hang.html",
    "program-glutes.html",
    "program-healthy-back.html",
    "program-maintain-shape.html",
    "program-new-image.html",
    "program-power-exit.html",
    "program-pull-ups.html",
    "program-weight-loss.html",
)

FIXED_PRICE_FORBIDDEN_MARKERS = (
    "26 000",
    "34 000",
    "42 000",
    "5-8к",
    "5–8к",
    "стартовая цена",
    "0 ₽ на запуске",
    "позже станет платным",
)

NOT_FOUND_CHECKS = ("coach/__smoke_missing__.js", "start-home", "start-home/")


def read_bytes(base_url: str, path: str, timeout: float) -> tuple[int, str, bytes]:
    url = normalize_url(urljoin(base_url, path))
    request = Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urlopen(request, timeout=timeout) as response:
            status = response.status
            content_type = response.headers.get("content-type", "")
            body = response.read()
    except HTTPError as error:
        status = error.code
        content_type = error.headers.get("content-type", "")
        body = error.read()
    return status, content_type, body


def normalize_url(url: str) -> str:
    parts = urlsplit(url)
    path = quote(parts.path, safe="/%")
    query = quote(parts.query, safe="=&?/%:+")
    return urlunsplit((parts.scheme, parts.netloc, path, query, parts.fragment))


def read_text(base_url: str, path: str, timeout: float) -> tuple[int, str, str]:
    status, content_type, body = read_bytes(base_url, path, timeout)
    return status, content_type, body.decode("utf-8")


def assert_markers(body: str, markers: Iterable[str], path: str) -> list[str]:
    return [f"{path}: missing {marker!r}" for marker in markers if marker not in body]


def check_html(base_url: str, timeout: float) -> list[str]:
    failures: list[str] = []
    for check in HTML_CHECKS:
        status, content_type, body = read_text(base_url, check.path, timeout)
        if status != 200:
            failures.append(f"{check.path}: expected 200, got {status}")
        if "text/html" not in content_type:
            failures.append(f"{check.path}: expected text/html, got {content_type!r}")
        failures.extend(assert_markers(body, check.markers, check.path))
        lower_body = body.lower()
        for marker in BANNED_HTML_MARKERS:
            if marker.lower() in lower_body:
                failures.append(f"{check.path}: banned marker {marker!r}")
    return failures


def check_json(base_url: str, timeout: float) -> list[str]:
    failures: list[str] = []
    for check in JSON_CHECKS:
        status, content_type, body = read_text(base_url, check.path, timeout)
        if status != 200:
            failures.append(f"{check.path}: expected 200, got {status}")
        if "application/json" not in content_type:
            failures.append(f"{check.path}: expected application/json, got {content_type!r}")
        try:
            json.loads(body)
        except json.JSONDecodeError as error:
            failures.append(f"{check.path}: invalid JSON: {error}")
        failures.extend(assert_markers(body, check.markers, check.path))
        if "yokhanfitness.ru" in body.lower() and check.path == "data/sso-map.json":
            failures.append(f"{check.path}: stale yokhanfitness.ru domain present")
    return failures


def check_assets(base_url: str, timeout: float) -> list[str]:
    failures: list[str] = []
    for check in ASSET_CHECKS:
        status, content_type, body = read_bytes(base_url, check.path, timeout)
        if status != 200:
            failures.append(f"{check.path}: expected 200, got {status}")
        for expected_type in check.markers:
            if expected_type not in content_type.lower():
                failures.append(
                    f"{check.path}: expected {expected_type!r}, got {content_type!r}"
                )
        if not body:
            failures.append(f"{check.path}: empty response")
    return failures


def check_coach_contract(base_url: str, timeout: float) -> list[str]:
    status, content_type, body = read_text(base_url, "coach/", timeout)
    if status != 200 or "text/html" not in content_type:
        return [f"coach/: unexpected response {status} {content_type!r}"]
    lower_body = body.lower()
    failures = [
        f"coach/: forbidden marker {marker!r}"
        for marker in COACH_FORBIDDEN_MARKERS
        if marker in lower_body
    ]
    if "buffit_coach" in body:
        failures.append("coach/: direct bot route bypasses the coaching offer")
    page_content = body.split('id="landing-content"', 1)[-1]
    coaching_pos = page_content.find("/coaching.html?from=coach")
    tg_pos = page_content.find("https://t.me/")
    if coaching_pos == -1 or (tg_pos >= 0 and coaching_pos > tg_pos):
        failures.append("coach/: Telegram appears before the coaching offer")
    return failures


def check_coaching_contract(base_url: str, timeout: float) -> list[str]:
    status, content_type, body = read_text(base_url, "coaching.html", timeout)
    if status != 200 or "text/html" not in content_type:
        return [f"coaching.html: unexpected response {status} {content_type!r}"]
    return [
        f"coaching.html: forbidden marker {marker!r}"
        for marker in COACHING_FORBIDDEN_MARKERS
        if marker in body
    ]


def check_fixed_prices_contract(base_url: str, timeout: float) -> list[str]:
    failures: list[str] = []
    for path in FIXED_PRICE_PAGES:
        status, content_type, body = read_text(base_url, path, timeout)
        if status != 200 or "text/html" not in content_type:
            failures.append(f"{path}: unexpected response {status} {content_type!r}")
            continue
        lower_body = body.lower()
        for marker in FIXED_PRICE_FORBIDDEN_MARKERS:
            if marker.lower() in lower_body:
                failures.append(f"{path}: stale price marker {marker!r}")
    return failures


def check_not_found_contract(base_url: str, timeout: float) -> list[str]:
    failures: list[str] = []
    for path in NOT_FOUND_CHECKS:
        status, content_type, _ = read_bytes(base_url, path, timeout)
        if status != 404:
            failures.append(f"{path}: expected 404, got {status} {content_type!r}")
    return failures


def check_services(timeout: float) -> list[str]:
    failures: list[str] = []
    for check in SERVICE_CHECKS:
        status, content_type, body = read_bytes(check.url, "", timeout)
        if status not in check.expected_status:
            failures.append(
                f"{check.name}: expected {check.expected_status}, got {status}"
            )
        if check.content_type not in content_type.lower():
            failures.append(
                f"{check.name}: expected {check.content_type!r}, got {content_type!r}"
            )
        text = body.decode("utf-8", errors="replace")
        failures.extend(assert_markers(text, check.markers, check.name))
    return failures


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--timeout", type=float, default=12.0)
    parser.add_argument(
        "--skip-services",
        action="store_true",
        help="Skip live external yokhan.xyz service probes (useful for local static server checks).",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    base_url = args.base_url.rstrip("/") + "/"
    try:
        failures = (
            check_html(base_url, args.timeout)
            + check_json(base_url, args.timeout)
            + check_assets(base_url, args.timeout)
            + check_coach_contract(base_url, args.timeout)
            + check_coaching_contract(base_url, args.timeout)
            + check_fixed_prices_contract(base_url, args.timeout)
            + check_not_found_contract(base_url, args.timeout)
        )
        if not args.skip_services:
            failures.extend(check_services(args.timeout))
    except (HTTPError, URLError, TimeoutError) as error:
        print(f"public_check_failed: {error}")
        return 1

    if failures:
        print("public_check_failed")
        for failure in failures:
            print(f"- {failure}")
        return 1

    print(f"public_check_ok base_url={base_url}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
