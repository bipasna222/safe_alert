import { env, isCloudinaryConfigured } from '@/config/env';
import { LIMITS } from '@/config/limits';
import type { MediaInput, MediaKind } from './endpoints';
import { NetworkError, TimeoutError } from './errors';

/**
 * Direct upload of evidence to Cloudinary, using an UNSIGNED upload preset.
 *
 * Why unsigned: the backend does not (yet) offer a signing endpoint, and its report API
 * expects the app to upload first and send only the metadata (reports.validation.ts). The
 * preset must therefore be locked down in the Cloudinary console (folder, formats, size).
 * When a signing endpoint exists, only `buildForm` needs to change.
 *
 * Cloudinary has no "audio" resource type: audio files are uploaded as `video`. The kind we
 * send to SafeAlert stays `audio`.
 */

export interface LocalMedia {
  uri: string;
  kind: MediaKind;
  mimeType?: string | null;
  fileName?: string | null;
  bytes?: number | null;
  durationSeconds?: number | null;
}

export class UploadError extends Error {
  constructor(message: string, readonly reason: 'not_configured' | 'too_large' | 'rejected' | 'bad_response') {
    super(message);
    this.name = 'UploadError';
  }
}

export interface UploadHandle {
  promise: Promise<MediaInput>;
  abort: () => void;
}

const DEFAULT_MIME: Record<MediaKind, string> = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/m4a' };
const MAX_BYTES: Record<MediaKind, number> = { image: LIMITS.maxImageBytes, video: LIMITS.maxVideoBytes, audio: LIMITS.maxAudioBytes };
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

export const cloudinaryResourceType = (kind: MediaKind): 'image' | 'video' => (kind === 'image' ? 'image' : 'video');

export function exceedsSizeLimit(file: Pick<LocalMedia, 'kind' | 'bytes'>): boolean {
  return file.bytes != null && file.bytes > MAX_BYTES[file.kind];
}

function fileNameFor(file: LocalMedia): string {
  if (file.fileName) return file.fileName;
  const fromUri = file.uri.split('/').pop();
  return fromUri && fromUri.includes('.') ? fromUri : `${file.kind}-${Date.now()}`;
}

interface CloudinaryResponse {
  public_id?: unknown;
  secure_url?: unknown;
  format?: unknown;
  bytes?: unknown;
  duration?: unknown;
  error?: { message?: unknown };
}

/** Maps Cloudinary's answer to the metadata the SafeAlert API accepts (utils/validation.ts mediaInputSchema). */
export function toMediaInput(kind: MediaKind, body: CloudinaryResponse): MediaInput {
  const publicId = typeof body.public_id === 'string' ? body.public_id : '';
  const secureUrl = typeof body.secure_url === 'string' ? body.secure_url : '';
  if (!publicId || !/^https:\/\/res\.cloudinary\.com\//.test(secureUrl)) {
    throw new UploadError('Cloudinary returned an unexpected response', 'bad_response');
  }
  const media: MediaInput = { kind, publicId: publicId.slice(0, 255), secureUrl };
  if (typeof body.format === 'string' && body.format.length > 0 && body.format.length <= 10) media.format = body.format;
  if (typeof body.bytes === 'number' && body.bytes > 0) media.bytes = Math.round(body.bytes);
  if (typeof body.duration === 'number' && body.duration >= 0) media.durationSeconds = Math.round(body.duration * 10) / 10;
  return media;
}

export function uploadToCloudinary(file: LocalMedia, onProgress?: (fraction: number) => void): UploadHandle {
  let xhr: XMLHttpRequest | null = null;
  let aborted = false;

  const promise = new Promise<MediaInput>((resolve, reject) => {
    if (!isCloudinaryConfigured()) {
      reject(new UploadError('Cloudinary is not configured', 'not_configured'));
      return;
    }
    if (exceedsSizeLimit(file)) {
      reject(new UploadError('File too large', 'too_large'));
      return;
    }

    const form = new FormData();
    // React Native's FormData accepts { uri, name, type } as a file part.
    form.append('file', { uri: file.uri, name: fileNameFor(file), type: file.mimeType ?? DEFAULT_MIME[file.kind] } as unknown as Blob);
    form.append('upload_preset', env.cloudinary.uploadPreset);
    if (env.cloudinary.folder) form.append('folder', env.cloudinary.folder);

    const request = new XMLHttpRequest();
    xhr = request;
    request.open('POST', `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.cloudinary.cloudName)}/${cloudinaryResourceType(file.kind)}/upload`);
    request.timeout = UPLOAD_TIMEOUT_MS;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(Math.min(1, event.loaded / event.total));
    };
    request.onload = () => {
      let body: CloudinaryResponse = {};
      try {
        body = JSON.parse(request.responseText) as CloudinaryResponse;
      } catch {
        /* handled below */
      }
      if (request.status >= 200 && request.status < 300) {
        try {
          onProgress?.(1);
          resolve(toMediaInput(file.kind, body));
        } catch (error) {
          reject(error instanceof Error ? error : new UploadError('Unexpected upload response', 'bad_response'));
        }
        return;
      }
      const message = typeof body.error?.message === 'string' ? body.error.message : `Upload failed (HTTP ${request.status})`;
      reject(new UploadError(message, 'rejected'));
    };
    request.onerror = () => reject(new NetworkError('Upload failed: network error'));
    request.ontimeout = () => reject(new TimeoutError());
    request.onabort = () => reject(new UploadError('Upload cancelled', 'rejected'));
    if (aborted) {
      request.abort();
      return;
    }
    request.send(form);
  });

  return {
    promise,
    abort: () => {
      aborted = true;
      xhr?.abort();
    },
  };
}
