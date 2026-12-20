import React, { useState } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { Home, Plus, BookOpen, PieChart, Wallet, LucideIcon } from 'lucide-react';

interface NavItemProps {
  to: string;
  icon: LucideIcon;
  label: string;
  isActive: boolean;
}

const NavItem: React.FC<NavItemProps> = ({ to, icon: Icon, label, isActive }) => (
  <Link 
    to={to} 
    className="flex-1 flex flex-col items-center justify-center gap-1 group"
    aria-label={label}
    aria-current={isActive ? 'page' : undefined}
  >
    <div className={`p-1.5 rounded-md border-2 transition-all ${isActive ? 'bg-neo-yellow border-black shadow-neo-sm' : 'border-transparent group-hover:bg-gray-100 dark:group-hover:bg-zinc-800'}`}>
      <Icon 
        size={24} 
        className={isActive ? 'text-black' : 'text-gray-600 dark:text-zinc-400'} 
        strokeWidth={isActive ? 2.5 : 2} 
      />
    </div>
    <span className={`text-[11px] font-bold uppercase tracking-wide ${isActive ? 'text-black dark:text-zinc-100' : 'text-gray-600 dark:text-zinc-400'}`}>
      {label}
    </span>
  </Link>
);

export const BottomNav: React.FC = () => {
  const location = useLocation();
  const path = location.pathname;
  // The Charts tab lives in the URL; come back to the same view.
  const [chartsSearch, setChartsSearch] = useState('');
  if (path === '/charts' && location.search !== chartsSearch) setChartsSearch(location.search);

  // Hide on login and the full-screen add/edit entry form
  if (['/', '/login', '/add'].includes(path) || path.startsWith('/entry/')) return null;

  const friendMatch = path.match(/^\/friends\/([^/]+)$/);
  const preselectedFriendId = friendMatch ? friendMatch[1] : undefined;

  return (
    <nav 
      className="fixed bottom-0 left-0 w-full bg-white dark:bg-zinc-900 border-t-2 border-black z-50 h-[80px] pb-4 shadow-[0_-4px_0_0_rgba(0,0,0,0.05)]"
      aria-label="Main Navigation"
    >
      <div className="max-w-md mx-auto h-full flex items-center justify-around px-2 relative">
        <NavItem to="/dashboard" icon={Home} label="Home" isActive={path === '/dashboard'} />
        <NavItem to="/ledger" icon={BookOpen} label="Ledger" isActive={path === '/ledger'} />
        
        {/* Floating Add Button Wrapper */}
        <div className="relative -top-6">
            <Link
              to="/add"
              state={preselectedFriendId ? { splitFriendId: preselectedFriendId } : undefined}
              className="flex items-center justify-center w-16 h-16 bg-neo-yellow border-2 border-black shadow-neo hover:scale-105 active:shadow-neo-pressed active:translate-y-[4px] active:translate-x-[4px] transition-all"
              aria-label="Add entry"
            >
                <Plus size={32} className="text-black" strokeWidth={3} />
            </Link>
        </div>

        <NavItem to={`/charts${chartsSearch}`} icon={PieChart} label="Charts" isActive={path === '/charts'} />
        <NavItem to="/wallet" icon={Wallet} label="Wallet" isActive={path === '/wallet'} />
      </div>
    </nav>
  );
};
