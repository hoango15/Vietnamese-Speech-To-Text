import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../../shared/api/client";
import type { Session, User } from "../../shared/types";

export const AuthContext = createContext<{
  user: User | null;
  update: (user: User) => void;
  sessionEnded: boolean;
  avatarUrl?: string;
  reloadAvatar?: () => void;
}>({ user: null, update: () => {}, sessionEnded: false });

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({
  children,
}: {
  children: (ready: boolean) => ReactNode;
}) {
  const [session, setSession] = useState<Session | null>(null),
    [sessionEnded, setSessionEnded] = useState(false),
    [ready, setReady] = useState(false);
  const hadSession = useRef(false);
  const userId = session?.user.user_id;
  const [avatar, setAvatar] = useState<{ userId: string; url: string }>();
  const [avatarRequest, setAvatarRequest] = useState<{ userId: string; revision: number }>();
  useEffect(() => {
    if (!userId || avatarRequest?.userId !== userId) return;
    const controller = new AbortController();
    let url: string | undefined;
    api.blob("/users/me/avatar", { signal: controller.signal }).then(image => {
      if (controller.signal.aborted || !image.size || !image.type.startsWith("image/")) return;
      url = URL.createObjectURL(image);
      setAvatar({ userId, url });
    }).catch(() => {});
    return () => {
      controller.abort();
      if (url) {
        URL.revokeObjectURL(url);
        setAvatar(current => current?.url === url ? undefined : current);
      }
    };
  }, [userId, avatarRequest]);
  useEffect(() => {
    api.onSession = (value) => {
      if (value) setSessionEnded(false);
      else if (hadSession.current) setSessionEnded(true);
      hadSession.current = Boolean(value);
      setSession(value);
    };
    api
      .refresh()
      .catch(() => {})
      .finally(() => setReady(true));
    return () => {
      api.onSession = () => {};
    };
  }, []);
  return (
    <AuthContext.Provider
      value={{
        user: session?.user ?? null,
        sessionEnded,
        avatarUrl: avatar?.userId === userId ? avatar?.url : undefined,
        reloadAvatar: () => { if (userId) setAvatarRequest(old => ({ userId, revision: (old?.revision ?? 0) + 1 })); },
        update: (user) => setSession((old) => (old ? { ...old, user } : null)),
      }}
    >
      {children(ready)}
    </AuthContext.Provider>
  );
}
