"""Check that all user-visible release versions match the fnOS manifest."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def versions():
    def fields(path, pattern):
        return re.findall(pattern, (ROOT / path).read_text(encoding="utf-8"), re.M)

    values = {
        "fnOS manifest": fields("packaging/fnos/manifest", r"^version\s*=\s*([^\s]+)$"),
        "NAS API": fields("backend/app/release.py", r"^VERSION\s*=\s*['\"]([^'\"]+)['\"]$"),
        "Android": fields("mobile/android/app/build.gradle", r'^\s*versionName\s+"([^\"]+)"\s*$'),
        "iOS": fields("mobile/ios/App/App.xcodeproj/project.pbxproj", r"^\s*MARKETING_VERSION\s*=\s*([^;]+);\s*$"),
    }
    for package in ("frontend", "mobile"):
        manifest = json.loads((ROOT / package / "package.json").read_text(encoding="utf-8"))
        lock = json.loads((ROOT / package / "package-lock.json").read_text(encoding="utf-8"))
        values[package] = [manifest["version"], lock["version"], lock["packages"][""]["version"]]
    return values


def check():
    values = versions()
    fnos = values["fnOS manifest"]
    if len(fnos) != 1 or not re.fullmatch(r"\d+\.\d+\.\d+", fnos[0]):
        raise ValueError("fnOS manifest must contain one release version (major.minor.patch).")
    target = fnos[0]
    invalid = {name: versions for name, versions in values.items() if not versions or any(item != target for item in versions)}
    if invalid:
        raise ValueError(f"Version mismatch (expected {target}): {invalid}")
    return target


if __name__ == "__main__":
    try:
        print(f"Unified NAS, web, Android and iOS version: {check()}")
    except (ValueError, KeyError) as error:
        raise SystemExit(str(error))
