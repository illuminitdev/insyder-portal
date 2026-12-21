"use client";

import { useCallback, useEffect, useState } from "react";
import { SUPPORT_CHANGED, type SupportApi } from "@/lib/api/support";
import { useActiveInterval } from "./useActiveInterval";

/** Unread messages in an inbox, for menu counts. Pass null when this person has no inbox. */
export function useUnreadSupport(api: SupportApi | null): number {
  const [unread, setUnread] = useState(0);

  const load = useCallback(() => {
    if (!api) return setUnread(0);
    api
      .inbox("open")
      .then((r) => setUnread(r.counts.unread))
      .catch(() => undefined);
  }, [api]);

  useEffect(() => {
    load();
    window.addEventListener(SUPPORT_CHANGED, load);
    return () => window.removeEventListener(SUPPORT_CHANGED, load);
  }, [load]);
  useActiveInterval(load, 60_000, Boolean(api));

  return unread;
}
