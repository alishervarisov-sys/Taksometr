# Проверка сборок Google Play

## Обновление Google Play 1.10.25 — 21.11.2026

- Подписанный AAB: `.release/google-play-1.10.25/ZaKi-Courier-1.10.25-play.aab`.
  Package `com.zaki.taksometr`, versionCode `47`, versionName `1.10.25`,
  targetSdk `36`, debuggable `false`. SHA-256
  `eb97138778e39128860164c3c4d98f07797fb748e62f5b7bb9166328f2aa65b4`.
- Повторно использован прежний upload certificate SHA-256
  `67d6dbece76508d021d95daba66972b3de2757c2ee1ffaf998a66db4a0430329`.
  jarsigner, bundletool validate, ZIP CRC и PAGE_ALIGNMENT_16K прошли;
  native `.so` отсутствуют. Все 11 встроенных admin-файлов в AAB совпадают с
  текущими assets, включая `index-BSD-jL6X.js`.
- `testReleaseUnitTest lintRelease bundleRelease -PpreparePlayRelease
  -Pkotlin.incremental=false --max-workers=2`: BUILD SUCCESSFUL in 9m 36s.
  Все 43 теста прошли, lint — 0 ошибок. Проверены configChanges, adjustResize
  и resizeableActivity в манифесте итогового AAB. R8 mapping, русский текст
  изменений, SHA256SUMS и результаты проверок сохранены рядом с AAB.
- Проверка поворота и клавиатуры на устройстве остаётся незавершённой:
  системный интерфейс эмулятора переставал отвечать и после перезагрузки.
  Тестовое приложение удалено, настройки эмулятора восстановлены.
- Через обычный браузер проверены Dashboard и Production 1.10.23 / code 45
  от 14.11.2026. Пользователь попросил самостоятельно загрузить обновление.

## Обновление Google Play 1.10.22 — 31.10.2026

- Package: `com.zaki.taksometr`, versionName `1.10.22`, versionCode `44`,
  minSdk `26`, targetSdk `36`, debuggable `false`.
- Подписанный AAB: `.release/google-play-1.10.22/ZaKi-Courier-1.10.22-play.aab`,
  11 064 140 байт. SHA-256:
  `a3d68e7021d18e0d16ae98c21b81aefa19956822c26b79f87372c659978ce850`.
- Сохранён прежний Play upload certificate SHA-256
  `67d6dbece76508d021d95daba66972b3de2757c2ee1ffaf998a66db4a0430329`.
- Локализация: 145 текстов tg/ru/en для аренды, баланса/переводов, операций,
  уведомлений, графика, итогов дня и Home. Проверены ключи всех шести экранов,
  подстановки, отрицательные копейки, выбор языка при показе сообщений и
  сохранение имён/свободного текста. Язык push синхронизируется только для
  текущего подтверждённого курьера; обновления GPS/баланса не перезапускают RPC.
- Итоговый `testReleaseUnitTest lintRelease bundleRelease -PpreparePlayRelease
  --max-workers=2`: BUILD SUCCESSFUL in 10m 48s; 43 теста, 0 ошибок/падений,
  lint: 0 ошибок, 124 предупреждения. Журнал: `build-final.log` рядом с AAB.
- jarsigner, прежний сертификат, bundletool validate, manifest и ZIP CRC прошли;
  PAGE_ALIGNMENT_16K, native `.so` отсутствуют. В DEX проверены английские и
  таджикские переводы, `preferredLanguage`, `setCourierLanguage`, поля аренды
  и legal URL. Встроенные assets совпадают с `.verification/rental-admin`.
  R8 mapping встроен в AAB, копия и SHA256SUMS сохранены рядом.
- Опубликованы `setCourierLanguage`, `getCourierNotifications`,
  `sendCourierNotification`, `retryCourierNotifications`, `topUpBalance`,
  `reviewBalanceTopUp` и правила. Все шесть Functions ACTIVE, анонимная смена
  языка отклоняется с 401, пустая история с запросом языка отвечает 200.
  Правила совпадают с проверенными исходниками. Серверные переводы и авторизация
  прошли self-test и demo-zaki-rental emulator; отчёты:
  `.release/localization-2026-10-31/`.
