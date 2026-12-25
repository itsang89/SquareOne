import React, { lazy, Suspense, useDeferredValue, useEffect, useLayoutEffect, useRef } from 'react';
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
import { prefetchCoreRoutes, routeLoaders } from './utils/routes';

// Route-level code splitting — each screen is a separate JS chunk loaded on demand.
const Login = lazy(() => routeLoaders['/login']().then(m => ({ default: m.Login })));
const Home = lazy(() => routeLoaders['/dashboard']().then(m => ({ default: m.Home })));
const Friends = lazy(() => routeLoaders['/friends']().then(m => ({ default: m.Friends })));
const FriendDetail = lazy(() => routeLoaders['/friends/:id']().then(m => ({ default: m.FriendDetail })));
const AddEntry = lazy(() => routeLoaders['/add']().then(m => ({ default: m.AddEntry })));
const Ledger = lazy(() => routeLoaders['/ledger']().then(m => ({ default: m.Ledger })));
const Wallet = lazy(() => routeLoaders['/wallet']().then(m => ({ default: m.Wallet })));
const Charts = lazy(() => routeLoaders['/charts']().then(m => ({ default: m.Charts })));
const Categories = lazy(() => routeLoaders['/settings/categories']().then(m => ({ default: m.Categories })));
const Trips = lazy(() => routeLoaders['/trips']().then(m => ({ default: m.Trips })));
const Subscriptions = lazy(() => routeLoaders['/settings/subscriptions']().then(m => ({ default: m.Subscriptions })));
const Profile = lazy(() => routeLoaders['/profile']().then(m => ({ default: m.Profile })));
const AgentAccess = lazy(() => routeLoaders['/profile/agent-access']().then(m => ({ default: m.AgentAccess })));
const ImportMoneyPlus = lazy(() => routeLoaders['/profile/import']().then(m => ({ default: m.ImportMoneyPlus })));
const ConnectAgent = lazy(() => routeLoaders['/connect-agent']().then(m => ({ default: m.ConnectAgent })));

/** Redirect that shows the loader while the target screen's chunk loads, instead of a blank page. */
const Redirect: React.FC<{ to: string }> = ({ to }) => (
  <>
    <FullPageLoading />
    <Navigate to={to} replace />
  </>
);

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading && !user) {
    return <FullPageLoading />;
  }

  if (!user) {
    return <Redirect to="/login" />;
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
  // Requested location updates at once (tab highlight, history). The displayed one lags until its lazy screen is ready.
  const requested = useLocation();
  const deferred = useDeferredValue(requested);
  const pending = deferred.pathname !== requested.pathname;
  const location = pending ? deferred : requested;
  const navType = useNavigationType();
  const { prefersReducedMotion } = useAnimations();

  useEffect(() => {
    if (user) prefetchCoreRoutes();
  }, [user]);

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
      {/* Suspense stays outside the keyed wrapper, so the old screen shows until the next one is ready. */}
      <Suspense fallback={<FullPageLoading />}>
        <motion.div
          key={location.pathname}
          inert={pending} // the outgoing screen must not change the URL or history
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.16, ease: EASE_OUT_EXPO }}
        >
          <Routes location={location}>
            <Route path="/" element={user ? <Redirect to="/dashboard" /> : <Login />} />
            <Route path="/login" element={user ? <Redirect to="/dashboard" /> : <Login />} />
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
        </motion.div>
      </Suspense>
      {user && <GlobalSearch />}
      {user && <BottomNav />}
      <ToastContainer />
    </div>
  );
};

/** Remount AppProvider whenever the authenticated user changes so in-flight state never leaks across accounts. */
const UserScopedAppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  return <AppProvider key={user?.id ?? 'anon'}>{children}</AppProvider>;
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      {/* Urgent location updates; AppContent defers only the displayed screen. */}
      <HashRouter unstable_useTransitions={false}>
        <ToastProvider>
          <AuthProvider>
            <UserScopedAppProvider>
              <SearchProvider>
                <ErrorBoundary>
                  <AppContent />
                </ErrorBoundary>
              </SearchProvider>
            </UserScopedAppProvider>
          </AuthProvider>
        </ToastProvider>
      </HashRouter>
    </MotionConfig>
  );
}
