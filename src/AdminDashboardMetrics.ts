export interface StaffAccessProfile {
  role?: unknown;
  active?: unknown;
  provisioningStatus?: unknown;
  branchId?: unknown;
}

export interface ActiveBranchRecord {
  id: string;
  active: boolean;
}

/** Counts only Staff profiles that satisfy the same Firestore-backed checks as RequireStaff/AuthContext. */
export function countEligibleStaffProfiles(
  profiles: readonly StaffAccessProfile[],
  branches: readonly ActiveBranchRecord[]
): number {
  const activeBranchIds = new Set(branches.filter(branch => branch.active).map(branch => branch.id));
  return profiles.filter(profile => profile.role === 'staff'
    && profile.active === true
    && profile.provisioningStatus === 'complete'
    && typeof profile.branchId === 'string'
    && activeBranchIds.has(profile.branchId)).length;
}