- Подписанный AAB в Play Console агентом не загружался и через Play не
  устанавливался. Переключение языков и push на телефоне требуют проверки после
  установки. Курьеры, балансы, настройки аренды и minVersionCode не менялись
  проверками. Веб-админка в этом выпуске не перепубликовывалась.

## Обновление Google Play 1.10.21 — 31.10.2026

- Package: `com.zaki.taksometr`, versionName `1.10.21`, versionCode `43`,
  minSdk `26`, targetSdk `36`, debuggable `false`.
- Подписанный AAB: `.release/google-play-1.10.21/ZaKi-Courier-1.10.21-play.aab`,
  11 046 358 байт. SHA-256:
  `81a17663de637eb67a42fa11003df11683059580267d553dcd161ef641805eb1`.
- Повторно использован прежний upload certificate SHA-256
  `67d6dbece76508d021d95daba66972b3de2757c2ee1ffaf998a66db4a0430329`.
- `testReleaseUnitTest lintRelease bundleRelease -PpreparePlayRelease
  -Pkotlin.incremental=false`: BUILD SUCCESSFUL in 16m 4s; 39 тестов,
  0 ошибок/падений; lint — 0 ошибок. Проверены jarsigner, сертификат, bundletool
  validate, manifest, ZIP CRC, PAGE_ALIGNMENT_16K; native `.so` отсутствуют.
- В DEX проверены поля аренды, `SCOOTER_RENTAL`, экран аренды и публичные legal
  URL. Встроенная админка побайтно совпадает с опубликованной сборкой
  `index-CHlr0unw.js`; устаревшие встроенные JS удалены. R8 mapping встроен в AAB,
  отдельная копия, release notes и `SHA256SUMS.txt` находятся рядом с файлом.
- Три rental Functions, два обработчика уведомлений и правила опубликованы.
  Все пять Functions ACTIVE, callables отклоняют анонимные запросы с HTTP 401;
  минутный планировщик ENABLED в Asia/Dushanbe, первые запуски завершились `ok`.
  Опубликованные правила совпадают с проверенными исходниками. Админка:
  `https://zakitaksometr.web.app/couriers`, Hosting version `f13108d8210b0d5b`;
  все 15 прежних загрузок и конфигурация Hosting сохранены. Подробности:
  `.release/rental-2026-10-31/`.
- В Play Console файл не загружался: загрузку выполняет владелец. Подписанный
  AAB через Play не устанавливался, delivery rental push на телефоне пока не
  проверялся. Никакому курьеру аренда этой публикацией не включалась;
  minVersionCode не менялся. Crashlytics mapping upload отключён для подготовки.

## Обновление Google Play 1.10.20 — 27.10.2026

- Package: `com.zaki.taksometr`, versionName `1.10.20`, versionCode `42`,
  minSdk `26`, targetSdk `36`, debuggable `false`.
- Подписанный AAB: `.release/google-play-1.10.20/ZaKi-Courier-1.10.20-play.aab`,
  12 114 446 байт. SHA-256:
  `a4259415f7a862235e0a0a6e9c1ed3398002497a47230992bcda3ff117be9249`.
- Повторно использован прежний Play upload certificate SHA-256
  `67d6dbece76508d021d95daba66972b3de2757c2ee1ffaf998a66db4a0430329`.
- `testReleaseUnitTest lintRelease bundleRelease -PpreparePlayRelease
  -Pkotlin.incremental=false`: BUILD SUCCESSFUL in 5m 58s; 39 тестов,
  0 ошибок/падений; lint — 0 ошибок, 127 предупреждений.
- Подпись jarsigner и bundletool 1.18.2 validate успешны. ZIP целый,
  конфигурация PAGE_ALIGNMENT_16K, native `.so` отсутствуют. Это не runtime-тест
  на устройстве с 16 KB страницами.
