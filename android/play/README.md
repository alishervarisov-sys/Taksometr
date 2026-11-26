# ZaKi — первая публикация в Google Play

Последняя сборка для загрузки в Google Play: **1.10.25 / versionCode 47**, 21.11.2026.
Подписанный AAB: `.release/google-play-1.10.25/ZaKi-Courier-1.10.25-play.aab`.
Встроенная админ-панель адаптирована для планшетов, включая Redmi Pad 2 4G.
Сохранены формы WebView при повороте и изменении размера окна, включён
device-width viewport и обновлены встроенные веб-ресурсы. Все 43 release-теста,
lint без ошибок, подпись прежним upload key и проверки AAB прошли.
Поворот и клавиатура на устройстве остаются непроверенными: системный интерфейс
эмулятора зависал, включая повторный запуск после перезагрузки.
Пользователь загружает AAB самостоятельно. В Console 21.11.2026 проверена
опубликованная Production-версия 1.10.23 / code 45 от 14.11.2026.

Предыдущая подготовленная сборка: **1.10.24 / versionCode 46**, 13.11.2026.
Подписанный AAB: `.release/google-play-1.10.24/ZaKi-Courier-1.10.24-play.aab`.
Android учитывает персональный лимит активных заказов. Сервер, правила Firestore
и админка обновлены. Все 43 теста, lint без ошибок, подпись и проверка AAB прошли.
Загрузку в Play Console выполняет владелец.

Предыдущая сборка: **1.10.23 / versionCode 45**, 12.11.2026.
Подписанный AAB: `.release/google-play-1.10.23/ZaKi-Courier-1.10.23-play.aab`.
Изменились номер и код версии. Все 43 теста, lint без ошибок, проверка подписи
и `bundletool validate` прошли. Загрузку в Play Console выполняет владелец.

Предыдущая сборка: **1.10.22 / versionCode 44**, 31.10.2026.
Файл для загрузки: `.release/google-play-1.10.22/ZaKi-Courier-1.10.22-play.aab`.
Рядом находятся `mapping.txt`, `release-notes-ru.txt` и результаты проверок.
Сборка подписана прежним Play upload key; публикацию выполняет владелец вручную.
Локализованы аренда, пополнения и переводы, операции, уведомления, график смен,
итоги дня и системные элементы Home на tg/ru/en (145 текстов). Язык системных
финансовых push синхронизируется через `setCourierLanguage`; история использует
выбранный язык. Исправлены отрицательные суммы с копейками. Встроенная админка
остаётся той же сборкой `index-CHlr0unw.js`, что в 1.10.21. Серверная локализация
и правила опубликованы; 43 release-теста, lint, bundletool и проверки
подписи/ZIP/16 KiB прошли. AAB в Play Console агентом не загружался. Проверка
переводов и доставки push на телефоне остаётся сценарием после установки.
Ниже сохранены исходные сведения о подготовке первой публикации.

Состояние на 17 октября 2026 года. Приложение в Play ещё не опубликовано.
Новое приложение **ZaKi — для курьеров** создано в аккаунте Bozor App:
`com.zaki.taksometr`, app ID `4975590405424962141`.
Состояние Console и ограничение браузера — в `console-status.md`.

## Что подготовлено

- Android 1.10.13 / versionCode 35, minSdk 26, compileSdk/targetSdk 36.
- AGP 8.10.1, Gradle 8.11.1, Kotlin 1.9.25, Firebase BoM 33.7.0,
  Maps 19.2.0. Release использует R8 и сокращение ресурсов.
- Вход, регистрация и профиль содержат информацию о данных и путь к удалению.
  Геолокация требует отдельного объяснения и согласия до запуска отслеживания,
  в том числе при автоматическом восстановлении.
- Тексты карточки, Data safety inventory, иконка 512×512 RGBA, баннер 1024×500 RGB,
  шесть оформленных реальных скриншотов 1080×1920. Текущий набор загрузки:
  `.release/google-play-store-listing-2026-10-17/`, инструкция `UPLOAD-GUIDE.md`.
  Исходники и пересборка графики — `listing/README.md`.
- Публичные страницы опубликованы на отдельном Hosting site:
  - https://auva-70253-courier.web.app/privacy-policy.html
  - https://auva-70253-courier.web.app/delete-account.html
  Проверены HTTP 200, HTML без входа и совпадение байтов с исходниками.
- Контакты: Алишер Варисов, alishervarisov@gmail.com. Владелец подтвердил удаление
  всех связанных персональных данных за 7 дней после проверки владельца аккаунта.
  Ответственный и ручной процесс — `deletion-operations.md`; backend-автоматизация
  удаления не развёртывалась.
- Создан отдельный локальный upload key; существующий debug key сохранён.
  Итоговая сборка с legal URL подписана и проверена:
  `.release/google-play-1.10.13/ZaKi-Courier-1.10.13-play.aab` от корня.
  Все 32 теста прошли, lint без ошибок; запуск release-кода проверен в Android 16.
  Хеш и пределы проверки — в `verification.md`.

## Повторить сборку и подпись

Из `android/` (локальная проверка использует Java 21):

```powershell
$env:GRADLE_USER_HOME = Join-Path (Get-Location) '.gradle-codex'
.\gradlew.bat :app:testDebugUnitTest :app:lintRelease :app:bundleRelease :app:assembleDebug '-PpreparePlayRelease' '-Pkotlin.compiler.execution.strategy=in-process' --max-workers=2 --console=plain
```

