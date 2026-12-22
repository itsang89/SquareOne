import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { User as SupabaseUser, Session, AuthError } from '@supabase/supabase-js';
import { clearStoredSession, storedSession, supabase } from '../utils/supabase';
import { clearCaches, loadCachedProfile, saveCachedProfile } from '../utils/offline';
import { DEMO_USER, IS_DEMO_MODE } from '../utils/demoSeed';
import { User } from '../types';

// Build the hash-based redirect URL so Supabase lands inside the HashRouter SPA.
// e.g. https://myapp.com/#/dashboard instead of https://myapp.com/dashboard
const authRedirectTo = (path: string) => `${window.location.origin}/#${path}`;

const createFallbackProfile = (supabaseUser: SupabaseUser): User => ({
  id: supabaseUser.id,
  name: supabaseUser.user_metadata?.name || supabaseUser.email?.split('@')[0] || 'User',
  email: supabaseUser.email || '',
  avatar:
    supabaseUser.user_metadata?.avatar_url ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(
      supabaseUser.user_metadata?.name || supabaseUser.email?.split('@')[0] || 'User',
    )}&background=random`,
});

const sameProfile = (a: User | null, b: User): boolean =>
  !!a && a.id === b.id && a.name === b.name && a.email === b.email && a.avatar === b.avatar;

const initialHydratedAuth = (): { session: Session | null; user: User | null } => {
  if (IS_DEMO_MODE) return { session: null, user: DEMO_USER };
  const saved = storedSession();
  if (!saved?.user) return { session: null, user: null };
  const cached = loadCachedProfile<User>(saved.user.id);
  const user = cached?.id === saved.user.id ? cached : createFallbackProfile(saved.user);
  return { session: saved, user };
};

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isProcessing: boolean;
  signInWithPassword: (email: string, password: string) => Promise<{ error: AuthError | Error | null }>;
  signUp: (email: string, password: string, name?: string) => Promise<{ error: AuthError | Error | null }>;
  signInWithGoogle: (returnPath?: string) => Promise<{ error: AuthError | Error | null }>;
  signInWithApple: (returnPath?: string) => Promise<{ error: AuthError | Error | null }>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Hydrate synchronously from the saved session + cached profile so the app paints immediately
  // and fetches profile + ledger data in parallel instead of serially blocking on profiles RTT.
  const initialRef = useRef<{ session: Session | null; user: User | null } | null>(null);
  if (initialRef.current === null) initialRef.current = initialHydratedAuth();
  const [user, setUser] = useState<User | null>(initialRef.current.user);
  const [session, setSession] = useState<Session | null>(initialRef.current.session);
  const [loading, setLoading] = useState(!IS_DEMO_MODE && !initialRef.current.user);
  const [isProcessing, setIsProcessing] = useState(false);
  const isLoadingProfileRef = useRef(false);
  /** ID of the user now signed in, readable from the auth listener. */
  const userIdRef = useRef<string | null>(initialRef.current.user?.id ?? null);
  // Monotonically-increasing counter used to detect and discard stale profile
  // responses that arrive after a timeout fallback has already been applied.
  const profileRequestIdRef = useRef(0);

  // Load user profile from database with timeout.
  // Uses a request-ID guard so that if the DB query resolves after the timeout
  // fallback has been committed, the stale result is silently ignored.
  const loadUserProfile = useCallback(async (supabaseUser: SupabaseUser): Promise<User | null> => {
    const fallbackProfile = (): User => {
      const cached = loadCachedProfile<User>(supabaseUser.id);
      if (cached?.id === supabaseUser.id) return cached;
      return createFallbackProfile(supabaseUser);
    };

    const requestId = ++profileRequestIdRef.current;

    const queryPromise = supabase
      .from('profiles')
      .select('id, name, avatar')
      .eq('id', supabaseUser.id)
      .single();

    let timeoutId: ReturnType<typeof setTimeout>;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('Profile query timeout')), 5000);
    });

    try {
      const { data, error } = await Promise.race([queryPromise, timeoutPromise]);
      clearTimeout(timeoutId!);

      if (requestId !== profileRequestIdRef.current) return null;

      if (error) {
        console.warn('Profile not found, using fallback:', error.message);
        return fallbackProfile();
      }

      const profile: User = {
        id: data.id,
        name: data.name || supabaseUser.email?.split('@')[0] || 'User',
        email: supabaseUser.email || '',
        avatar:
          data.avatar ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(data.name || 'User')}&background=random`,
      };
      saveCachedProfile(profile.id, profile);
      return profile;
    } catch {
      clearTimeout(timeoutId!);
      if (requestId !== profileRequestIdRef.current) return null;
      // Timeout or thrown network error — ignore late query resolution from this attempt.
      void Promise.resolve(queryPromise).catch(() => {});
      console.warn('Profile query timeout, using fallback');
      return fallbackProfile();
    }
  }, []);

  /** Load the profile and set the user. If a newer request took over, that one finishes the job. */
  const applyProfile = useCallback(async (supabaseUser: SupabaseUser) => {
    const profile = await loadUserProfile(supabaseUser);
    if (profile === null) return;
    userIdRef.current = profile.id;
    // Keep the same object when nothing changed, so downstream consumers skip re-renders.
    setUser((prev) => (sameProfile(prev, profile) ? prev : profile));
    setLoading(false);
  }, [loadUserProfile]);

  const applySignedOut = useCallback(() => {
    profileRequestIdRef.current++; // a profile still loading must not sign the user back in
    userIdRef.current = null;
    setSession(null);
    setUser(null);
    setLoading(false);
  }, []);

  // Initialize auth state
  useEffect(() => {
    if (IS_DEMO_MODE) return;
    let mounted = true;

    const initAuth = async () => {
      // Open straight from the saved session. getSession would first refresh an expired token, which on a dead
      // connection takes ~50 s and then looks signed out. If the server refuses the refresh, SIGNED_OUT follows.
      const saved = storedSession();
      if (saved?.user) {
        setSession(saved);
        await applyProfile(saved.user);
        return;
      }
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (!mounted) return;
        if (!session?.user) return applySignedOut();
        setSession(session);
        await applyProfile(session.user);
      } catch (error) {
        console.error('Auth initialization error:', error);
        if (mounted) applySignedOut();
      }
    };

    void initAuth();

    // Never await a Supabase call in this callback: it runs inside the auth lock those calls wait for,
    // so every request would hang until the profile query times out.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      // A token refresh that failed on the network is not a sign-out: the saved session is still there.
      if (!session && event !== 'SIGNED_OUT' && storedSession()) return;
      if (event === 'SIGNED_OUT') clearCaches(); // also covers a sign-out from a rejected token refresh

      // Skip if we're already in the middle of loading a profile from signInWithPassword
      if (isLoadingProfileRef.current && event === 'SIGNED_IN') return;

      if (!session?.user) return applySignedOut();
      setSession(session);
      // Tab focus and token refreshes repeat the same user: nothing to load.
      if (userIdRef.current === session.user.id) return;
      // Switch user identity synchronously so AppProvider remounts immediately and never runs
      // old-user writes or cache persistence under the new session while profiles loads.
      userIdRef.current = session.user.id;
      const cached = loadCachedProfile<User>(session.user.id);
      setUser(cached?.id === session.user.id ? cached : createFallbackProfile(session.user));
      setLoading(false);
      void applyProfile(session.user);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [applyProfile, applySignedOut]);

  const signInWithPassword = useCallback(async (email: string, password: string) => {
    setIsProcessing(true);
    isLoadingProfileRef.current = true;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      
      if (error) {
        return { error };
      }
      
      if (data.user) {
        await applyProfile(data.user);
        setSession(data.session);
      }
      
      return { error: null };
    } catch (error) {
      console.error('Sign in error:', error);
      return { error: error instanceof Error ? new Error(error.message) : null };
    } finally {
      setIsProcessing(false);
      isLoadingProfileRef.current = false;
    }
  }, [applyProfile]);

  const signUp = useCallback(async (email: string, password: string, name?: string) => {
    setIsProcessing(true);
    try {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            name: name || email.split('@')[0],
          },
          emailRedirectTo: authRedirectTo('/dashboard'),
        },
      });
      return { error };
    } finally {
      setIsProcessing(false);
    }
  }, []);

  const signInWithGoogle = useCallback(async (returnPath = '/dashboard') => {
    setIsProcessing(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: authRedirectTo(returnPath),
        },
      });
      return { error };
    } finally {
      setIsProcessing(false);
    }
  }, []);

  const signInWithApple = useCallback(async (returnPath = '/dashboard') => {
    setIsProcessing(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'apple',
        options: {
          redirectTo: authRedirectTo(returnPath),
        },
      });
      return { error };
    } finally {
      setIsProcessing(false);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    if (!session?.user) return;
    const expectedId = session.user.id;
    const profile = await loadUserProfile(session.user);
    if (profile === null || userIdRef.current !== expectedId) return;
    setUser((prev) => (sameProfile(prev, profile) ? prev : profile));
    setLoading(false);
  }, [session, loadUserProfile]);

  const signOut = useCallback(async () => {
    setIsProcessing(true);
    try {
      // Offline, signOut errors before clearing the saved session (even scope 'local' calls the server). Clear it ourselves.
      const { error } = await supabase.auth.signOut();
      if (error) clearStoredSession();
      clearCaches(); // don't leave a readable copy of the ledger on a shared device
      applySignedOut();
    } finally {
      setIsProcessing(false);
    }
  }, [applySignedOut]);

  const value = useMemo<AuthContextType>(() => ({
    user,
    session,
    loading,
    isProcessing,
    signInWithPassword,
    signUp,
    signInWithGoogle,
    signInWithApple,
    signOut,
    refreshUser,
  }), [user, session, loading, isProcessing, signInWithPassword, signUp, signInWithGoogle, signInWithApple, signOut, refreshUser]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
