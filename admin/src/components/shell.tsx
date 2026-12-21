'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Activity, Bot, Cable, CreditCard, LayoutDashboard, LayoutTemplate, LogOut, Menu, Server, Users, X } from 'lucide-react';
import { cn } from '@lite/ui';
import { Logo } from './logo';
import { isDemo } from '@/lib/api';

const NAV = [
  { href: '/', label: '대시보드', icon: LayoutDashboard },
  { href: '/owners', label: '사장님 · 매장', icon: Users },
  { href: '/billing', label: '구독 · 결제', icon: CreditCard },
  { href: '/workers', label: '맥미니', icon: Server },
  { href: '/connections', label: '연결 상태', icon: Cable },
  { href: '/templates', label: '템플릿', icon: LayoutTemplate },
  { href: '/jobs', label: '작업', icon: Activity },
  { href: '/ai', label: 'AI 사용량', icon: Bot },
];

const active = (path: string, href: string) => (href === '/' ? path === '/' : path.startsWith(href));

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          onClick={onNavigate}
          className={cn(
            'flex h-10 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition-colors',
            active(path, href) ? 'bg-brand-soft text-brand-ink' : 'text-ink-2 hover:bg-hover',
          )}
        >
          <Icon className="size-[18px]" strokeWidth={2} />
          {label}
        </Link>
      ))}
    </nav>
  );
}

function Foot() {
  return (
    <div className="flex items-center justify-between border-t border-line px-2 pt-3 text-sm">
      <span className="text-ink-3">{isDemo ? '데모 데이터' : '운영 서버'}</span>
      <a href="/auth/logout" className="flex items-center gap-1.5 text-ink-2 hover:text-ink">
        <LogOut className="size-4" /> 나가기
      </a>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  const title = NAV.find((n) => active(path, n.href))?.label ?? '';

  return (
    <div className="min-h-dvh bg-canvas">
      {/* 데스크톱 사이드바 */}
      <aside className="fixed inset-y-0 left-0 hidden w-[232px] flex-col gap-5 border-r border-line bg-card px-3 py-5 lg:flex">
        <div className="px-2">
          <Logo />
        </div>
        <div className="flex-1">
          <Nav />
        </div>
        <Foot />
      </aside>

      {/* 모바일 위 막대 */}
      <header className="pt-safe sticky top-0 z-30 border-b border-line bg-card/90 backdrop-blur lg:hidden">
        <div className="flex h-14 items-center gap-2 px-3">
          <button aria-label="메뉴" onClick={() => setOpen(true)} className="grid size-10 place-items-center rounded-xl hover:bg-hover">
            <Menu className="size-5" />
          </button>
          <span className="text-[17px] font-bold">{title}</span>
        </div>
      </header>

      {/* 모바일 서랍 */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 animate-[fade-in_.15s] bg-overlay" onClick={() => setOpen(false)} />
          <div className="pt-safe pb-safe absolute inset-y-0 left-0 flex w-[min(84vw,300px)] animate-[fade-in_.15s] flex-col gap-5 bg-card px-3 py-4 shadow-xl">
            <div className="flex items-center justify-between px-2">
              <Logo />
              <button aria-label="닫기" onClick={() => setOpen(false)} className="grid size-9 place-items-center rounded-xl hover:bg-hover">
                <X className="size-5" />
              </button>
            </div>
            <div className="flex-1">
              <Nav onNavigate={() => setOpen(false)} />
            </div>
            <Foot />
          </div>
        </div>
      )}

      <main className="lg:pl-[232px]">
        {isDemo && (
          <div className="mx-4 mt-3 rounded-xl bg-brand-soft px-3 py-2 text-center text-xs text-brand-ink lg:mx-8">데모 데이터예요. 서버에 붙이려면 NEXT_PUBLIC_API_MODE=server</div>
        )}
        <div className="pb-safe mx-auto max-w-[1280px] px-4 py-5 lg:px-8 lg:py-7">{children}</div>
      </main>
    </div>
  );
}

export function PageTitle({ title, desc, right }: { title: string; desc?: string; right?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="hidden text-[26px] font-bold tracking-tight lg:block">{title}</h1>
        {desc && <p className="mt-1 text-sm text-ink-3">{desc}</p>}
      </div>
      {right}
    </div>
  );
}

/** 표: 데스크톱은 표, 휴대폰은 카드 줄 */
export function DataTable<T>({
  rows,
  cols,
  rowKey,
  onRow,
  mobile,
  empty = '없어요',
}: {
  rows: T[];
  cols: { label: string; cell: (r: T) => ReactNode; className?: string; align?: 'right' }[];
  rowKey: (r: T) => string;
  onRow?: (r: T) => void;
  mobile: (r: T) => ReactNode;
  empty?: string;
}) {
  if (!rows.length) return <div className="rounded-2xl border border-line bg-card py-14 text-center text-sm text-ink-3">{empty}</div>;
  return (
    <>
      <div className="hidden overflow-hidden rounded-2xl border border-line bg-card md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line bg-muted/60 text-left text-xs text-ink-3">
              {cols.map((c) => (
                <th key={c.label} className={cn('px-4 py-2.5 font-medium', c.align === 'right' && 'text-right', c.className)}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={cn('border-b border-line last:border-0', onRow && 'cursor-pointer hover:bg-hover')}>
                {cols.map((c) => (
                  <td key={c.label} className={cn('px-4 py-3', c.align === 'right' && 'text-right tabular', c.className)}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card md:hidden">
        {rows.map((r) => (
          <div key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={cn('px-4 py-3.5', onRow && 'cursor-pointer active:bg-hover')}>
            {mobile(r)}
          </div>
        ))}
      </div>
    </>
  );
}
