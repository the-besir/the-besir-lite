export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="9" fill="var(--c-brand)" />
        <path d="M9 10.5h9.5a5.5 5.5 0 0 1 0 11H9z" fill="#fff" opacity="0.95" />
        <circle cx="21.5" cy="16" r="2.2" fill="var(--c-brand)" />
      </svg>
      <span className="text-[17px] font-extrabold tracking-tight">
        더비서 <span className="text-brand">라이트</span> <span className="ml-0.5 rounded-md bg-ink px-1.5 py-0.5 align-middle text-[10px] font-bold text-card">운영</span>
      </span>
    </span>
  );
}
