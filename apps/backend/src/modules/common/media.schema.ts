import { Schema } from 'mongoose';

/**
 * Metadata for a file stored in Cloudinary. The bytes live in Cloudinary; MongoDB only holds
 * the reference. Only HTTPS URLs on Cloudinary's domain are accepted, so a client cannot make
 * the dashboards render an arbitrary third-party URL.
 */

export const MEDIA_KINDS = ['image', 'video', 'audio'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const MAX_MEDIA_PER_ITEM = 10;
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

export interface MediaItem {
  kind: MediaKind;
  publicId: string;
  secureUrl: string;
  format?: string;
  bytes?: number;
  durationSeconds?: number;
}

export const mediaSchema = new Schema<MediaItem>(
  {
    kind: { type: String, enum: MEDIA_KINDS, required: true },
    publicId: { type: String, required: true, trim: true, maxlength: 255 },
    secureUrl: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2048,
      match: [
        /^https:\/\/res\.cloudinary\.com\//,
        'secureUrl must be an https://res.cloudinary.com URL',
      ],
    },
    format: { type: String, trim: true, lowercase: true, maxlength: 10 },
    bytes: { type: Number, min: 1, max: MAX_MEDIA_BYTES },
    durationSeconds: { type: Number, min: 0, max: 60 * 30 },
  },
  { _id: false },
);

export const maxMediaValidator = {
  validator: (items: unknown[]) => items.length <= MAX_MEDIA_PER_ITEM,
  message: `At most ${MAX_MEDIA_PER_ITEM} media files are allowed`,
};
