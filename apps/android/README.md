# @ew/android — Android-застосунок «Вивчення слів» (ADR-0016, D-55)

Capacitor-оболонка над сайтом production (`https://english-words.sshamap.workers.dev`).
Усе, що змінюється на сайті після Deploy, одразу є і в застосунку; новий APK потрібен лише при зміні нативної частини.

| Файл | Що це |
|---|---|
| `capacitor.config.json` | `appId` `app.englishwords.student` (не змінювати), адреса сайту, сторінка «немає зв'язку» |
| `www/offline.html` | сторінка, коли сайт не відкрився (немає інтернету) |
| `android/` | нативний проєкт (згенеровано `cap add android`, далі правиться вручну: підпис, версії, іконки, заборона хмарних копій) |
| `.github/workflows/android-apk.yml` | збірка APK у GitHub Actions |

## 1. Ключ підпису — один раз, на комп'ютері власника

APK, підписаний іншим ключем, не встановиться поверх попереднього. Тому ключ створюється **один раз** і зберігається.
Потрібен лише `openssl` (той самий, що для резервних копій, `ops/backup/README.md`).

```bash
mkdir -p ~/english-words-android-key && cd ~/english-words-android-key
openssl req -x509 -newkey rsa:4096 -sha256 -days 10000 -nodes \
  -subj "/CN=Vyvchennia sliv" -keyout key.pem -out cert.pem
openssl pkcs12 -export -inkey key.pem -in cert.pem -name vyvchennia -out release.p12
# openssl двічі попросить пароль — придумайте надійний і збережіть у менеджері паролів
rm key.pem
```

- Файл `release.p12` і пароль — у менеджер паролів **і** другу копію окремо (наприклад, на флешку). Втрата = учні перевстановлюють застосунок.
- Ніколи не надсилати ключ у чат, пошту, git.

## 2. Секрети в GitHub

Settings → Secrets and variables → Actions → New repository secret:

| Секрет | Значення |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | вміст файлу в base64: `base64 -w0 release.p12` (Linux) або `base64 -i release.p12` (macOS) |
| `ANDROID_KEYSTORE_PASSWORD` | пароль із кроку 1 |
| `ANDROID_KEY_ALIAS` | `vyvchennia` |
| `ANDROID_KEY_PASSWORD` | той самий пароль із кроку 1 |

Або з терміналу (GitHub CLI): `base64 -w0 release.p12 | gh secret set ANDROID_KEYSTORE_BASE64`, далі `gh secret set ANDROID_KEYSTORE_PASSWORD` тощо.

## 3. Зібрати APK

Actions → **Android APK** → Run workflow (гілка `main`). Через ~5 хв у прогоні є артефакт **vyvchennia-sliv-apk** (zip) — усередині `vyvchennia-sliv-0.1.N.apk`.
Без секретів збирається `…-debug.apk` — лише для перевірки, оновлюватися поверх він не буде.

## 4. Встановити на телефон (інструкція для учня)

1. Отримати файл `vyvchennia-sliv-0.1.N.apk` (Telegram, Google Drive тощо) і відкрити його на телефоні.
2. Android попросить дозволити встановлення з цього джерела (Telegram / Файли / Chrome) → «Дозволити».
3. «Встановити». Якщо Google Play Protect попереджає про невідомого розробника → «Усе одно встановити».
4. Відкрити «Вивчення слів» і увійти тим самим логіном і паролем, що на сайті.

Оновлення — так само відкрити новий APK і «Оновити»; дані на сервері не губляться.
Потрібен Android 7.0 або новіший. iPhone — лише сайт.

## 5. Перевірка нової версії на телефоні

- [ ] Відкривається HOME з деревом; без адресного рядка браузера.
- [ ] Вхід логіном і паролем; після перезапуску застосунку вхід зберігся.
- [ ] «Вчити»: картки, озвучка, гра, вибір слів, перевірка.
- [ ] «Ігри»: усі 5 ігор, звук, дотик.
- [ ] Системна кнопка «Назад» повертає на попередній екран; коли повертатися вже нікуди — закриває застосунок.
- [ ] Режим польоту → закрити й відкрити застосунок → «Немає зв'язку з інтернетом»; увімкнути інтернет → «Спробувати ще» → сайт.

## 6. Локально (розробникам)

Потрібні Node 22, JDK 21, Android SDK (platform 36, build-tools 36).

```bash
pnpm --filter @ew/android sync          # конфіг і www → android/
cd apps/android/android
echo "sdk.dir=$ANDROID_HOME" > local.properties
./gradlew assembleDebug                 # app/build/outputs/apk/debug/app-debug.apk
```

Capacitor 8.3 (не 9.x): 9.x вимагає Node ≥ 24 — ADR-0016.
