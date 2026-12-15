'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function TopBar({ right }: { right?: React.ReactNode }) {
  const path = usePathname() || '/';
  const tab = (href: string, label: string, match: string) => (
    <Link href={href} className={`tab ${path.startsWith(match) ? 'active' : ''}`}>{label}</Link>
  );
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand"><span className="brand-dot" />Life OS</Link>
        <nav className="tabs">
          {tab('/', 'Day', '/day')}
          {tab('/trends', 'Trends', '/trends')}
          {tab('/settings', 'Settings', '/settings')}
        </nav>
        <div className="spacer" />
        {right}
      </div>
    </header>
  );
}
