import { useEffect, useState } from 'react';

// CSP only permits the local PDF protocol and blob URLs for these images.
export function useImageUrl(source?: string) {
  const [current, setCurrent] = useState<{ source: string; url: string }>();
  useEffect(() => {
    if (!source?.startsWith('data:image/png;base64,')) return;
    const bytes = Uint8Array.from(atob(source.slice(source.indexOf(',') + 1)), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    setCurrent({ source, url });
    return () => URL.revokeObjectURL(url);
  }, [source]);
  if (!source?.startsWith('data:')) return source;
  return current?.source === source ? current.url : undefined;
}
