'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { logout } from '@/lib/api';

// Left sidebar navigation (kept the TopNav name so every page picks it up). On narrow screens it
// turns into a bar at the top (see .sidenav in globals.css).
const ITEMS = [
  { href: '/', icon: '📦', label: 'Orders', hint: 'Make & print magnets' },
  { href: '/customers', icon: '👥', label: 'Customers', hint: 'Payments, returns, RTO' },
  { href: '/photos', icon: '🖼', label: 'Photo library', hint: 'All uploaded photos' },
  { href: '/labels', icon: '🏷', label: 'Label print', hint: 'Many labels on one page' },
];

export default function TopNav() {
  const path = usePathname();
  return (
    <aside className="sidenav">
      <Link href="/" className="sidenav-brand">
        <span className="sidenav-logo" aria-hidden="true">
          🧲
        </span>
        <span>
          Magnet Studio
          <small>Photo magnets admin</small>
        </span>
      </Link>
      <nav>
        {ITEMS.map((it) => {
          const active = it.href === '/' ? path === '/' : path.startsWith(it.href);
          return (
            <Link key={it.href} href={it.href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}>
              <span className="sn-icon" aria-hidden="true">
                {it.icon}
              </span>
              <span className="sn-text">
                {it.label}
                <small>{it.hint}</small>
              </span>
            </Link>
          );
        })}
      </nav>
      <div className="spacer" />
      <button className="sidenav-logout" onClick={logout}>
        <span aria-hidden="true">⎋</span> Logout
      </button>
    </aside>
  );
}
