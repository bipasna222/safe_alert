import { BarChart3, FileText, LogOut, Map as MapIcon, Menu, ScrollText, ShieldAlert, Siren, X } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { ROLE_LABEL } from '../auth/permissions';
import { useAuth } from '../auth/AuthContext';
import type { Permission } from '../api/types';

const NAV: { to: string; label: string; icon: typeof BarChart3; needs: Permission }[] = [
  { to: '/', label: 'Dashboard', icon: BarChart3, needs: 'dashboard:read' },
  { to: '/reports', label: 'Disaster reports', icon: FileText, needs: 'disaster_report:review' },
  { to: '/map', label: 'Map', icon: MapIcon, needs: 'disaster_report:review' },
  { to: '/zones', label: 'Danger zones', icon: ShieldAlert, needs: 'zone:read' },
  { to: '/alerts', label: 'Alerts & history', icon: Siren, needs: 'alert:read' },
  { to: '/audit', label: 'Audit log', icon: ScrollText, needs: 'audit:read' },
];

export function Layout() {
  const { user, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = (
    <nav aria-label="Main" className="flex flex-col gap-1 p-3">
      {NAV.filter((item) => can(item.needs)).map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)} className={({ isActive }) => `flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium ${isActive ? 'bg-white/15 text-white' : 'text-navy-100 hover:bg-white/10'}`}>
          <Icon className="size-4" aria-hidden /> {label}
        </NavLink>
      ))}
    </nav>
  );
  return (
    <div className="flex h-full flex-col lg:flex-row">
      <header className="flex items-center justify-between bg-navy-900 px-4 py-3 text-white lg:hidden">
        <span className="font-semibold">SafeAlert · Government</span>
        <button type="button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen((v) => !v)} className="rounded p-1 hover:bg-white/10">{open ? <X className="size-6" /> : <Menu className="size-6" />}</button>
      </header>
      <aside className={`${open ? 'block' : 'hidden'} z-[1500] bg-navy-900 lg:flex lg:w-64 lg:shrink-0 lg:flex-col`}>
        <div className="hidden border-b border-white/10 px-5 py-5 lg:block">
          <p className="text-xs tracking-widest text-navy-100/70 uppercase">Government of Nepal</p>
          <p className="mt-1 text-lg font-semibold text-white">SafeAlert</p>
          <p className="text-xs text-navy-100/70">Administration Dashboard</p>
        </div>
        {nav}
        <div className="mt-auto border-t border-white/10 p-4 text-sm text-navy-100">
          <p className="font-medium text-white">{user?.displayName}</p>
          <p className="text-xs">{ROLE_LABEL[user?.role ?? ''] ?? user?.role}</p>
          <button type="button" onClick={() => void logout()} className="mt-3 inline-flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-white/10"><LogOut className="size-4" /> Sign out</button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8"><Outlet /></main>
    </div>
  );
}
