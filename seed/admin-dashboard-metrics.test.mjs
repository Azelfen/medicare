import assert from 'node:assert/strict';
import { countEligibleStaffProfiles } from '../src/AdminDashboardMetrics.ts';

const branches = [
  { id: 'branch-active', active: true },
  { id: 'branch-inactive', active: false }
];
const profiles = [
  { role: 'staff', active: true, provisioningStatus: 'complete', branchId: 'branch-active' },
  { role: 'staff', active: false, provisioningStatus: 'complete', branchId: 'branch-active' },
  { role: 'staff', active: true, provisioningStatus: 'pending', branchId: 'branch-active' },
  { role: 'staff', active: true, provisioningStatus: 'complete', branchId: 'branch-inactive' },
  { role: 'staff', active: true, provisioningStatus: 'complete', branchId: 'missing-branch' },
  { role: 'patient', active: true, provisioningStatus: 'complete', branchId: 'branch-active' },
  { role: 'admin', active: true, provisioningStatus: 'complete', branchId: 'branch-active' }
];

assert.equal(countEligibleStaffProfiles(profiles, branches), 1);
assert.equal(countEligibleStaffProfiles([], branches), 0);
assert.equal(countEligibleStaffProfiles(profiles, []), 0);
console.log('Admin dashboard metric tests passed.');
