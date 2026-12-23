import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import type { Permission } from "../../shared/permissions.ts";
import { api, type Me } from "./api.ts";

interface AuthValue {
  me: Me;
  can: (permission: Permission) => boolean;
}

const AuthContext = createContext<AuthValue | null>(null);

export function useMeQuery() {
  const qc = useQueryClient();
  useEffect(() => {
    const onExpired = () => qc.setQueryData(["me"], null);
    window.addEventListener("oturum-kapandi", onExpired);
    return () => window.removeEventListener("oturum-kapandi", onExpired);
  }, [qc]);
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/api/auth/me").catch(() => null),
    staleTime: Infinity,
  });
}

export function AuthProvider({ me, children }: { me: Me; children: ReactNode }) {
  const can = (p: Permission) => me.user.isAdmin || me.user.permissions.includes(p);
  return <AuthContext.Provider value={{ me, can }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth AuthProvider içinde kullanılmalı");
  return v;
}
