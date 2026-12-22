"use client";

import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";

/** Makes sure the signed-in Clerk user has a Convex user record, then returns the profile. */
export function useStoreUser() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [stored, setStored] = useState(false);
  useEffect(() => {
    if (!isAuthenticated) return;
    store({}).then(() => setStored(true));
  }, [isAuthenticated, store]);
  const me = useQuery(api.users.me, stored ? {} : "skip");
  return { isLoading: isLoading || (isAuthenticated && (!stored || me === undefined)), me: me ?? null };
}
