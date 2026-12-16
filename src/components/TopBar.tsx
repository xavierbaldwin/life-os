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
        <Link href="/" className="brand"><span className="brand-dot" /><span className="hide-sm">Life OS</span></Link>
        <nav className="tabs">
          {tab('/', 'Day', '/day')}
          {tab('/time', 'Time', '/time')}
          {tab('/body', 'Body', '/body')}
          {tab('/hours', 'Hours', '/hours')}
          {tab('/places', 'Places', '/places')}
          {tab('/settings', 'Setup', '/settings')}
        </nav>
        <div className="spacer" />
        {right}
      </div>
    </header>
  );
}
