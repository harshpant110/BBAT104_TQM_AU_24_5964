"use client";

import type { UpdateRoleDto } from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface RolePermissionEntry {
  key: string;
  label: string;
  category: string;
}

export interface RoleWithPermissions {
  id: string;
  name: string;
  label: string;
  isSystem: boolean;
  retiredAt?: string | null;
  createdAt: string;
  _count?: { users: number };
  permissions: { permission: RolePermissionEntry }[];
}

export function useRoles() {
  return useQuery({
    queryKey: ["roles"],
    queryFn: () => api.get<RoleWithPermissions[]>("/roles"),
  });
}

export function useUpdateRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, dto }: { id: string; dto: UpdateRoleDto }) =>
      api.patch<RoleWithPermissions>(`/roles/${id}`, dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["roles"] });
      queryClient.invalidateQueries({ queryKey: ["staff", "roles"] });
    },
  });
}