- Итоговый AAB содержит новую политику запуска GPS, прежние legal URL и график
  смен. Встроенная админка побайтно совпадает с AAB 1.10.19. Проверены основной
  package и отсутствие отключения Crashlytics/Analytics из тестовой копии.
- R8 mapping включён в AAB и также сохранён рядом как `mapping.txt`; там же
  находятся `release-notes-ru.txt`, SHA256SUMS, manifest, конфигурация, журналы
  проверок и `final-artifact.json`.
- Исправление проверено на HONOR LNA-LX2 / Android 16 (API 36) в отдельной
  debug-копии: три холодных запуска, пять возвратов, работа в фоне и обновления
  геолокации на сервере. Подробности и пределы — `../TRACKING_RECOVERY_CHECKLIST.md`.
  Итоговый подписанный release AAB через Google Play ещё не устанавливался.
- В Play Console пакет не загружался; загрузку выполняет владелец. Production
  minVersionCode и серверные настройки не менялись. Загрузка mapping в
  Crashlytics отключена только для подготовки сборки.

## Обновление Google Play 1.10.19 — 26.10.2026

- Package: `com.zaki.taksometr`, versionName `1.10.19`, versionCode `41`, targetSdk `36`, debuggable `false`.
- Подписанный AAB: `.release/google-play-1.10.19/ZaKi-Courier-1.10.19-play.aab`, 12 114 044 байт.
- SHA-256: `87cbf294927c04cd97f1835da448870529c0f8baeb8d7ec33e6db278dbf77599`.
- Повторно использован прежний Play upload certificate SHA-256 `67d6dbece76508d021d95daba66972b3de2757c2ee1ffaf998a66db4a0430329`.
- `testReleaseUnitTest lintRelease bundleRelease -PpreparePlayRelease -Pkotlin.incremental=false`: BUILD SUCCESSFUL in 7m 31s; 36 тестов, 0 ошибок/падений; lint без ошибок, 127 предупреждений.
- После обновления встроенных assets выполнен дополнительный `bundleRelease -PpreparePlayRelease -Pkotlin.incremental=false`: BUILD SUCCESSFUL in 2m 19s; lintVital успешен, Kotlin/R8 без изменений.
- Подпись jarsigner и bundletool validate успешны; ZIP целый, конфигурация PAGE_ALIGNMENT_16K, native `.so` отсутствуют.
- В DEX итогового AAB подтверждены строки графика смен, коллекция `courierSchedules` и обе действующие legal URL. Все пять файлов актуальной встроенной админки совпадают с опубликованным веб-билдом побайтно.
- Рядом с AAB сохранены `mapping.txt`, `release-notes-ru.txt`, `SHA256SUMS.txt`, результаты сборки, manifest, конфигурация, аудит и `final-artifact.json`.
- Сборка содержит общий недельный график с выделением текущего курьера, плашку назначенной смены, обновлённую встроенную админку и изменения чатов после 1.10.17.
- Две функции графика и правила Firestore опубликованы; функции ACTIVE, анонимные запросы отклоняются с HTTP 401. Веб-админка опубликована на `https://zakitaksometr.web.app/courier-schedule`, bundle `index-B0EnR2TA.js`; все 14 загрузок сохранены и доступны.
- В Play Console сборка не загружалась: владелец выполняет публикацию сам. Новая проверка на устройстве/внутреннем треке не выполнялась. Production minVersionCode, курьеры, назначения смен и права администраторов не менялись. Crashlytics mapping upload отключён для подготовки.

Ниже сохранены результаты предыдущих выпусков.

Приложение **ZaKi — для курьеров**, `com.zaki.taksometr`, 1.10.13 / code 35.
Разработчик: Алишер Варисов, alishervarisov@gmail.com.
Публикация в Google Play ещё не выполнена.

## Итоговый файл

`.release/google-play-1.10.13/ZaKi-Courier-1.10.13-play.aab` от корня репозитория.
**Подписан отдельным upload key**, 10,114,986 байт.
SHA-256:

