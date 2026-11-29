'use client';

import { useState, useEffect, useCallback } from 'react';
import type { UsageStats } from '@/lib/ai/types';

export function useAIUsage() {
  const [stats, setStats] = useState<UsageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchUsageStats = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await fetch('/api/ai/usage');
      if (!response.ok) {
        throw new Error('Failed to fetch usage statistics');
      }
      const data = await response.json();
      setStats(data);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'));
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchUsageStats();
    window.addEventListener('focus',fetchUsageStats);
    return () => window.removeEventListener('focus',fetchUsageStats);
  }, [fetchUsageStats]);

  useEffect(() => {
    const windows = Object.values(stats?.chat.allowance?.windows ?? {});
    const resets = windows.filter(w=>w.limit!==null).map(w=>Date.parse(w.resetAt)).filter(t=>t>Date.now());
    if (!resets.length) return;
    const timer = setTimeout(fetchUsageStats,Math.min(2147480000,Math.min(...resets)-Date.now()+250));
    return () => clearTimeout(timer);
  }, [stats,fetchUsageStats]);

  return {
    stats,
    loading,
    error,
    refreshStats: fetchUsageStats,
  };
}


