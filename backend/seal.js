"use strict";
// Шифрование писем и ответов Деда Мороза на пути через GitHub Actions.
// Репозиторий публичный, логи и входы workflow видны всем, поэтому через GitHub
// ходит только шифротекст: RSA-OAEP (SHA-256) шифрует случайный ключ AES-256-GCM,
// им шифруются данные. Весь конверт — одна base64-строка.
// Используют и сервер (backend/index.js), и сессия Claude (.github/scripts/santa-seal.mjs).
const crypto = require("crypto");

const OAEP = { padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" };

// Пара ключей: открытый — base64 от DER (SPKI), его удобно передавать строкой; закрытый — PEM
function keygen() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

function seal(data, publicKeyB64) {
  const pub = crypto.createPublicKey({ key: Buffer.from(String(publicKeyB64), "base64"), format: "der", type: "spki" });
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const d = Buffer.concat([c.update(JSON.stringify(data), "utf8"), c.final()]);
  const env = { k: crypto.publicEncrypt({ key: pub, ...OAEP }, key).toString("base64"),
    iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), d: d.toString("base64") };
  return Buffer.from(JSON.stringify(env)).toString("base64");
}

function open(sealed, privateKeyPem) {
  const env = JSON.parse(Buffer.from(String(sealed), "base64").toString("utf8"));
  const key = crypto.privateDecrypt({ key: privateKeyPem, ...OAEP }, Buffer.from(env.k, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(env.iv, "base64"));
  d.setAuthTag(Buffer.from(env.tag, "base64"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(env.d, "base64")), d.final()]).toString("utf8"));
}

module.exports = { keygen, seal, open };
