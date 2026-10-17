"""Create a separate local Play upload key and sign an AAB, without exposing secrets.

The private directory must be outside version control. This does not configure
Play App Signing or change the certificate of existing installed APKs.
"""

import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jdk", type=Path, required=True)
    parser.add_argument("--private-dir", type=Path, required=True)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not args.bundle.is_file():
        parser.error("Input bundle does not exist")
    if args.output.exists():
        parser.error("Refusing to overwrite an existing signed bundle")
    private = args.private_dir.resolve()
    private.mkdir(parents=True, exist_ok=True)
    # Fail closed: private signing material must be ignored by this repository.
    subprocess.run(["git", "check-ignore", "--quiet", str(private / "upload-key.local.json")], check=True)
    config_file = private / "upload-key.local.json"
    store = private / "upload-key.p12"
    if config_file.exists() != store.exists():
        parser.error("Incomplete key material; recover it manually, do not replace it")
    env = os.environ.copy()
    keytool = str(args.jdk / "bin" / "keytool.exe")
    if not store.exists():
        password = secrets.token_urlsafe(36)
        env["ZAKI_UPLOAD_PASSWORD"] = password
        config = {"storeFile": str(store), "alias": "zaki-play-upload", "password": password}
        # Persist before generating, so an interrupted command cannot lose a key password.
        with config_file.open("x", encoding="utf-8") as file:
            json.dump(config, file, indent=2)
        subprocess.run([
            keytool, "-genkeypair", "-keystore", str(store), "-storetype", "PKCS12",
            "-alias", config["alias"], "-keyalg", "RSA", "-keysize", "3072",
            "-sigalg", "SHA256withRSA", "-validity", "10000",
            "-dname", "CN=Alisher Varisov, OU=ZaKi Courier Upload",
            "-storepass:env", "ZAKI_UPLOAD_PASSWORD", "-keypass:env", "ZAKI_UPLOAD_PASSWORD",
        ], env=env, check=True)
    else:
        config = json.loads(config_file.read_text(encoding="utf-8"))
        if Path(config["storeFile"]).resolve() != store:
            parser.error("Key configuration points outside the private directory")
        env["ZAKI_UPLOAD_PASSWORD"] = config["password"]
    public_cert = private / "upload-certificate.pem"
    subprocess.run([
        keytool, "-exportcert", "-rfc", "-keystore", str(store), "-alias", config["alias"],
        "-storepass:env", "ZAKI_UPLOAD_PASSWORD", "-file", str(public_cert),
    ], env=env, check=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        str(args.jdk / "bin" / "jarsigner.exe"), "-keystore", str(store),
        "-storepass:env", "ZAKI_UPLOAD_PASSWORD", "-keypass:env", "ZAKI_UPLOAD_PASSWORD",
        "-sigalg", "SHA256withRSA", "-digestalg", "SHA-256", "-signedjar", str(args.output),
        str(args.bundle), config["alias"],
    ], env=env, check=True)
    subprocess.run([
        str(args.jdk / "bin" / "jarsigner.exe"), "-verify", str(args.output),
    ], check=True)
    subprocess.run([keytool, "-printcert", "-file", str(public_cert)], check=True)
    print("Signed bundle:", args.output.resolve())
    print("Private key and password remain in the ignored private directory; back up securely.")


if __name__ == "__main__":
    main()
