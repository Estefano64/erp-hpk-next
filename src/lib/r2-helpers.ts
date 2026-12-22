// Helpers para generar URLs firmadas y manejar objetos en R2.
// Las URLs firmadas son la ÚNICA vía de acceso a archivos (no hay acceso público).
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  CopyObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "crypto";
import {
  getR2Client,
  getR2Bucket,
  UPLOAD_URL_EXPIRES_SECONDS,
  DOWNLOAD_URL_EXPIRES_SECONDS,
} from "./r2";

// Sanitiza el filename para uso como último segmento de key en R2.
// Mantiene letras, números, punto, guion y guion bajo. Resto -> "_".
function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9.\-_]/g, "_").slice(0, 200);
}

// Genera URL firmada para PUT. El folderPrefix lo arma el módulo con R2Keys.X(...).
// El cliente NUNCA decide el folderPrefix — siempre viene del backend después de
// validar acceso al recurso padre.
export async function generateUploadUrl(params: {
  folderPrefix: string;
  fileName: string;
  fileType: string;
}): Promise<{ uploadUrl: string; key: string }> {
  const safeName = sanitizeFileName(params.fileName);
  const key = `${params.folderPrefix}/${Date.now()}-${randomUUID()}-${safeName}`;

  const command = new PutObjectCommand({
    Bucket: getR2Bucket(),
    Key: key,
    ContentType: params.fileType,
  });

  const uploadUrl = await getSignedUrl(getR2Client(), command, {
    expiresIn: UPLOAD_URL_EXPIRES_SECONDS,
  });

  return { uploadUrl, key };
}

export async function generateDownloadUrl(key: string): Promise<string> {
  const command = new GetObjectCommand({ Bucket: getR2Bucket(), Key: key });
  return getSignedUrl(getR2Client(), command, { expiresIn: DOWNLOAD_URL_EXPIRES_SECONDS });
}

// Elimina un objeto. Si la key no existe R2 igual devuelve 204 (idempotente).
// Errores reales (red, credenciales) lanzan.
export async function deleteObject(key: string): Promise<void> {
  await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2Bucket(), Key: key }));
}

// Copia un objeto existente a una NUEVA key dentro de la misma carpeta destino,
// generando un nombre único (timestamp+uuid+nombre). Devuelve la key destino.
// Se usa para "espejar" un archivo entre dos secciones que viven en carpetas
// distintas (ej: informe de evaluación <-> adjunto de etapa evaluación), de
// modo que cada lado tenga su propio objeto y ciclo de vida independiente
// (borrar/reemplazar en un lado no afecta al otro).
export async function copyObjectToFolder(params: {
  sourceKey: string;
  folderPrefix: string;
  fileName: string;
}): Promise<string> {
  const safeName = sanitizeFileName(params.fileName);
  const destKey = `${params.folderPrefix}/${Date.now()}-${randomUUID()}-${safeName}`;
  const bucket = getR2Bucket();
  // CopySource debe ir URL-encoded conservando los "/" entre segmentos.
  const copySource = `${bucket}/${params.sourceKey}`
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  await getR2Client().send(
    new CopyObjectCommand({ Bucket: bucket, CopySource: copySource, Key: destKey }),
  );
  return destKey;
}

export async function objectExists(key: string): Promise<boolean> {
  try {
    await getR2Client().send(new HeadObjectCommand({ Bucket: getR2Bucket(), Key: key }));
    return true;
  } catch {
    return false;
  }
}

// Lee los primeros `bytes` de un objeto (Range GET). Se usa para validar el
// formato real de un archivo recién subido (bytes mágicos) sin bajarlo entero.
// Devuelve null si el objeto no existe o falla la lectura.
export async function readObjectHead(key: string, bytes = 16): Promise<Uint8Array | null> {
  try {
    const res = await getR2Client().send(
      new GetObjectCommand({ Bucket: getR2Bucket(), Key: key, Range: `bytes=0-${bytes - 1}` }),
    );
    if (!res.Body) return null;
    return await res.Body.transformToByteArray();
  } catch {
    return null;
  }
}

// Lee un objeto completo (para procesarlo del lado servidor, ej. la hoja de
// evaluación escaneada que se manda a leer con Claude). Devuelve null si no existe.
export async function readObject(key: string): Promise<{ bytes: Uint8Array; contentType: string | null } | null> {
  try {
    const res = await getR2Client().send(new GetObjectCommand({ Bucket: getR2Bucket(), Key: key }));
    if (!res.Body) return null;
    return { bytes: await res.Body.transformToByteArray(), contentType: res.ContentType ?? null };
  } catch {
    return null;
  }
}
