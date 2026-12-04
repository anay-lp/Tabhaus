import React from 'react';

/** The Tabhaus mark (assets/logo.svg): a browser tab shaped like a house, with the agent's cursor inside. */
export const Logo: React.FC<{ size?: number; className?: string }> = ({ size = 20, className }) => (
  <svg width={size} height={size} viewBox="0 0 128 128" aria-hidden="true" className={className}>
    <rect width="128" height="128" rx="28" fill="#2F6BFF" />
    <path
      fill="#fff"
      fillRule="evenodd"
      d="M14 100 C22 100 26 96 26 88 V60 L64 28 L102 60 V88 C102 96 106 100 114 100 Z M55 54 V88 L63.5 80 L69 92.5 L75 90 L69.5 77.5 L81 77.5 Z"
    />
  </svg>
);
