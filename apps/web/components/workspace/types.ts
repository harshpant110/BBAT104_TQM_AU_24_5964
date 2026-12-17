export interface WorkspaceContext {
  branchId: string | null;
  /** True when the signed-in person holds the permission (directly or implied). */
  can: (permission: string) => boolean;
  meId: string | undefined;
  /** Today and the first day of this month, YYYY-MM-DD in the device's time zone. */
  today: string;
  monthStart: string;
}
