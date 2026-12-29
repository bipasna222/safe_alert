import { cloudinaryResourceType, exceedsSizeLimit, toMediaInput, UploadError } from './cloudinary';

describe('Cloudinary results', () => {
  it('keeps only the metadata the SafeAlert API accepts', () => {
    expect(
      toMediaInput('audio', { public_id: 'safealert/abc', secure_url: 'https://res.cloudinary.com/demo/video/upload/abc.m4a', format: 'm4a', bytes: 12345.4, duration: 12.345, extra: 1 } as never),
    ).toEqual({ kind: 'audio', publicId: 'safealert/abc', secureUrl: 'https://res.cloudinary.com/demo/video/upload/abc.m4a', format: 'm4a', bytes: 12345, durationSeconds: 12.3 });
  });

  it('rejects a response that is not a Cloudinary delivery URL', () => {
    expect(() => toMediaInput('image', { public_id: 'x', secure_url: 'https://evil.example/x.jpg' })).toThrow(UploadError);
    expect(() => toMediaInput('image', { secure_url: 'https://res.cloudinary.com/demo/image/upload/x.jpg' })).toThrow(UploadError);
  });

  it('drops an over-long format instead of failing the report', () => {
    const media = toMediaInput('image', { public_id: 'x', secure_url: 'https://res.cloudinary.com/d/image/upload/x', format: 'averyveryverylongformat' });
    expect(media.format).toBeUndefined();
  });

  it('uploads audio as a Cloudinary video resource and enforces size limits', () => {
    expect(cloudinaryResourceType('image')).toBe('image');
    expect(cloudinaryResourceType('audio')).toBe('video');
    expect(exceedsSizeLimit({ kind: 'image', bytes: 16 * 1024 * 1024 })).toBe(true);
    expect(exceedsSizeLimit({ kind: 'video', bytes: 16 * 1024 * 1024 })).toBe(false);
    expect(exceedsSizeLimit({ kind: 'video' })).toBe(false);
  });
});
