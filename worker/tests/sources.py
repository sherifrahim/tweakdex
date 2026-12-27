"""Synthetic AltStore sources for tests."""

import json


def app(bundle_id: str, name: str | None = None, versions: int = 2, **extra) -> dict:
    return {
        "name": name or bundle_id.split(".")[-1].title(),
        "bundleIdentifier": bundle_id,
        "developerName": "Open Labs",
        "subtitle": "A test app",
        "localizedDescription": "Description\nwith two lines",
        "iconURL": "https://cdn.example.org/icon.png",
        "tintColor": "4F46E5",
        "screenshots": {"iphone": ["https://cdn.example.org/1.png", "https://cdn.example.org/2.png"]},
        "appPermissions": {"entitlements": ["com.apple.security.application-groups"],
                           "privacy": {"NSCameraUsageDescription": "Scan codes"}},
        "versions": [
            {
                "version": f"1.{versions - i}.0",
                "buildVersion": str(100 + versions - i),
                "date": f"2026-12-{10 + versions - i:02d}T10:00:00Z",
                "localizedDescription": f"Notes for 1.{versions - i}.0",
                "downloadURL": f"https://downloads.example.org/{bundle_id}-{versions - i}.ipa",
                "size": 1234567,
                "minOSVersion": "16.0",
            }
            for i in range(versions)
        ],
        **extra,
    }


def source(*apps: dict, name: str = "Test Source") -> bytes:
    return json.dumps({"name": name, "identifier": "org.example.source", "apps": list(apps), "news": []}).encode()
