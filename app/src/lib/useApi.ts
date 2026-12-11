import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { api } from "./api";

/** Loads `path` whenever the screen comes into focus (and when `path` changes); `refresh` for pull-to-refresh. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    async (manual = false) => {
      if (!path) return;
      if (manual) setRefreshing(true);
      try {
        setData(await api<T>(path));
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setRefreshing(false);
      }
    },
    [path],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const refresh = useCallback(() => load(true), [load]);
  const reload = useCallback(() => load(), [load]);
  return { data, error, refreshing, refresh, reload, setData };
}
