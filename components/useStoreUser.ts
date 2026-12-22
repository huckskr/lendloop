"use client";

import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";

/** Makes sure the signed-in Clerk user has a Convex user record, then returns the profile. */
export function useStoreUser() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [stored, setStored] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!isAuthenticated) return;
    store({})
      .then(() => setStored(true))
      .catch(() => setError("We couldn't load your profile. Please refresh the page."));
  }, [isAuthenticated, store]);
  const me = useQuery(api.users.me, stored ? {} : "skip");
  return {
    isLoading: !error && (isLoading || (isAuthenticated && (!stored || me === undefined))),
    me: me ?? null,
    error,
  };
}
