import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  useCallback,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth as useClerkAuth, useUser } from '@clerk/react';
import { api, createIdempotencyKey, setAuthToken, setTokenGetter } from '../services/api';

const AuthContext = createContext();

function isValidClerkPublishableKey(key) {
  if (!key || !/^pk_(test|live)_/.test(key)) return false;
  const parts = key.split('_');
  if (parts.length !== 3 || !parts[2]) return false;
  try {
    const decoded = atob(parts[2]);
    return decoded.endsWith('$') && decoded.slice(0, -1).includes('.');
  } catch {
    return false;
  }
}
const rawClerkKey = String(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || '').trim();
export const HAS_CLERK_KEY = isValidClerkPublishableKey(rawClerkKey);
const DEMO_TOKEN = 'demo:demo_owner_1';
const DEMO_SIGNOUT_KEY = 'rd_demo_signed_out';

function ClerkAuthProvider({ children }) {
  const {
    isLoaded,
    isSignedIn,
    sessionId,
    getToken,
    signOut: clerkSignOut,
  } = useClerkAuth();

  const { user: clerkUser } = useUser();

  useEffect(() => {
    if (typeof getToken === 'function') {
      setTokenGetter(getToken);
    }
  }, [getToken]);

  const [user, setUser] = useState(null);
  const [org, setOrg] = useState(null);
  const [checkedSession, setCheckedSession] = useState(null);
  const [checking, setChecking] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [workspaceRequired, setWorkspaceRequired] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const requestVersion = useRef(0);
  const navigate = useNavigate();

  const refresh = useCallback(async () => {
    if (!isLoaded || !isSignedIn || !sessionId) return null;
    const version = ++requestVersion.current;
    setChecking(true);
    setWorkspaceRequired(false);
    try {
      const token = await getToken();
      if (version !== requestVersion.current) return null;
      if (!token) throw new Error('Your sign-in session is not ready.');
      setAuthToken(token);
      const data = await api.getMe();
      if (version !== requestVersion.current) return null;
      if (!data?.user) throw new Error('Could not load your workspace.');
      setUser(data.user);
      setOrg(data.org);
      setAuthError(null);
      return data;
    } catch (error) {
      if (version !== requestVersion.current) return null;
      setUser(null);
      setOrg(null);
      const needsWorkspace = error.code === 'WORKSPACE_REQUIRED';
      setWorkspaceRequired(needsWorkspace);
      setAuthError(needsWorkspace ? null : error.message);
      return null;
    } finally {
      if (version === requestVersion.current) {
        setCheckedSession(sessionId);
        setChecking(false);
      }
    }
  }, [isLoaded, isSignedIn, sessionId, getToken]);

  useEffect(() => {
    if (!isLoaded || signingOut) return;
    if (isSignedIn) {
      refresh();
    } else {
      setAuthToken(null);
      setUser(null);
      setOrg(null);
      setCheckedSession(null);
      setWorkspaceRequired(false);
      setChecking(false);
      setAuthError(null);
    }
    return () => { requestVersion.current++; };
  }, [isLoaded, isSignedIn, signingOut, refresh]);

  const loading = !isLoaded || Boolean(isSignedIn &&
    (checkedSession !== sessionId || checking || !clerkUser));

  const onboardBusiness = async (businessName) => {
    const token = await getToken({ skipCache: true });
    if (!token) throw new Error('Your sign-in session is not ready. Please refresh and try again.');
    setAuthToken(token);
    const data = await api.onboardBusiness(businessName, createIdempotencyKey());
    setUser(data.user);
    setOrg(data.org);
    setAuthError(null);
    return data;
  };

  const completeInvitation = useCallback(async (inviteCode) => {
    const token = await getToken({ skipCache: true });
    if (!token) throw new Error('Your sign-in session is not ready. Please refresh and try again.');
    setAuthToken(token);
    const data = await api.completeInvitation(inviteCode, createIdempotencyKey());
    setUser(data.user);
    setOrg(data.org);
    setAuthError(null);
    return data;
  }, [getToken]);

  const renameOrganization = async (name) => {
    const updated = await api.renameOrganization(name);
    setOrg(previous => previous?.id === updated.id ? { ...previous, name: updated.name } : previous);
    return updated;
  };

  const signOut = async () => {
    if (signingOut) return;
    requestVersion.current++;
    setSigningOut(true);
    try {
      await clerkSignOut();
      setAuthToken(null);
      setUser(null);
      setOrg(null);
      setIsProfileOpen(false);
      navigate('/', { replace: true });
    } catch (error) {
      setAuthError(error.message || 'Could not sign out. Try again.');
      setSigningOut(false);
    }
  };

  const syncMemberPermissions = useCallback((member) => {
    setUser(previous => previous?.id === member.id
      ? { ...previous, permissions: member.permissions }
      : previous);
  }, []);

  const can = (key) =>
    user?.role === 'owner' || Boolean(user?.permissions?.[key]);

  return (
    <AuthContext.Provider
      value={{
        user: isSignedIn && checkedSession === sessionId ? user : null,
        org: isSignedIn && checkedSession === sessionId ? org : null,
        clerkUser: isSignedIn ? clerkUser : null,
        loading,
        isSignedIn,
        signingOut,
        workspaceRequired: isSignedIn && checkedSession === sessionId && workspaceRequired,
        authError,
        isProfileOpen,
        setIsProfileOpen,
        refresh,
        onboardBusiness,
        completeInvitation,
        signOut,
        renameOrganization,
        can,
        syncMemberPermissions,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

function DemoAuthProvider({ children }) {
  const [signedIn, setSignedIn] = useState(() => {
    try {
      return localStorage.getItem(DEMO_SIGNOUT_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [user, setUser] = useState(null);
  const [org, setOrg] = useState(null);
  const [loading, setLoading] = useState(signedIn);
  const [signingOut, setSigningOut] = useState(false);
  const [workspaceRequired, setWorkspaceRequired] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    setTokenGetter(async () => (signedIn ? DEMO_TOKEN : null));
  }, [signedIn]);

  const refresh = useCallback(async () => {
    if (!signedIn) {
      setLoading(false);
      return null;
    }
    setLoading(true);
    setWorkspaceRequired(false);
    try {
      setAuthToken(DEMO_TOKEN);
      const data = await api.getMe();
      setUser(data.user);
      setOrg(data.org);
      setAuthError(null);
      return data;
    } catch (error) {
      setUser(null);
      setOrg(null);
      const needsWorkspace = error.code === 'WORKSPACE_REQUIRED';
      setWorkspaceRequired(needsWorkspace);
      setAuthError(needsWorkspace ? null : error.message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [signedIn]);

  useEffect(() => {
    if (signedIn) {
      refresh();
    } else {
      setAuthToken(null);
      setUser(null);
      setOrg(null);
      setWorkspaceRequired(false);
      setLoading(false);
      setAuthError(null);
    }
  }, [signedIn, refresh]);

  const signInDemo = useCallback(async () => {
    try {
      localStorage.removeItem(DEMO_SIGNOUT_KEY);
    } catch {}
    setSigningOut(false);
    setSignedIn(true);
  }, []);

  const onboardBusiness = async (businessName) => {
    setAuthToken(DEMO_TOKEN);
    const data = await api.onboardBusiness(businessName, createIdempotencyKey());
    setUser(data.user);
    setOrg(data.org);
    setAuthError(null);
    return data;
  };

  const completeInvitation = useCallback(async (inviteCode) => {
    setAuthToken(DEMO_TOKEN);
    const data = await api.completeInvitation(inviteCode, createIdempotencyKey());
    setUser(data.user);
    setOrg(data.org);
    setAuthError(null);
    return data;
  }, []);

  const renameOrganization = async (name) => {
    const updated = await api.renameOrganization(name);
    setOrg(previous => previous?.id === updated.id ? { ...previous, name: updated.name } : previous);
    return updated;
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      localStorage.setItem(DEMO_SIGNOUT_KEY, '1');
    } catch {}
    setAuthToken(null);
    setUser(null);
    setOrg(null);
    setIsProfileOpen(false);
    setSignedIn(false);
    setSigningOut(false);
    navigate('/', { replace: true });
  };

  const syncMemberPermissions = useCallback((member) => {
    setUser(previous => previous?.id === member.id
      ? { ...previous, permissions: member.permissions }
      : previous);
  }, []);

  const can = (key) =>
    user?.role === 'owner' || Boolean(user?.permissions?.[key]);

  return (
    <AuthContext.Provider
      value={{
        user: signedIn ? user : null,
        org: signedIn ? org : null,
        clerkUser: null,
        loading,
        isSignedIn: signedIn,
        signingOut,
        workspaceRequired: signedIn && workspaceRequired,
        authError,
        isProfileOpen,
        setIsProfileOpen,
        refresh,
        signInDemo,
        onboardBusiness,
        completeInvitation,
        signOut,
        renameOrganization,
        can,
        syncMemberPermissions,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const AuthProvider = ({ children }) => {
  if (HAS_CLERK_KEY) {
    return <ClerkAuthProvider>{children}</ClerkAuthProvider>;
  }
  return <DemoAuthProvider>{children}</DemoAuthProvider>;
};

export const useAuth = () => useContext(AuthContext);