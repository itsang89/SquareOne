import React, { useState } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Home, Plus, BookOpen, PieChart, Wallet, LucideIcon } from 'lucide-react';
import { EASE_OUT_EXPO, springs } from '../utils/animations';
import { useAnimations } from '../hooks/useAnimations';
import { prefetchRoute } from '../utils/routes';

interface NavItemProps {
  to: string;
  icon: LucideIcon;
  label: string;
  isActive: boolean;
}

const NavItem: React.FC<NavItemProps> = ({ to, icon: Icon, label, isActive }) => {
  const { getTransition } = useAnimations();
  return (
    <Link
      to={to}
      onMouseEnter={() => prefetchRoute(to)}
      onTouchStart={() => prefetchRoute(to)}
      onFocus={() => prefetchRoute(to)}
      className="flex-1 flex flex-col items-center justify-center gap-1 group py-1 select-none"
      aria-label={label}
      aria-current={isActive ? 'page' : undefined}
    >
      <div className="relative p-1.5 flex items-center justify-center">
        {isActive && (
          <motion.span
            layoutId="bottom-nav-plate"
            className="absolute inset-0 bg-neo-yellow border-2 border-black shadow-neo-sm"
            transition={getTransition(springs.plate)}
            aria-hidden="true"
          />
        )}
        <span
          className={`relative z-10 flex items-center justify-center motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-active:scale-90 ${
            isActive ? '' : 'motion-safe:group-hover:-translate-y-0.5'
          }`}
        >
          <Icon
            size={22}
            className={isActive ? 'text-black' : 'text-gray-600 dark:text-zinc-400 group-hover:text-black dark:group-hover:text-zinc-100 transition-colors'}
            strokeWidth={isActive ? 2.6 : 2}
          />
        </span>
      </div>
      <span
        className={`text-[10px] font-black uppercase tracking-wider transition-colors duration-150 ${
          isActive ? 'text-black dark:text-zinc-100' : 'text-gray-600 dark:text-zinc-400 group-hover:text-black dark:group-hover:text-zinc-200'
        }`}
      >
        {label}
      </span>
    </Link>
  );
};

export const BottomNav: React.FC = () => {
  const location = useLocation();
  const path = location.pathname;
  const { prefersReducedMotion } = useAnimations();
  // The Charts tab lives in the URL; come back to the same view.
  const [chartsSearch, setChartsSearch] = useState('');
  if (path === '/charts' && location.search !== chartsSearch) setChartsSearch(location.search);

  const hidden = ['/', '/login', '/add'].includes(path) || path.startsWith('/entry/');
  const friendMatch = path.match(/^\/friends\/([^/]+)$/);
  const preselectedFriendId = friendMatch ? friendMatch[1] : undefined;

  return (
    <AnimatePresence>
      {!hidden && (
        <motion.nav
          key="bottom-nav"
          initial={prefersReducedMotion ? false : { y: 84, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { y: 84, opacity: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
          className="fixed bottom-0 left-0 w-full bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border-t-2 border-black z-50 h-[78px] pb-3 shadow-[0_-4px_0_0_rgba(0,0,0,0.06)]"
          aria-label="Main Navigation"
        >
          <div className="max-w-lg mx-auto h-full flex items-center justify-around px-2 relative">
            <NavItem to="/dashboard" icon={Home} label="Home" isActive={path === '/dashboard'} />
            <NavItem to="/ledger" icon={BookOpen} label="Ledger" isActive={path === '/ledger'} />

            {/* Floating Add Button */}
            <div className="relative -top-5 px-1">
              <Link
                to="/add"
                state={preselectedFriendId ? { splitFriendId: preselectedFriendId } : undefined}
                onMouseEnter={() => prefetchRoute('/add')}
                onTouchStart={() => prefetchRoute('/add')}
                onFocus={() => prefetchRoute('/add')}
                className="group flex items-center justify-center w-14 h-14 bg-neo-yellow border-2 border-black shadow-neo neo-press"
                aria-label="Add entry"
              >
                <Plus
                  size={30}
                  className="text-black motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out motion-safe:group-hover:rotate-90 motion-safe:group-active:scale-90"
                  strokeWidth={3}
                />
              </Link>
            </div>

            <NavItem to={`/charts${chartsSearch}`} icon={PieChart} label="Charts" isActive={path === '/charts'} />
            <NavItem to="/wallet" icon={Wallet} label="Wallet" isActive={path === '/wallet'} />
          </div>
        </motion.nav>
      )}
    </AnimatePresence>
  );
};
