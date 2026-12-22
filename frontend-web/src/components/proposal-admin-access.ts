"use client";

import { useSystemAdminAccess } from "./system-admin-access";

export function useProposalAdminAccess() {
  return useSystemAdminAccess();
}
