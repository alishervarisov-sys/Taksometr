import React from 'react';

export const adminStickers: Record<string, string> = {
  ZAKI_ADMIN_ACCEPTED: 'Принято!', ZAKI_ADMIN_CHECKING: 'Проверяю', ZAKI_ADMIN_WAIT: 'Ожидайте',
  ZAKI_ADMIN_CONTACT: 'Свяжитесь со мной', ZAKI_ADMIN_THANKS: 'Спасибо за работу!', ZAKI_ADMIN_SHIFT: 'Удачной смены!',
};
const labels: Record<string, string> = {
  ...adminStickers,
  ZAKI_ON_WAY: 'Еду!', ZAKI_ARRIVED: 'На месте', ZAKI_DELIVERED: 'Доставлено!',
  ZAKI_THANKS: 'Спасибо!', ZAKI_HELP: 'Нужна помощь', ZAKI_READY: 'На связи',
};

/** Matches the native courier mascot in Android ZaKiStickers.kt. */
export default function ZaKiSticker({id, fallback}: {id?: string; fallback: string}) {
  const label = id && Object.prototype.hasOwnProperty.call(labels, id) ? labels[id] : '';
  if (!label) return <span style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{fallback}</span>;
  const happy = id === 'ZAKI_THANKS' || id === 'ZAKI_DELIVERED';
  if (id && Object.prototype.hasOwnProperty.call(adminStickers, id)) return <figure style={{margin: '8px 0', width: 160, textAlign: 'center', color: '#075ba9'}}>
    <svg viewBox="0 0 120 110" width="120" height="110" role="img" aria-label={`Смайлик ZaKi Админ: ${label}`}>
      <ellipse cx="60" cy="101" rx="45" ry="5" fill="#075ba9" opacity=".13" />
      <rect x="27" y="73" width="66" height="28" rx="13" fill="#075ba9" />
      <circle cx="60" cy="46" r="29" fill="#ffd5ad" />
      <path d="M30 42Q30 7 60 10Q90 7 90 42" fill="none" stroke="#14354c" strokeWidth="8" />
      <rect x="25" y="34" width="10" height="27" rx="5" fill="#15966d" /><rect x="85" y="34" width="10" height="27" rx="5" fill="#15966d" />
      <path d="M90 57Q90 71 68 68" fill="none" stroke="#14354c" strokeWidth="3" /><rect x="64" y="65" width="9" height="5" rx="2" fill="#14354c" />
      <circle cx="49" cy="45" r="2.5" fill="#14354c" /><circle cx="71" cy="45" r="2.5" fill="#14354c" /><path d="M49 57Q60 69 71 57" fill="none" stroke="#14354c" strokeWidth="2.5" />
      <text x="60" y="91" textAnchor="middle" fill="white" fontFamily="sans-serif" fontSize="13" fontWeight="bold">ZaKi</text>
      <circle cx="99" cy="18" r="16" fill="#15966d" />
      <text x="99" y="24" textAnchor="middle" fill="white" fontFamily="sans-serif" fontSize="19" fontWeight="bold">{({ZAKI_ADMIN_ACCEPTED: '✓', ZAKI_ADMIN_CHECKING: '?', ZAKI_ADMIN_WAIT: '…', ZAKI_ADMIN_CONTACT: '☎', ZAKI_ADMIN_THANKS: '♥', ZAKI_ADMIN_SHIFT: '★'} as Record<string, string>)[id]}</text>
    </svg><figcaption style={{fontWeight: 700, fontSize: 14}}>{label}</figcaption><small>ZaKi · Админ</small>
  </figure>;
  return <figure style={{margin: '8px 0', width: 132, textAlign: 'center', color: '#075ba9'}}>
    <svg viewBox="0 0 100 100" width="100" height="100" role="img" aria-label={`Смайлик ZaKi: ${label}`}>
      <ellipse cx="50" cy="91" rx="40" ry="5" fill="#075ba9" opacity=".13" />
      <rect x="22" y="67" width="52" height="24" rx="10" fill="#15966d" />
      <circle cx="48" cy="44" r="28" fill="#ffd5ad" />
      <path d="M17 42.5a31 32.5 0 0 1 62 0Z" fill="#075ba9" />
      <path d="M17 42H80" stroke="#075ba9" strokeWidth="7" strokeLinecap="round" />
      <path d="M45 12V19" stroke="#74bde9" strokeWidth="5" />
      <text x="48" y="35" textAnchor="middle" fill="white" fontFamily="sans-serif" fontSize="13" fontWeight="bold">ZaKi</text>
      <g fill="none" stroke="#14354c" strokeWidth="2.7">
        {happy ? <path d="M31 51Q37 44 43 51M52 51Q58 44 64 51" /> : <g fill="#14354c" stroke="none"><circle cx="36" cy="50" r="2.5" /><circle cx="58" cy="50" r="2.5" /></g>}
        {id === 'ZAKI_HELP' ? <><circle cx="47" cy="63" r="4" strokeWidth="2" /><path d="M31 44L40 47M54 47L63 44" strokeWidth="2" /></> : <path d="M37 62Q47.5 76 58 62" />}
      </g>
      <rect x="58" y="67" width="29" height="24" rx="3" fill="#eebc6e" />
      <path d="M72 68V89" stroke="#b97e35" strokeWidth="5" />
      {(id === 'ZAKI_DELIVERED' || id === 'ZAKI_ARRIVED') && <><circle cx="82" cy="58" r="10" fill="#15966d" /><path d="M77 58L81 62L88 54" fill="none" stroke="white" strokeWidth="2.5" /></>}
      {id === 'ZAKI_ON_WAY' && <path d="M4 53H17M4 63H17M4 73H17" stroke="#075ba9" strokeWidth="3" strokeLinecap="round" />}
      {(id === 'ZAKI_READY' || id === 'ZAKI_THANKS') && <><path d="M18 76L24 81" stroke="#15966d" strokeWidth="8" /><circle cx="13" cy="68" r="8" fill="#ffd5ad" /><path d="M4 51L2 57M15 48L18 54" stroke="#075ba9" strokeWidth="2" /></>}
    </svg>
    <figcaption style={{fontWeight: 700, fontSize: 14}}>{label}</figcaption>
  </figure>;
}
