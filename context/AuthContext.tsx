import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { User as SupabaseUser, Session, AuthError } from '@supabase/supabase-js';
import { clearStoredSession, storedSession, supabase } from '../utils/supabase';
import { clearCaches } from '../utils/offline';
import { DEMO_USER, IS_DEMO_MODE } from '../utils/demoSeed';
import { User } from '../types';

// Build the hash-based redirect URL so Supabase lands inside the HashRouter SPA.
// e.g. https://myapp.com/#/dashboard instead of https://myapp.com/dashboard
const authRedirectTo = (path: string) => `${window.location.origin}/#${path}`;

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
  const [user, setUser] = useState<User | null>(() => (IS_DEMO_MODE ? DEMO_USER : null));
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(!IS_DEMO_MODE);
  const [isProcessing, setIsProcessing] = useState(false);
  const isLoadingProfileRef = useRef(false);
  /** ID of the user now signed in, readable from the auth listener. */
  const userIdRef = useRef<string | null>(null);
  // Monotonically-increasing counter used to detect and discard stale profile
  // responses that arrive after a timeout fallback has already been applied.
  const profileRequestIdRef = useRef(0);

  // Load user profile from database with timeout.
  // Uses a request-ID guard so that if the DB query resolves after the timeout
  // fallback has been committed, the stale result is silently ignored.
  const loadUserProfile = useCallback(async (supabaseUser: SupabaseUser): Promise<User | null> => {
    const createFallbackProfile = (): User => ({
      id: supabaseUser.id,
      name: supabaseUser.user_metadata?.name || supabaseUser.email?.split('@')[0] || 'User',
      email: supabaseUser.email || '',
      avatar:
        supabaseUser.user_metadata?.avatar_url ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(
          supabaseUser.user_metadata?.name || supabaseUser.email?.split('@')[0] || 'User',
        )}&background=random`,
    });

    const requestId = ++profileRequestIdRef.current;

    const queryPromise = supabase
      .from('profiles')
      .select('*')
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
        return createFallbackProfile();
      }

      return {
        id: data.id,
        name: data.name || supabaseUser.email?.split('@')[0] || 'User',
        email: data.email || supabaseUser.email || '',
        avatar:
          data.avatar ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(data.name || 'User')}&background=random`,
      };
    } catch {
      clearTimeout(timeoutId!);
      if (requestId !== profileRequestIdRef.current) return null;
      // Timeout or thrown network error — ignore late query resolution from this attempt.
      void Promise.resolve(queryPromise).catch(() => {});
      console.warn('Profile query timeout, using fallback');
      return createFallbackProfile();
    }
  }, []);

  /** Load the profile and set the user. If a newer request took over, that one finishes the job. */
  const applyProfile = useCallback(async (supabaseUser: SupabaseUser) => {
    const profile = await loadUserProfile(supabaseUser);
    if (profile === null) return;
    userIdRef.current = profile.id;
    // Keep the same object when the identity hasn't changed, so downstream contexts don't re-fetch.
    setUser((prev) => (prev?.id === profile.id ? prev : profile));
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
      setLoading(true);
      void applyProfile(session.user);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [applyProfile, applySignedOut]);

  const signInWithPassword = async (email: string, password: string) => {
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
  };

  const signUp = async (email: string, password: string, name?: string) => {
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
  };

  const signInWithGoogle = async (returnPath = '/dashboard') => {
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
  };

  const signInWithApple = async (returnPath = '/dashboard') => {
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
  };

  const refreshUser = async () => {
    if (!session?.user) return;
    const profile = await loadUserProfile(session.user);
    if (profile === null) return;
    setUser(profile);
    setLoading(false);
  };

  const signOut = async () => {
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
  };

  const value: AuthContextType = {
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
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
