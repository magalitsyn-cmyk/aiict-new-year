#!/usr/bin/env bash
# Разворачивает серверную часть в Yandex Cloud (идемпотентно):
#   YDB serverless (база) → таблица в Document API → Cloud Function (API) → таймер для ежедневных уведомлений.
# Требует: YC_SA_JSON (авторизованный ключ сервисного аккаунта), YC_FOLDER_ID,
#          AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (статический ключ того же аккаунта), BUCKET.
set -euo pipefail

DB=aiict
FN=aiict-api
TRIGGER=aiict-daily
SITE_URL="https://${BUCKET}.website.yandexcloud.net/"

echo "::group::Установка yc CLI"
curl -sSL https://storage.yandexcloud.net/yandexcloud-yc/install.sh | bash -s -- -i "$HOME/yc" -n >/dev/null
export PATH="$HOME/yc/bin:$PATH"
umask 077
printf '%s' "$YC_SA_JSON" > "$RUNNER_TEMP/sa.json"
yc config set service-account-key "$RUNNER_TEMP/sa.json"
yc config set folder-id "$YC_FOLDER_ID"
SA_ID=$(jq -r .service_account_id "$RUNNER_TEMP/sa.json")
yc --version
echo "::endgroup::"

echo "::group::База данных YDB serverless"
if ! yc ydb database get --name "$DB" >/dev/null 2>&1; then
  yc ydb database create --name "$DB" --serverless --description "Адвент-календарь ИИЦТ"
fi
for i in $(seq 1 60); do
  st=$(yc ydb database get --name "$DB" --format json | jq -r .status)
  [ "$st" = "RUNNING" ] && break
  echo "Статус базы: $st, ждём…"; sleep 5
done
# Лимит пропускной способности serverless-базы: при низком лимите опрос чата всеми участниками
# упирается в него, и запросы получают «ошибку сервера». Если лимит задан и ниже 1000 RU/s —
# поднимаем; если не задан (без ограничения) — не трогаем. Оплата — по факту запросов.
SLS=$(yc ydb database get --name "$DB" --format json | jq -c '.serverless_database // {}')
echo "Настройки serverless: $SLS"
RCU=$(jq -r '.throttling_rcu_limit // 0' <<<"$SLS")
if [ "$RCU" -gt 0 ] && [ "$RCU" -lt 1000 ]; then
  yc ydb database update --name "$DB" --sls-throttling-rcu 1000 >/dev/null \
    && echo "Лимит RU/s: $RCU → 1000" || echo "::warning::Не удалось изменить лимит RU/s базы — проверьте в консоли (YDB → $DB)"
fi
DOCAPI=$(yc ydb database get --name "$DB" --format json | jq -r .document_api_endpoint)
echo "Document API: $DOCAPI"
if ! aws dynamodb describe-table --table-name aiict --endpoint-url "$DOCAPI" >/dev/null 2>&1; then
  aws dynamodb create-table --table-name aiict --endpoint-url "$DOCAPI" \
    --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S \
    --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE >/dev/null
  echo "Таблица создана"
fi
echo "::endgroup::"

echo "::group::Cloud Function"
yc serverless function get --name "$FN" >/dev/null 2>&1 || yc serverless function create --name "$FN" --description "API адвент-календаря ИИЦТ"
yc serverless function allow-unauthenticated-invoke --name "$FN" >/dev/null
FID=$(yc serverless function get --name "$FN" --format json | jq -r .id)

PKG="$RUNNER_TEMP/fn"
rm -rf "$PKG" && mkdir -p "$PKG"
cp backend/index.js backend/store.js backend/santa.js backend/seal.js backend/quiz.js backend/kino.js backend/package.json "$PKG/"
cp data.js "$PKG/data.js"
(cd "$PKG" && zip -qr ../fn.zip .)

# Секрет для ответов Деда Мороза от нейросети (.github/workflows/santa-replies.yml выводит его так же)
SANTA_SECRET=$(printf %s "aiict-santa:$AWS_SECRET_ACCESS_KEY" | sha256sum | cut -d' ' -f1)
ENV_VARS="SANTA_SECRET=$SANTA_SECRET,DOCAPI_ENDPOINT=$DOCAPI,DB_ACCESS_KEY_ID=$AWS_ACCESS_KEY_ID,DB_SECRET_ACCESS_KEY=$AWS_SECRET_ACCESS_KEY,SITE_URL=$SITE_URL,BUCKET=$BUCKET"
deploy_version() {
  yc serverless function version create --function-name "$FN" --runtime "$1" --entrypoint index.handler \
    --memory 128m --execution-timeout 20s --source-path "$RUNNER_TEMP/fn.zip" --environment "$ENV_VARS" >/dev/null
}
deploy_version nodejs22 || { echo "nodejs22 недоступен, пробуем nodejs18"; deploy_version nodejs18; }
echo "Функция: $FID"
echo "::endgroup::"

echo "::group::Таймер ежедневных уведомлений (09:30 МСК, каждый день)"
CRON='30 6 ? * * *'
CUR=$(yc serverless trigger get --name "$TRIGGER" --format json 2>/dev/null | jq -r '.rule.timer.cron_expression // empty' || true)
if [ -n "$CUR" ] && [ "$CUR" != "$CRON" ]; then
  yc serverless trigger delete --name "$TRIGGER" >/dev/null
  echo "Старый таймер ($CUR) удалён"
  CUR=""
fi
if [ -z "$CUR" ]; then
  yc serverless trigger create timer --name "$TRIGGER" --cron-expression "$CRON" \
    --invoke-function-id "$FID" --invoke-function-service-account-id "$SA_ID" >/dev/null
  echo "Таймер создан: $CRON (UTC)"
fi
# Разовое уведомление 2 декабря 2026 в 10:30 МСК (07:30 UTC) — запуск новой рассылки
if ! yc serverless trigger get --name aiict-once-1202 >/dev/null 2>&1; then
  yc serverless trigger create timer --name aiict-once-1202 --cron-expression '30 7 2 12 ? 2026' \
    --invoke-function-id "$FID" --invoke-function-service-account-id "$SA_ID" >/dev/null && echo "Разовый таймер 02.12 10:30 МСК создан" || echo "::warning::Разовый таймер не создан"
fi
echo "::endgroup::"

rm -f "$RUNNER_TEMP/sa.json"
echo "API_URL=https://functions.yandexcloud.net/$FID" >> "$GITHUB_ENV"
