import { useId } from "react";

// ClearRoof mark: a house with a see-through glass roof and a checked visit inside.
// Same drawing as web/public/favicon.svg.
export default function Logo({ size = 28, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="ClearRoof">
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4a5cff" />
          <stop offset="1" stopColor="#8b6cff" />
        </linearGradient>
        <linearGradient id={`${id}glass`} x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".7" />
          <stop offset="1" stopColor="#fff" stopOpacity=".12" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#${id}bg)`} />
      <rect width="32" height="16" rx="8" fill="#fff" fillOpacity=".08" />
      {/* glass roof */}
      <path d="M4.5 15.5 16 6l11.5 9.5Z" fill={`url(#${id}glass)`} stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M11 12.9l4.4-3.6" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M14.4 13.6l2.4-2" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" strokeOpacity=".7" />
      {/* house with the checked visit */}
      <rect x="8" y="15.5" width="16" height="10.5" rx="1.6" fill="#fff" />
      <path d="M11.8 20.9l2.7 2.6 5.2-5.2" fill="none" stroke="#16b26a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
