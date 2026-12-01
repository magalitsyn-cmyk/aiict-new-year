"use strict";
// Точка входа Yandex Cloud Function (HTTP-вызов публичной функции)
const { createGame } = require("./game");
const s3Storage = require("./storage-s3");

const game = createGame(s3Storage({
  bucket: process.env.DATA_BUCKET,
  accessKeyId: process.env.S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
}), { guessFrom: process.env.GUESS_FROM, revealAt: process.env.REVEAL_AT });

module.exports.handler = async (event) => {
  const body = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body;
  const res = await game.handle({
    method: event.httpMethod, query: event.queryStringParameters || {}, body,
  });
  return {
    statusCode: res.status, headers: res.headers,
    body: res.binary ? res.body.toString("base64") : res.body,
    isBase64Encoded: !!res.binary,
  };
};
