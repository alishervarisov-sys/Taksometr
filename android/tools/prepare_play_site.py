"""Stage only the public Play support pages for the isolated Hosting site."""

import json
from pathlib import Path
import shutil


root = Path(__file__).resolve().parents[2]
site = root / "firebase" / "play-site"
config = json.loads((site / "firebase.json").read_text(encoding="utf-8"))
assert config["hosting"]["site"] == "auva-70253-courier"
assert config["hosting"]["public"] == "public"
output = site / "public"
output.mkdir(exist_ok=True)
allowed = {"index.html", "404.html", "privacy-policy.html", "delete-account.html"}
unexpected = {p.name for p in output.iterdir()} - allowed
if unexpected:
    raise SystemExit("Refusing to publish unexpected files: " + ", ".join(sorted(unexpected)))
for name in ("privacy-policy.html", "delete-account.html"):
    source = root / "android" / "play" / name
    content = source.read_text(encoding="utf-8")
    if "__" in content or "ЧЕРНОВИК" in content or "(черновик)" in content:
        raise SystemExit("Refusing to stage an unfinished page: " + name)
    shutil.copyfile(source, output / name)
head = '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
style = '<style>body{max-width:780px;margin:40px auto;padding:0 22px;font:18px/1.65 system-ui;color:#18253a}a{color:#165dc4}</style>'
(output / "index.html").write_text(
    head + '<title>ZaKi — поддержка курьеров</title>' + style
    + '<h1>ZaKi — для курьеров</h1><p>Разработчик: Алишер Варисов.</p>'
    + '<p><a href="privacy-policy.html">Политика конфиденциальности</a></p>'
    + '<p><a href="delete-account.html">Удаление аккаунта и данных</a></p>'
    + '<p>Поддержка: <a href="mailto:alishervarisov@gmail.com">alishervarisov@gmail.com</a></p></html>\n',
    encoding="utf-8",
)
(output / "404.html").write_text(
    head + '<title>ZaKi — страница не найдена</title>' + style
    + '<h1>Страница не найдена</h1><p><a href="/">Поддержка ZaKi</a></p></html>\n',
    encoding="utf-8",
)
print("Staged exactly four public HTML files in", output)
