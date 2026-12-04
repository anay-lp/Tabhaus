import React, { useId } from 'react';

/** The Ingle mark (assets/logo.svg): a roof over a glowing ember. */
export const Logo: React.FC<{ size?: number; className?: string }> = ({ size = 20, className }) => {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={`${id}r`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a9c8ff" /><stop offset="1" stopColor="#4f86f7" /></linearGradient>
        <radialGradient id={`${id}e`} cx=".5" cy=".42" r=".6"><stop offset="0" stopColor="#ffd98a" /><stop offset="1" stopColor="#ec9f3a" /></radialGradient>
        <radialGradient id={`${id}g`} cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#f0bd62" stopOpacity=".35" /><stop offset="1" stopColor="#f0bd62" stopOpacity="0" /></radialGradient>
      </defs>
      <rect x="4" y="4" width="120" height="120" rx="28" fill="#12141a" />
      <rect x="4.75" y="4.75" width="118.5" height="118.5" rx="27.25" fill="none" stroke="#fff" strokeOpacity=".08" strokeWidth="1.5" />
      <circle cx="64" cy="84" r="30" fill={`url(#${id}g)`} />
      <path d="M26 70 L64 34 L102 70" fill="none" stroke={`url(#${id}r)`} strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="64" cy="84" r="13" fill={`url(#${id}e)`} />
    </svg>
  );
};
