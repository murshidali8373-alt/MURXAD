import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Link2,
  Play,
  X,
} from 'lucide-react';
import { safeHttpsUrl } from '../lib/api.ts';
import { MediaAttachment } from '../types/inboxy.ts';

function isDirectNativeVideoUrl(url: string): boolean {
  return /\.(mp4|webm|m4v)(\?|$)/i.test(url);
}

function isImageGifUrl(url: string): boolean {
  return /\.(gif|webp|apng)(\?|$)/i.test(url);
}

function getAspectRatioValue(width?: number | null, height?: number | null): string {
  if (width && height && width > 0 && height > 0) {
    const ratio = Math.min(Math.max(width / height, 0.65), 2.1);
    return `${ratio.toFixed(4)} / 1`;
  }
  return '16 / 9';
}

export function MediaAttachments({
  media,
  compact = false,
}: {
  media?: MediaAttachment[];
  compact?: boolean;
}) {
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const safeMedia = (media || []).filter((m) => Boolean(safeHttpsUrl(m.url)));
  const images = safeMedia.filter(
    (m) => m.type === 'image' || (m.type === 'gif' && isImageGifUrl(m.url))
  );
  const videos = safeMedia.filter(
    (m) => m.type === 'video' || (m.type === 'gif' && !isImageGifUrl(m.url))
  );
  const links = safeMedia.filter((m) => m.type === 'link');

  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      else if (e.key === 'ArrowRight' && images.length > 1) {
        setLightboxIdx((prev) => (prev === null ? null : (prev + 1) % images.length));
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        setLightboxIdx((prev) =>
          prev === null ? null : (prev - 1 + images.length) % images.length
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, images.length]);

  if (safeMedia.length === 0) return null;

  const markFailed = (key: string) => {
    setFailedUrls((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  };

  const gridClass =
    images.length === 1
      ? 'grid-cols-1'
      : 'grid-cols-2 gap-1.5';

  const activeLightbox = lightboxIdx !== null ? images[lightboxIdx] || null : null;

  return (
    <div className="space-y-2">
      {/* Images (1 full aspect-locked, 2-4 tidy grid) */}
      {images.length > 0 && (
        <div className={`grid ${gridClass}`}>
          {images.slice(0, 4).map((img, idx) => {
            const safeUrl = safeHttpsUrl(img.url);
            const displaySrc = safeHttpsUrl(img.thumb_url) || safeUrl;
            if (!safeUrl || !displaySrc) return null;
            const failed = Boolean(failedUrls[displaySrc]);
            const spanFull = images.length === 3 && idx === 0;
            const aspectRatio =
              images.length === 1
                ? getAspectRatioValue(img.width, img.height)
                : spanFull
                  ? '16 / 9'
                  : '4 / 3';

            return (
              <button
                key={`${safeUrl}:${idx}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx(idx);
                }}
                aria-label={img.alt ? `View image: ${img.alt}` : 'View image'}
                className={`relative w-full overflow-hidden rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] block text-left ${
                  spanFull ? 'col-span-2' : ''
                } ${compact ? 'max-h-44' : ''}`}
                style={{ aspectRatio }}
              >
                {failed ? (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-[var(--inb-muted)] p-3">
                    <ImageOff className="w-5 h-5" />
                    <span className="text-[11px] font-medium">Image unavailable</span>
                  </div>
                ) : (
                  <img
                    src={displaySrc}
                    alt={img.alt || 'Attached image'}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() => markFailed(displaySrc)}
                    className="w-full h-full object-cover"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Videos & GIFVs */}
      {videos.map((vid, idx) => {
        const safeUrl = safeHttpsUrl(vid.url);
        if (!safeUrl) return null;
        const thumb = safeHttpsUrl(vid.thumb_url);
        const thumbFailed = thumb ? Boolean(failedUrls[thumb]) : true;
        const canEmbedNative = isDirectNativeVideoUrl(safeUrl);
        const aspectRatio = getAspectRatioValue(vid.width, vid.height);

        if (canEmbedNative) {
          return (
            <div
              key={`${safeUrl}:${idx}`}
              className="w-full overflow-hidden rounded-[16px] bg-black border border-[var(--inb-line)]"
              style={{ aspectRatio }}
            >
              <video
                src={safeUrl}
                poster={thumb && !thumbFailed ? thumb : undefined}
                controls
                playsInline
                muted={vid.type === 'gif'}
                loop={vid.type === 'gif'}
                preload="metadata"
                aria-label={vid.alt || 'Attached video'}
                className="w-full h-full object-contain"
              />
            </div>
          );
        }

        return (
          <div
            key={`${safeUrl}:${idx}`}
            className="rounded-[16px] overflow-hidden bg-[var(--inb-surface2)] border border-[var(--inb-line)]"
          >
            <div
              className="relative w-full bg-[var(--inb-surface2)] overflow-hidden"
              style={{ aspectRatio }}
            >
              {thumb && !thumbFailed ? (
                <img
                  src={thumb}
                  alt={vid.alt || 'Video thumbnail'}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => markFailed(thumb)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[var(--inb-muted)]">
                  <Play className="w-7 h-7" />
                </div>
              )}
              <div className="absolute inset-0 bg-black/25 flex items-center justify-center pointer-events-none">
                <div className="w-11 h-11 rounded-full bg-black/70 text-white flex items-center justify-center">
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                </div>
              </div>
            </div>
            <div className="px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--inb-muted)] truncate">
                {vid.alt || 'External video stream'}
              </span>
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="min-h-8 px-2.5 rounded-lg bg-[#8b7bff] text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
              >
                <span>Open original</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        );
      })}

      {/* Link Previews */}
      {links.map((link, idx) => {
        const safeUrl = safeHttpsUrl(link.url);
        if (!safeUrl) return null;
        const thumb = safeHttpsUrl(link.thumb_url);
        const thumbFailed = thumb ? Boolean(failedUrls[thumb]) : true;
        return (
          <a
            key={`${safeUrl}:${idx}`}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="block rounded-[16px] overflow-hidden bg-[var(--inb-surface2)] border border-[var(--inb-line)] hover:border-[#8b7bff]/60 transition-colors"
          >
            {thumb && !thumbFailed && !compact && (
              <div className="w-full bg-[var(--inb-surface)] overflow-hidden" style={{ aspectRatio: '16 / 9' }}>
                <img
                  src={thumb}
                  alt={link.title || link.domain || 'Link preview'}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => markFailed(thumb)}
                  className="w-full h-full object-cover"
                />
              </div>
            )}
            <div className="p-3 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--inb-muted)]">
                <span className="inline-flex items-center gap-1 truncate">
                  <Link2 className="w-3 h-3 shrink-0" />
                  <span className="truncate">{link.domain || safeUrl}</span>
                </span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </div>
              {link.title && (
                <div className="text-xs font-bold text-[var(--inb-text)] line-clamp-2">
                  {link.title}
                </div>
              )}
              {link.description && !compact && (
                <div className="text-[11px] text-[var(--inb-muted)] line-clamp-2">
                  {link.description}
                </div>
              )}
            </div>
          </a>
        );
      })}

      {/* Tap-to-Expand Image Lightbox */}
      {activeLightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-xs flex flex-col justify-between p-4"
          onClick={() => setLightboxIdx(null)}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white/80 tabular-nums">
              {lightboxIdx !== null ? `${lightboxIdx + 1} / ${images.length}` : ''}
            </span>
            <div className="flex items-center gap-2">
              {safeHttpsUrl(activeLightbox.url) && (
                <a
                  href={safeHttpsUrl(activeLightbox.url)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="min-h-10 px-3 rounded-full bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <span>Open original</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                aria-label="Close image preview"
                onClick={() => setLightboxIdx(null)}
                className="min-w-10 min-h-10 rounded-full bg-white/15 text-white flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 flex items-center justify-center relative my-3 min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            {images.length > 1 && (
              <button
                type="button"
                aria-label="Previous image"
                onClick={() =>
                  setLightboxIdx((prev) =>
                    prev === null ? 0 : (prev - 1 + images.length) % images.length
                  )
                }
                className="absolute left-1 z-10 min-w-10 min-h-10 rounded-full bg-black/60 text-white flex items-center justify-center"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={safeHttpsUrl(activeLightbox.url)!}
              alt={activeLightbox.alt || 'Expanded image'}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-full object-contain rounded-xl"
            />

            {images.length > 1 && (
              <button
                type="button"
                aria-label="Next image"
                onClick={() =>
                  setLightboxIdx((prev) =>
                    prev === null ? 0 : (prev + 1) % images.length
                  )
                }
                className="absolute right-1 z-10 min-w-10 min-h-10 rounded-full bg-black/60 text-white flex items-center justify-center"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {activeLightbox.alt && (
            <p className="text-xs text-white/85 text-center max-w-md mx-auto line-clamp-3">
              {activeLightbox.alt}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