Публичные URL заданы в `android/gradle.properties`. В BuildConfig не передаются
секреты. Без signingConfig Gradle выдаёт неподписанный
`app/build/outputs/bundle/release/app-release.aab`.
`-PpreparePlayRelease` отключает production-загрузку R8 mapping в Crashlytics;
без параметра обычная загрузка mapping остаётся включённой.

Из корня репозитория, указав существующий JDK и новый выходной файл:

```powershell
python android/tools/sign_play_bundle.py --jdk 'C:/Program Files/Microsoft/jdk-21.0.12.8-hotspot' --private-dir .release/google-play-private --bundle android/app/build/outputs/bundle/release/app-release.aab --output .release/google-play-1.10.13/ZaKi-Courier-1.10.13-play.aab
```

Инструмент повторно использует существующий upload key и не заменяет выходной
AAB или неполный набор ключевых файлов. Приватный ключ и пароль находятся в
игнорируемой `.release/google-play-private/`; доступ ограничен текущим Windows-
пользователем и SYSTEM. Сохранить ключ и пароль в защищённой резервной копии,
не добавлять в Git и не отправлять в чат. PEM-сертификат публичный.

## Подпись и совместимость

Существующие APK проверены: сертификат **Android Debug**,
SHA-256 `406a5c0a9fd5df9d84d4befde7bb7a777b07de6a16ee6f1684a29db91fb9adf4`.
Google Play не принимает debug-подпись. Новый ключ используется только для
загрузки AAB, без замены прежнего keystore и без изменения установленных APK.

Upload certificate SHA-256:
`67d6dbece76508d021d95daba66972b3de2757c2ee1ffaf998a66db4a0430329`.
Это **не** сертификат app signing: его необходимо получить после настройки
Play App Signing. Добавить app-signing SHA-1/SHA-256 в ограничения Google
Maps/Firebase и проверить сборку из внутреннего трека.

APK из Play с другой подписью не обновит текущую sideload-установку с debug-
сертификатом. Спланировать перенос действующих курьеров и сохранение их данных;
не удалять приложение с действующих устройств автоматически. Подробности:
https://developer.android.com/studio/publish/app-signing

## Что остаётся для выпуска

- [ ] Восстановить разрешённый доступ к Play Console; проверить сохранение текстов,
  загрузить графику и итоговый AAB. Автоматический отказ нельзя обходить другой
  браузерной сессией, API или CLI.
- [ ] Заполнить App access, Data safety, Content rating, Target audience, Ads,
  Financial features, Health/Government и требуемые декларации location/FGS/AD_ID
  по фактическому поведению. Инвентаризация в `data-safety.md` не является
  подтверждением заполненных форм.
- [ ] Предоставить ограниченный аккаунт курьера модератору, без необходимости
  получать SMS на чужой номер и без admin-доступа. Секреты — только в защищённом
  разделе Console, не в Git/материалах карточки.
- [ ] Пройти рабочие сценарии `device-checklist.md`: SMS/анкета, карта, GPS,
  завершение смены, восстановление после перезагрузки, выключенный экран,
  16 KB runtime и установка/обновление через Play.
- [ ] Проверить ручное исполнение удаления тестового аккаунта со всеми связями,
  поставщиками и копиями. Страница email-запроса не заменяет фактическое удаление.
- [ ] Подготовить видео background-location, если запрошено формой Google.
- [ ] Пройти закрытый тест, требуемый Dashboard: минимум 12 подключённых
  тестировщиков непрерывно 14 дней. На момент создания подключено 0.
- [ ] Получить production-доступ и результат модерации; проверить состояние
  аккаунта и недостающие требования перед отправкой.

Кнопка обязательного обновления открывает Play для этого package и игнорирует
старые server APK URL. Не повышать production minVersionCode до доступности
новой версии в Play. После обновления действующему курьеру нужно один раз открыть
главный экран и ознакомиться с объяснением геолокации; до согласия автоматическое
восстановление GPS-трекинга не запускается.

## Материалы и официальные требования

- `verification.md` — результаты, файлы и хеши.
- `store-listing-ru.md`, `graphics/`, `screenshots/` — карточка приложения.
- `privacy-policy.html`, `delete-account.html` — опубликованные исходники.
- `firebase/play-site/README.md` от корня — изолированный Hosting и повторный deploy.
- `../tools/verify_play_bundle.py` — ZIP/подпись и ELF PT_LOAD; не заменяет
  bundletool и тест устройства.
- Target API: https://developer.android.com/google/play/requirements/target-sdk
- 16 KB: https://developer.android.com/guide/practices/page-sizes
- Location: https://support.google.com/googleplay/android-developer/answer/9799150
- Удаление: https://support.google.com/googleplay/android-developer/answer/13327111
- Data safety: https://support.google.com/googleplay/android-developer/answer/10787469
- Графика: https://support.google.com/googleplay/android-developer/answer/9866151

Functions, правила и minVersionCode не менялись. Опубликован отдельный сайт
поддержки. Для съёмки с разрешения владельца использован тестовый аккаунт:
выключена его уже активная смена и по прямой просьбе заменён аватар. Другие
аккаунты и заказы не менялись. Исходные пользовательские изменения сохранены.
