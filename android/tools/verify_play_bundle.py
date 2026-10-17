"""Inspect an AAB without extracting private app data. Python standard library only.

Checks ZIP integrity, presence of bundle metadata, 64-bit ABI counterparts and
ELF PT_LOAD alignment. Signing output is informational: preparation is unsigned.
This does not verify the signing certificate, APK zip alignment or runtime.
"""
import argparse
import hashlib
import struct
import zipfile
from pathlib import Path


def inspect_bundle(path):
    errors = []
    with zipfile.ZipFile(path) as bundle:
        bad = bundle.testzip()
        if bad:
            errors.append(f"Corrupt ZIP entry: {bad}")
        names = bundle.namelist()
        for required in ("BundleConfig.pb", "base/manifest/AndroidManifest.xml"):
            if required not in names:
                errors.append(f"Missing {required}")
        signatures = [n for n in names if n.startswith("META-INF/") and n.upper().endswith((".RSA", ".DSA", ".EC"))]
        print("Signature block: " + ("present (certificate not verified)" if signatures else "ABSENT — unsigned, cannot upload to Play"))
        libraries = [n for n in names if n.endswith(".so") and "/lib/" in n]
        for name in libraries:
            if "/armeabi-v7a/" in name and name.replace("/armeabi-v7a/", "/arm64-v8a/") not in names:
                errors.append(f"Missing arm64 counterpart: {name}")
            if "/x86/" in name and name.replace("/x86/", "/x86_64/") not in names:
                errors.append(f"Missing x86_64 counterpart: {name}")
            if not any(f"/{abi}/" in name for abi in ("arm64-v8a", "x86_64")):
                continue
            data = bundle.read(name)
            if data[:4] != b"\x7fELF" or len(data) < 64 or data[4] != 2 or data[5] not in (1, 2):
                errors.append(f"Invalid 64-bit ELF: {name}")
                continue
            endian = "<" if data[5] == 1 else ">"
            offset = struct.unpack_from(endian + "Q", data, 32)[0]
            entry_size, count = struct.unpack_from(endian + "HH", data, 54)
            if entry_size < 56 or offset + entry_size * count > len(data):
                errors.append(f"Invalid program headers: {name}")
                continue
            loads = []
            for index in range(count):
                header = struct.unpack_from(endian + "IIQQQQQQ", data, offset + index * entry_size)
                if header[0] == 1:
                    alignment = header[7]
                    loads.append(alignment)
                    if alignment < 16384 or alignment & (alignment - 1) or (header[2] - header[3]) % 16384:
                        errors.append(f"PT_LOAD not 16 KB compatible: {name} (align={alignment})")
            if not loads:
                errors.append(f"No PT_LOAD segments: {name}")
            print(f"{name}: PT_LOAD alignments {loads}")
        print(f"Native libraries: {len(libraries)}")
    print(f"SHA-256: {hashlib.sha256(path.read_bytes()).hexdigest()}")
    for error in errors:
        print(f"ERROR: {error}")
    print("ELF/ZIP checks: " + ("FAILED" if errors else "PASSED; still requires bundletool and device verification"))
    return 1 if errors else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    args = parser.parse_args()
    raise SystemExit(inspect_bundle(args.bundle))
