'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { logout } from '@/lib/api';

export default function TopNav() {
  const path = usePathname();
  return (
    <header className="topnav">
      <Link href="/" className="brand">
        <span aria-hidden="true">🧲</span> Magnet Studio
      </Link>
      <nav>
        <Link href="/" className={path === '/' ? 'active' : ''} aria-current={path === '/' ? 'page' : undefined}>
          Orders
        </Link>
        <Link href="/customers" className={path === '/customers' ? 'active' : ''} aria-current={path === '/customers' ? 'page' : undefined}>
          Customers
        </Link>
        <Link href="/photos" className={path === '/photos' ? 'active' : ''} aria-current={path === '/photos' ? 'page' : undefined}>
          Photo library
        </Link>
        <Link href="/labels" className={path === '/labels' ? 'active' : ''} aria-current={path === '/labels' ? 'page' : undefined}>
          Label print
        </Link>
      </nav>
      <div className="spacer" />
      <button className="btn ghost sm" onClick={logout}>
        Logout
      </button>
    </header>
  );
}
