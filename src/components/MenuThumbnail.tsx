import React, { useEffect, useState } from 'react';
import { getCategoryAvatarTone, getMenuInitials, sanitizeImageUrl } from '../lib/image';

interface MenuThumbnailProps {
  name?: string | null;
  category?: string | null;
  stockType?: string;
  imageUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', { box: string; text: string }> = {
  sm: { box: 'w-10 h-10 rounded-lg', text: 'text-[12px]' },
  md: { box: 'w-11 h-11 rounded-xl', text: 'text-[13px]' },
  lg: { box: 'w-20 h-20 rounded-xl', text: 'text-[22px]' },
};

function safeInitials(raw?: string | null): string {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (!cleaned) return 'MN';
  try {
    const res = getMenuInitials(cleaned);
    return typeof res === 'string' && res.trim() ? res.trim() : 'MN';
  } catch {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'MN';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
}

export const MenuThumbnail: React.FC<MenuThumbnailProps> = ({
  name,
  category,
  stockType,
  imageUrl,
  size = 'md',
  className = '',
}) => {
  const safeName = typeof name === 'string' && name.trim() ? name.trim() : 'Menu';
  const safeCategory = typeof category === 'string' ? category : '';
  const safeUrl = imageUrl ? sanitizeImageUrl(imageUrl) : null;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [safeUrl]);

  const sz = SIZE_CLASSES[size];
  const tone = getCategoryAvatarTone(safeCategory, stockType);

  if (safeUrl && !imgFailed) {
    return (
      <div
        className={`${sz.box} aspect-square shrink-0 overflow-hidden border border-[#E4E6E2] bg-[#F6F7F5] ${className}`}
      >
        <img
          src={safeUrl}
          alt={safeName}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sz.box} aspect-square shrink-0 border flex items-center justify-center font-bold tracking-tight select-none ${tone} ${sz.text} ${className}`}
      aria-label={safeName}
    >
      {safeInitials(name)}
    </div>
  );
};

