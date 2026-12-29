import { BarChart3, ClipboardList, LogOut, Menu, Navigation, ScrollText, Shield, UserCog, Users, X } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import type { Me, Permission } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABEL } from '../auth/permissions';
import { LocationSharingProvider, useSharing } from '../lib/LocationSharing';

const NAV: { to: string; label: string; icon: typeof BarChart3; show: (can: (p: Permission) => boolean, me: Me | null) => boolean }[] = [
  { to: '/', label: 'Dashboard', icon: BarChart3, show: (can) => can('police_dashboard:read') },
  { to: '/cases', label: 'Cases', icon: ClipboardList, show: (can) => can('police_dashboard:read') },
  { to: '/my', label: 'My assignments', icon: Navigation, show: (can) => can('police_case:field_update') },
  { to: '/officers', label: 'Officers', icon: Users, show: (can) => can('officer:read_availability') },
  { to: '/staff', label: 'Staff accounts', icon: UserCog, show: (can) => can('staff:manage') },
  { to: '/audit', label: 'Audit log', icon: ScrollText, show: (can) => can('audit:read') },
];

/** Always-visible reminder for an officer that their position is being shared. */
function SharingIndicator() {
  const { state, share } = useSharing();
  if (!share || state !== 'sharing') return null;
  return <p role="status" className="mx-3 mb-3 flex items-center gap-2 rounded-md bg-emerald-600/20 px-3 py-2 text-xs text-emerald-100"><span className="size-2 animate-pulse rounded-full bg-emerald-400" aria-hidden /> Sharing location</p>;
}

export function Layout() {
  return <LocationSharingProvider><Shell /></LocationSharingProvider>;
}

function Shell() {
  const { user, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex h-full flex-col lg:flex-row">
      <header className="flex items-center justify-between bg-navy-900 px-4 py-3 text-white lg:hidden">
        <span className="flex items-center gap-2 font-semibold"><Shield className="size-5" aria-hidden /> SafeAlert · Police</span>
        <button type="button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen((v) => !v)} className="rounded p-1 hover:bg-white/10">{open ? <X className="size-6" /> : <Menu className="size-6" />}</button>
      </header>
      <aside className={`${open ? 'block' : 'hidden'} z-[1500] bg-navy-900 lg:flex lg:w-64 lg:shrink-0 lg:flex-col`}>
        <div className="hidden border-b border-white/10 px-5 py-5 lg:block">
          <p className="text-xs tracking-widest text-navy-100/70 uppercase">Nepal Police</p>
          <p className="mt-1 flex items-center gap-2 text-lg font-semibold text-white"><Shield className="size-5" aria-hidden /> SafeAlert</p>
          <p className="text-xs text-navy-100/70">Police Authority Dashboard</p>
        </div>
        <nav aria-label="Main" className="flex flex-col gap-1 p-3">
          {NAV.filter((item) => item.show(can, user)).map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === '/'} onClick={() => setOpen(false)} className={({ isActive }) => `flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium ${isActive ? 'bg-white/15 text-white' : 'text-navy-100 hover:bg-white/10'}`}>
              <Icon className="size-4" aria-hidden /> {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto"><SharingIndicator /></div>
        <div className="border-t border-white/10 p-4 text-sm text-navy-100">
          <p className="font-medium text-white">{user?.displayName}</p>
          <p className="text-xs">{ROLE_LABEL[user?.role ?? ''] ?? user?.role}</p>
          <button type="button" onClick={() => void logout()} className="mt-3 inline-flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-white/10"><LogOut className="size-4" /> Sign out</button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8"><Outlet /></main>
    </div>
  );
}
