# Новогодний сайт Центра ИИЦТ

Новогодний сайт Центра «Искусственный интеллект и цифровые технологии» (ИИЦТ).

Статический сайт без сборки: `index.html`, `style.css`, `script.js`.
Включает поздравление, обратный отсчёт до Нового года и анимированный снегопад.

## Локальный запуск

```bash
python3 -m http.server 8000
```

## Публикация

Подходит для GitHub Pages: Settings → Pages → Deploy from branch → `main` / root.

## Деплой в Yandex Cloud

Workflow `.github/workflows/deploy-yandex.yml` загружает сайт в Yandex Object Storage
при каждом пуше в `main` (или вручную: Actions → Deploy to Yandex Object Storage → Run workflow).

Нужно один раз:
1. Создать бакет (по умолчанию `aiict-new-year`) с публичным доступом на чтение объектов
   и включить хостинг с главной страницей `index.html`.
2. Создать сервисный аккаунт с ролью `storage.editor` и статический ключ доступа.
3. Добавить секреты репозитория `YC_ACCESS_KEY_ID` и `YC_SECRET_ACCESS_KEY`.
   Другое имя бакета задаётся переменной репозитория `YC_BUCKET`.

Сайт будет доступен по адресу `https://<бакет>.website.yandexcloud.net`.
