import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { HashRouter, Routes, Route, Navigate, useLocation, useNavigationType } from 'react-router-dom';
import { motion, MotionConfig } from 'framer-motion';
import { BottomNav } from './components/BottomNav';
import { GlobalSearch } from './components/GlobalSearch';
import { AppProvider } from './context/AppContext';
import { SearchProvider } from './context/SearchContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './components/ToastContext';
import { ToastContainer } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FullPageLoading } from './components/LoadingSpinner';
import { OfflineBanner } from './components/OfflineBanner';
import { EASE_OUT_EXPO } from './utils/animations';
import { useAnimations } from './hooks/useAnimations';

// Route-level code splitting — each screen is a separate JS chunk loaded on demand.
const Login = lazy(() => import('./screens/Login').then(m => ({ default: m.Login })));
const Home = lazy(() => import('./screens/Home').then(m => ({ default: m.Home })));
const Friends = lazy(() => import('./screens/Friends').then(m => ({ default: m.Friends })));
const FriendDetail = lazy(() => import('./screens/FriendDetail').then(m => ({ default: m.FriendDetail })));
const AddEntry = lazy(() => import('./screens/AddEntry').then(m => ({ default: m.AddEntry })));
const Ledger = lazy(() => import('./screens/Ledger').then(m => ({ default: m.Ledger })));
const Wallet = lazy(() => import('./screens/Wallet').then(m => ({ default: m.Wallet })));
const Charts = lazy(() => import('./screens/Charts').then(m => ({ default: m.Charts })));
const Categories = lazy(() => import('./screens/Categories').then(m => ({ default: m.Categories })));
const Trips = lazy(() => import('./screens/Trips').then(m => ({ default: m.Trips })));
const Subscriptions = lazy(() => import('./screens/Subscriptions').then(m => ({ default: m.Subscriptions })));
const Profile = lazy(() => import('./screens/Profile').then(m => ({ default: m.Profile })));
const AgentAccess = lazy(() => import('./screens/AgentAccess').then(m => ({ default: m.AgentAccess })));
const ImportMoneyPlus = lazy(() => import('./screens/ImportMoneyPlus').then(m => ({ default: m.ImportMoneyPlus })));
const ConnectAgent = lazy(() => import('./screens/ConnectAgent').then(m => ({ default: m.ConnectAgent })));

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading && !user) {
    return <FullPageLoading />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  // One phone-width column on every screen, so rows and headers don't stretch across a desktop window.
  return (
    <div className="max-w-lg mx-auto sm:border-x-2 border-black min-h-screen">
      <OfflineBanner />
      <ErrorBoundary>{children}</ErrorBoundary>
    </div>
  );
};

const AppContent: React.FC = () => {
  const { user } = useAuth();
  const location = useLocation();
  const navType = useNavigationType();
  const { prefersReducedMotion } = useAnimations();

  // Save scroll per history entry so Back (POP) restores exact scroll position, while forward screen switches start at top.
  const scrollMapRef = useRef(new Map<string, number>());
  const currentKeyRef = useRef(location.key);
  const prevPathRef = useRef(location.pathname);
  const restoringRef = useRef(false);

  useEffect(() => {
    const onScroll = () => {
      if (!restoringRef.current) {
        scrollMapRef.current.set(currentKeyRef.current, window.scrollY);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useLayoutEffect(() => {
    const pathChanged = prevPathRef.current !== location.pathname;
    prevPathRef.current = location.pathname;
    currentKeyRef.current = location.key;
    if (!pathChanged) return;

    if (navType === 'POP') {
      const saved = scrollMapRef.current.get(location.key);
      if (saved !== undefined) {
        restoringRef.current = true;
        window.scrollTo({ top: saved, behavior: 'instant' as ScrollBehavior });
        const raf = requestAnimationFrame(() => {
          window.scrollTo({ top: saved, behavior: 'instant' as ScrollBehavior });
          restoringRef.current = false;
        });
        return () => {
          cancelAnimationFrame(raf);
          restoringRef.current = false;
        };
      }
      return;
    }

    restoringRef.current = true;
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    const raf = requestAnimationFrame(() => {
      restoringRef.current = false;
    });
    return () => {
      cancelAnimationFrame(raf);
      restoringRef.current = false;
    };
  }, [location.key, location.pathname, navType]);

  return (
    <div className="min-h-screen bg-neo-bg dark:bg-zinc-950 transition-colors duration-300">
      {/* Enter-only, opacity-only transition: old routes unmount immediately (no stale focus/handlers) and fixed footers never jump. */}
      <motion.div
        key={location.pathname}
        initial={prefersReducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.16, ease: EASE_OUT_EXPO }}
      >
        <Suspense fallback={<FullPageLoading />}>
          <Routes location={location}>
            <Route path="/" element={user ? <Navigate to="/dashboard" replace /> : <Login />} />
            <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <Login />} />
            <Route path="/connect-agent" element={<ErrorBoundary><ConnectAgent /></ErrorBoundary>} />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <Home />
                </ProtectedRoute>
              }
            />
            <Route
              path="/friends"
              element={
                <ProtectedRoute>
                  <Friends />
                </ProtectedRoute>
              }
            />
            <Route
              path="/friends/:id"
              element={
                <ProtectedRoute>
                  <FriendDetail />
                </ProtectedRoute>
              }
            />
            <Route
              path="/add"
              element={
                <ProtectedRoute>
                  <AddEntry />
                </ProtectedRoute>
              }
            />
            <Route
              path="/entry/:id"
              element={
                <ProtectedRoute>
                  <AddEntry />
                </ProtectedRoute>
              }
            />
            <Route
              path="/ledger"
              element={
                <ProtectedRoute>
                  <Ledger />
                </ProtectedRoute>
              }
            />
            <Route
              path="/wallet"
              element={
                <ProtectedRoute>
                  <Wallet />
                </ProtectedRoute>
              }
            />
            <Route
              path="/charts"
              element={
                <ProtectedRoute>
                  <Charts />
                </ProtectedRoute>
              }
            />
            <Route
              path="/trips"
              element={
                <ProtectedRoute>
                  <Trips />
                </ProtectedRoute>
              }
            />
            <Route
              path="/profile"
              element={
                <ProtectedRoute>
                  <Profile />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings/categories"
              element={
                <ProtectedRoute>
                  <Categories />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings/subscriptions"
              element={
                <ProtectedRoute>
                  <Subscriptions />
                </ProtectedRoute>
              }
            />
            <Route
              path="/profile/import"
              element={
                <ProtectedRoute>
                  <ImportMoneyPlus />
                </ProtectedRoute>
              }
            />
            <Route
              path="/profile/agent-access"
              element={
                <ProtectedRoute>
                  <AgentAccess key={user?.id} />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
      </motion.div>
      {user && <GlobalSearch />}
      {user && <BottomNav />}
      <ToastContainer />
    </div>
  );
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <HashRouter>
        <ToastProvider>
          <AuthProvider>
            <AppProvider>
              <SearchProvider>
                <ErrorBoundary>
                  <AppContent />
                </ErrorBoundary>
              </SearchProvider>
            </AppProvider>
          </AuthProvider>
        </ToastProvider>
      </HashRouter>
    </MotionConfig>
  );
}