```text
48942c6c92f4b5a7af563f63cab7a45cd25ae6aebf9cabba8c13c33aa0375bcf
```

`jarsigner -verify`: jar verified. Сертификат самоподписанный, RSA 3072,
SHA256withRSA, действителен до 04.03.2054; предупреждения JAR о публичной цепочке
доверия и отсутствии timestamp ожидаемы для такого upload certificate.
SHA-256 сертификата:
`67d6dbece76508d021d95daba66972b3de2757c2ee1ffaf998a66db4a0430329`.
Это не сертификат app signing Google Play.

Ключ и пароль находятся только в игнорируемой `.release/google-play-private/`;
ACL проверен: текущий Windows-пользователь и SYSTEM. В материалы включён только
публичный PEM-сертификат. Временный файл пароля bundletool удалён.
Старый debug keystore и APK не заменялись. Существующие APK имеют другую подпись;
APK из Play не обновит их напрямую при другом app-signing сертификате.

## Сборка и статические проверки

Финальный прогон: **BUILD SUCCESSFUL in 8m 37s**, 110 tasks, 39 executed,
71 up-to-date. Журнал `.verification-play-public-urls.log` в корне.
Из `android/`, GRADLE_USER_HOME=`android/.gradle-codex`:

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:lintRelease :app:bundleRelease :app:assembleDebug '-PpreparePlayRelease' '-Pkotlin.compiler.execution.strategy=in-process' --max-workers=2 --console=plain
```

- 32 JVM-теста / 6 suites, 0 failures, 0 errors.
- Release lint: 0 ошибок, 117 предупреждений, 4 подсказки; проверки не подавлялись.
  Основные предупреждения: UseKtx, GradleDependency, HardcodedText, DefaultLocale.
- Kotlin-компиляция и R8 release успешны; debug APK собран.
- bundletool 1.18.2 validate итогового подписанного AAB: exit code 0.
- Проверены package, versionCode=35, versionName=1.10.13, targetSdk=36,
  debuggable=false в манифесте самого AAB.
- Обе опубликованные legal URL найдены в DEX итогового AAB.
- BundleConfig: PAGE_ALIGNMENT_16K; native .so внутри AAB отсутствуют.
  ZIP CRC и ELF/ZIP аудит прошли. Это не 16 KB runtime-тест.
- Gradle 8.11.1 SHA-256:
  `f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6`.
- bundletool 1.18.2 SHA-256:
  `378b5434cd1378bef6b2bc527b8c7f0ff2584b273830335bce54d6d0813c8584`,
  проверен по официальному digest релиза Google.
- Python-синтаксис трёх инструментов проверен. Подготовщик Hosting выполнен;
  staging содержит ровно четыре публичных HTML, без ключей/внутренних документов.

## Проверка Android 16

Pixel_8_API_36, API 36, PAGE_SIZE=4096, разрешение 1080×1920.
Из итогового подписанного AAB bundletool создал universal APK с release-кодом.
Для обновления уже установленного приложения в эмуляторе локальный тестовый APK
подписан существующим debug key; совпадение сертификатов проверено до `install -r`.
Данные эмулятора не удалялись. Загружаемый в Play AAB использует отдельный upload
key. Этот локальный APK не является результатом Play App Signing.

Cold start: Status ok, MainActivity, TotalTime 3928 ms. Открылись вход, SMS-форма
и диалог данных с действием «Политика конфиденциальности». До входа сервисы
GPS-трекинга в dumpsys не наблюдались. Номер/пароль/паспорт не вводились, SMS не
отправлялась; проверки входа и работы курьера не выполнялись.

При загрузке эмулятора появлялся ANR **System UI**, не процесса приложения.
После Wait интерфейс приложения работал. Это ограничивает доказательность
проверки эмулятора; не считать полным прохождением device-checklist.

Два PNG 1080×1920 сняты с release-кода без перерисовки/ретуши и персональных
данных, визуально проверены. Иконка 512×512 и баннер 1024×500 — RGB PNG,
без альфа-канала, визуально проверены.

## Публичные страницы

Отдельный Hosting site `auva-70253-courier`, проект `auva-70253`; deploy завершён.
Оба URL возвращают HTTP 200 и HTML без входа; байты совпали с исходниками:

- https://auva-70253-courier.web.app/privacy-policy.html
- https://auva-70253-courier.web.app/delete-account.html

Правила подтверждены владельцем: Алишер Варисов выполняет удаление всех связанных
персональных данных за 7 дней после проверки владельца аккаунта; персональные
копии не сохраняются. Автоматическое удаление backend не добавлено; ручное
исполнение и поставщиков нужно проверить по `deletion-operations.md`.
Существующий admin Hosting, APK-загрузки, Functions, правила, данные и production
minVersionCode не изменялись. Mapping в Crashlytics в режиме подготовки не загружен.

## Что не проверено / не завершено

- Play App Signing и его сертификаты/ограничения Maps/Firebase, установка из Play.
- SMS/auth/анкета, карта, активные доставки, GPS/boot/экран выключен, 16 KB runtime,
  Android 8/14/15, большие шрифты и темы; см. `device-checklist.md`.
- Реальный запрос удаления со всеми связанными данными, поставщиками и копиями.
- Доступ модератора, анкеты контента, загрузка AAB и графики, модерация.
- Браузерный доступ к Console заблокирован автоматической проверкой; обход
  запрещён. Создание приложения подтверждено, сохранение описаний не подтверждено.
- Dashboard требует минимум 12 тестировщиков непрерывно 14 дней закрытого теста;
  на момент создания 0. Не подменять тест фиктивными аккаунтами.

Старый неподписанный контрольный AAB сохранён отдельно с исходным хешем
`0a631047a5741dc44a5b5aac8e92f3785d0e64434d8e48b64719c2520ec4489f`.
Для загрузки использовать только итоговый `*-play.aab` после продолжения настройки.

## Дополнительная проверка оформления — 17.10.2026

Текущая графика обновлена отдельно от AAB: иконка теперь 32-bit RGBA (альфа
непрозрачна), баннер RGB 1024×500, шесть PNG 1080×1920 для телефона.
Визуальная проверка и размеры — `listing/validation.json`, готовый набор —
`.release/google-play-store-listing-2026-10-17/`. AAB не пересобирался и не менялся.

Вход предоставленного и подтверждённого тестового курьера проверен без SMS;
главный экран, Google Maps с загруженными тайлами, статистика по дням,
настройки языка/темы и смена фото профиля работают. Личный аватар заменён на
созданный imagegen портрет вымышленного курьера по прямой просьбе владельца.
Его уже активная смена выключена до съёмки; после съёмки выполнен выход.
Рабочие заказы не принимались, другие аккаунты и заказы не менялись.
Это расширяет первоначальный smoke check, но не заменяет полный GPS/boot,
16 KB runtime, Play App Signing и модерацию.

## Google Play release 1.10.17 — 20.10.2026

- Package: `com.zaki.taksometr`, versionName `1.10.17`, versionCode `39`.
- Signed AAB: `.release/google-play-1.10.17/ZaKi-Courier-1.10.17-play.aab`.
- SHA-256: `2a4e213f05c35c566ac95d65f163e865328322d451da4993768293683a1b79fd`.
- Existing Play upload certificate reused; jarsigner verification passed.
- `testDebugUnitTest lintRelease bundleRelease -PpreparePlayRelease`: BUILD SUCCESSFUL; 32 tests, zero failures/errors; lint zero errors (121 warnings, 6 hints).
- Bundle ZIP/ELF audit passed; no native libraries packaged. Device and Play installation checks remain outstanding.
- Release includes current courier chats, private media and delivery/location cards from the working tree.
- Release directory also contains `mapping.txt` and `release-notes-ru.txt`.
- Crashlytics mapping upload disabled for preparation. Production minVersionCode unchanged.
- Not uploaded/published: previously recorded Play Console access rejection remains unresolved; see `console-status.md`. Content/Data safety and privacy disclosures must be reviewed for chat media before submission.
