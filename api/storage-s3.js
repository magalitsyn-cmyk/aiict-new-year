"use strict";
// Хранилище в Yandex Object Storage (S3-совместимый API)
const {
  S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, DeleteObjectCommand,
} = require("@aws-sdk/client-s3");

module.exports = function s3Storage({ bucket, accessKeyId, secretAccessKey, endpoint = "https://storage.yandexcloud.net" }) {
  const s3 = new S3Client({
    region: "ru-central1", endpoint, credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
  return {
    async list(prefix) {
      const keys = [];
      let token;
      do {
        const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of r.Contents || []) keys.push(o.Key);
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
    async get(key) {
      try {
        const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from(await r.Body.transformToByteArray());
      } catch (e) {
        if (e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) return null;
        throw e;
      }
    },
    async put(key, body, type) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: type }));
    },
    async del(key) { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); },
  };
};
