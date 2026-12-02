"use strict";
// Хранилище «ключ — сортировочный ключ» (одна таблица pk/sk).
// В облаке — YDB serverless через Document API (совместим с DynamoDB), локально — память.

function memoryStore() {
  const m = new Map();
  const k = (pk, sk) => pk + "\u0000" + sk;
  const clone = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);
  return {
    async get(pk, sk) { return clone(m.get(k(pk, sk))); },
    async put(item, { ifNotExists } = {}) {
      if (ifNotExists && m.has(k(item.pk, item.sk))) { const e = new Error("exists"); e.code = "EXISTS"; throw e; }
      m.set(k(item.pk, item.sk), clone(item));
    },
    async del(pk, sk) { m.delete(k(pk, sk)); },
    async query(pk, { after, limit = 1000, desc = false } = {}) {
      let items = [...m.values()].filter((i) => i.pk === pk && (after == null || i.sk > after));
      items.sort((a, b) => (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0));
      if (desc) items.reverse();
      return clone(items.slice(0, limit));
    },
  };
}

function ydbStore() {
  const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
  const { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
  const TableName = process.env.TABLE || "aiict";
  // Serverless YDB при всплеске запросов (все в чате опрашивают его каждые 4 с) отвечает
  // «throttled/overloaded» — повторяем с нарастающей паузой, а не отдаём «ошибку сервера»
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({
    region: "ru-central1",
    maxAttempts: 6,
    endpoint: process.env.DOCAPI_ENDPOINT,
    credentials: { accessKeyId: process.env.DB_ACCESS_KEY_ID, secretAccessKey: process.env.DB_SECRET_ACCESS_KEY },
  }), { marshallOptions: { removeUndefinedValues: true } });

  return {
    async get(pk, sk) { return (await db.send(new GetCommand({ TableName, Key: { pk, sk } }))).Item || null; },
    async put(item, { ifNotExists } = {}) {
      try {
        await db.send(new PutCommand({ TableName, Item: item,
          ...(ifNotExists ? { ConditionExpression: "attribute_not_exists(pk)" } : {}) }));
      } catch (e) {
        if (e.name === "ConditionalCheckFailedException") { const x = new Error("exists"); x.code = "EXISTS"; throw x; }
        throw e;
      }
    },
    async del(pk, sk) { await db.send(new DeleteCommand({ TableName, Key: { pk, sk } })); },
    async query(pk, { after, limit = 1000, desc = false } = {}) {
      const items = [];
      let ExclusiveStartKey;
      do {
        const r = await db.send(new QueryCommand({
          TableName,
          KeyConditionExpression: after != null ? "pk = :pk AND sk > :after" : "pk = :pk",
          ExpressionAttributeValues: after != null ? { ":pk": pk, ":after": after } : { ":pk": pk },
          ScanIndexForward: !desc, Limit: limit - items.length, ExclusiveStartKey,
        }));
        items.push(...(r.Items || []));
        ExclusiveStartKey = r.LastEvaluatedKey;
      } while (ExclusiveStartKey && items.length < limit);
      return items;
    },
  };
}

module.exports = process.env.DOCAPI_ENDPOINT ? ydbStore() : memoryStore();
