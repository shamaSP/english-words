# Сторонні складники та атрибуція

Власний код і матеріали проєкту — див. [LICENSE](LICENSE) (усі права захищені).
Нижче — сторонні дані й ресурси, які входять у репозиторій, і умови, на яких вони використовуються.

| Складник | Де в репозиторії | Джерело | Умови |
|---|---|---|---|
| CEFR-J Wordlist 1.5 | `content/sources/cefrj-1.5/` | Yukio Tono, Tokyo University of Foreign Studies; копія з [olp-en-cefrj](https://github.com/openlanguageprofiles/olp-en-cefrj) | Дослідницьке й комерційне використання без оплати за умови цитування; © Tono Laboratory, TUFS. Деталі — `ATTRIBUTION.md` у теці. |
| Britfone 3.0.1 | `content/sources/britfone-3.0.1/` → транскрипції на картках | [JoseLlarena/Britfone](https://github.com/JoseLlarena/Britfone) | MIT, © 2017 Jose Llarena |
| Wiktionary | поле `provenance` транскрипцій | [en.wiktionary.org](https://en.wiktionary.org) | CC BY-SA 4.0 (звірка вимови) |
| Озвучка слів (en-GB, uk-UA) | `content/assets/media/audio/` | Google Gemini TTS, голос Sulafat | Згенеровано для проєкту; голос синтезовано ШІ |
| Озвучка термінів груп | `content/assets/media/audio/` (provider `piper`) | [Piper](https://github.com/rhasspy/piper), голос `en_GB-alan-medium` | Ліцензію набору даних голосу перевіряємо; у разі невідповідності аудіо буде перегенеровано |
| Шрифт Inter | npm-залежність застосунку | [rsms/inter](https://github.com/rsms/inter) | SIL Open Font License 1.1 |
| npm-бібліотеки | `pnpm-lock.yaml` | npm | Ліцензії кожного пакета; повний перелік — `pnpm licenses list` |

Піктограми слів (`content/pictograms/pen/`) створено для проєкту й належать власнику — див. README в теці.

Цитування CEFR-J, яке вимагає джерело:

> The CEFR-J Wordlist Version 1.5. Compiled by Yukio Tono, Tokyo University of Foreign Studies.
> Retrieved from http://www.cefr-j.org/download.html.
