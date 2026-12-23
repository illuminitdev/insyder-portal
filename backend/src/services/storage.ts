import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getEnv } from "../config/env.js";

let cachedClient: S3Client | null = null;

export function isStorageConfigured(): boolean {
  const env = getEnv();
  return Boolean(
    env.AWS_ACCESS_KEY_ID.trim() &&
      env.AWS_SECRET_ACCESS_KEY.trim() &&
      env.AWS_ENDPOINT_URL_S3.trim() &&
      env.STORAGE_BUCKET.trim(),
  );
}

function getS3Client(): S3Client {
  if (cachedClient) return cachedClient;
  const env = getEnv();
  if (!isStorageConfigured()) {
    throw new Error("Object storage is not configured (missing AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_ENDPOINT_URL_S3)");
  }
  cachedClient = new S3Client({
    region: env.AWS_REGION.trim() || "ap-southeast-1",
    endpoint: env.AWS_ENDPOINT_URL_S3.trim(),
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.AWS_ACCESS_KEY_ID.trim(),
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY.trim(),
    },
  });
  return cachedClient;
}

export async function uploadResourceObject(input: {
  key: string;
  body: Buffer;
  contentType: string;
}): Promise<void> {
  const env = getEnv();
  await getS3Client().send(
    new PutObjectCommand({
      Bucket: env.STORAGE_BUCKET.trim(),
      Key: input.key,
      Body: input.body,
      ContentType: input.contentType,
    }),
  );
}

export async function deleteResourceObject(key: string): Promise<void> {
  const env = getEnv();
  await getS3Client().send(
    new DeleteObjectCommand({
      Bucket: env.STORAGE_BUCKET.trim(),
      Key: key,
    }),
  );
}

export async function downloadResourceObject(key: string): Promise<Buffer> {
  const env = getEnv();
  const res = await getS3Client().send(
    new GetObjectCommand({
      Bucket: env.STORAGE_BUCKET.trim(),
      Key: key,
    }),
  );
  if (!res.Body) {
    throw new Error("Empty object body returned from storage");
  }
  const bytes = await res.Body.transformToByteArray();
  return Buffer.from(bytes);
}

export async function getPresignedDownloadUrl(input: {
  key: string;
  fileName: string;
  expiresInSeconds?: number;
  disposition?: "attachment" | "inline";
}): Promise<string> {
  const env = getEnv();
  const safeName = input.fileName.replace(/["\r\n]/g, "_");
  const disp = input.disposition ?? "attachment";
  return getSignedUrl(
    getS3Client(),
    new GetObjectCommand({
      Bucket: env.STORAGE_BUCKET.trim(),
      Key: input.key,
      ResponseContentDisposition: `${disp}; filename="${safeName}"`,
    }),
    { expiresIn: input.expiresInSeconds ?? 900 },
  );
}
