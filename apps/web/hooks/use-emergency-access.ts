"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ActivateEmergencyAccessDto } from "@nodedr-restaurant/types";
import { api } from "@/lib/api";

export interface EmergencyGrant {
  id: string;
  permissions: string[];
  reason: string;
  startsAt: string;
  expiresAt: string;
  endedAt: string | null;
  endedReason: string | null;
  user?: { name: string };
}

export interface EmergencyStatus {
  active: EmergencyGrant | null;
  history: EmergencyGrant[];
  eligible: { key: string; label: string; category: string }[];
  maxMinutes: number;
  minMinutes: number;
}

export function useEmergencyStatus(enabled: boolean) {
  return useQuery({
    queryKey: ["emergency-access"],
    queryFn: () => api.get<EmergencyStatus>("/auth/emergency-access"),
    enabled,
  });
}

/** After any change the session's permissions change too, so the signed-in user is reloaded. */
function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["emergency-access"] });
    void qc.invalidateQueries({ queryKey: ["auth", "me"] });
  };
}

export function useActivateEmergency() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (dto: ActivateEmergencyAccessDto) => api.post<EmergencyGrant>("/auth/emergency-access", dto),
    onSuccess: refresh,
  });
}

export function useEndEmergency() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => api.post<EmergencyGrant>(`/auth/emergency-access/${id}/end`, {}),
    onSuccess: refresh,
  });
}
