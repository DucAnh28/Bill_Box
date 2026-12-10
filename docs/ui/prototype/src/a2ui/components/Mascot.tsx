import React from 'react';

export type BiMood = 'hello' | 'happy' | 'sleep';

/** Bi — heo đất của BillBox. Mỗi tâm trạng đổi cả mặt lẫn phụ kiện. */
export function PiggyBi({ mood = 'hello', size = 104 }: { mood?: BiMood; size?: number }) {
  const ink = '#3b2a4a';
  const eye =
    mood === 'hello' ? (
      <>
        <circle cx="70" cy="42" r="5.2" fill="#fff" stroke={ink} strokeWidth="2" />
        <circle cx="71.5" cy="42.5" r="2.6" fill={ink} />
      </>
    ) : mood === 'happy' ? (
      <path d="M64 44 q6 -9 12 0" fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />
    ) : (
      <path d="M64 43 q6 5 12 0" fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />
    );
  const mouth =
    mood === 'sleep' ? (
      <path d="M81 65 q4 2 8 0" fill="none" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />
    ) : mood === 'happy' ? (
      <path d="M77 62 q7 10 15 0 z" fill="#ff7a66" stroke={ink} strokeWidth="2.2" strokeLinejoin="round" />
    ) : (
      <path d="M78 64 q6 5 12 0" fill="none" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />
    );
  return (
    <svg width={size} height={size * 0.83} viewBox="0 0 116 96" aria-hidden="true" className={`bb-bi bb-bi-${mood}`}>
      <ellipse cx="56" cy="88" rx="38" ry="5" fill="rgba(59,42,74,.18)" />
      <rect x="26" y="68" width="13" height="18" rx="6" fill="#ff6f55" stroke={ink} strokeWidth="2.4" />
      <rect x="68" y="68" width="13" height="18" rx="6" fill="#ff6f55" stroke={ink} strokeWidth="2.4" />
      <ellipse cx="54" cy="52" rx="42" ry="33" fill="#ffb3a1" stroke={ink} strokeWidth="2.4" />
      <path d="M30 26 L38 8 L50 24Z" fill="#ff9a85" stroke={ink} strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M14 56 q-12 -2 -9 -14" fill="none" stroke={ink} strokeWidth="2.4" strokeLinecap="round" />
      <rect x="40" y="19" width="26" height="6" rx="3" fill={ink} />
      <ellipse cx="90" cy="54" rx="15" ry="12" fill="#ff9a85" stroke={ink} strokeWidth="2.4" />
      <circle cx="85" cy="54" r="2.2" fill={ink} />
      <circle cx="94" cy="54" r="2.2" fill={ink} />
      {eye}
      <circle cx="62" cy="58" r="6" fill="#ff7a66" opacity=".55" />
      {mouth}
      {mood === 'sleep' ? (
        <g fill={ink} fontFamily="Baloo 2, sans-serif" fontWeight="800">
          <text x="92" y="22" fontSize="14">Z</text>
          <text x="102" y="11" fontSize="10">z</text>
        </g>
      ) : (
        <g>
          <circle cx="96" cy="10" r="9" fill="#ffc94d" stroke={ink} strokeWidth="2.2" />
          <text x="96" y="14" textAnchor="middle" fontSize="11" fontWeight="800" fill={ink} fontFamily="Baloo 2, sans-serif">₫</text>
        </g>
      )}
      {mood === 'happy' && (
        <g fill="#ffc94d">
          <path d="M20 14l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />
          <path d="M108 40l1.5 3.5 3.5 1.5-3.5 1.5-1.5 3.5-1.5-3.5-3.5-1.5 3.5-1.5z" />
        </g>
      )}
    </svg>
  );
}
