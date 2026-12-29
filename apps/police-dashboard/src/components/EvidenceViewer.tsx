import { Film, ImageIcon, Music } from 'lucide-react';
import { useState } from 'react';
import type { Media } from '../api/types';
import { Modal } from './ui/Modal';

/** Only Cloudinary-hosted HTTPS media is ever rendered (the API enforces the same rule). */
const isTrusted = (url: string): boolean => /^https:\/\/res\.cloudinary\.com\//.test(url);

export function EvidenceViewer({ media }: { media: Media[] }) {
  const [zoomed, setZoomed] = useState<Media | null>(null);
  if (media.length === 0) return <p className="text-sm text-slate-500">No photos, video or audio were attached to this report.</p>;
  return (
    <>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Evidence">
        {media.map((item) => (
          <li key={item.publicId} className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
            {!isTrusted(item.secureUrl) ? (
              <p className="p-3 text-sm text-crimson-700">This file is not hosted on the trusted media server and is not shown.</p>
            ) : item.kind === 'image' ? (
              <button type="button" onClick={() => setZoomed(item)} className="block w-full" aria-label="Enlarge photo">
                <img src={item.secureUrl} alt="Photo attached to the report" loading="lazy" className="h-48 w-full object-cover" />
              </button>
            ) : item.kind === 'video' ? (
              <video src={item.secureUrl} controls preload="metadata" className="h-48 w-full bg-black" aria-label="Video evidence" />
            ) : (
              <div className="p-4"><audio src={item.secureUrl} controls preload="metadata" className="w-full" aria-label="Audio evidence" /></div>
            )}
            <p className="flex items-center gap-1.5 border-t border-slate-200 px-3 py-1.5 text-xs text-slate-600">
              {item.kind === 'image' ? <ImageIcon className="size-3.5" /> : item.kind === 'video' ? <Film className="size-3.5" /> : <Music className="size-3.5" />}
              {item.kind}{item.format ? ` · ${item.format.toUpperCase()}` : ''}{item.bytes ? ` · ${(item.bytes / 1024).toFixed(0)} KB` : ''}
              {item.durationSeconds !== undefined ? ` · ${Math.round(item.durationSeconds)} s` : ''}
            </p>
          </li>
        ))}
      </ul>
      <Modal open={zoomed !== null} title="Photo evidence" onClose={() => setZoomed(null)} wide>
        {zoomed && <img src={zoomed.secureUrl} alt="Photo attached to the report, enlarged" className="max-h-[70vh] w-full object-contain" />}
      </Modal>
    </>
  );
}
