import type { Account } from "../api";

/** Whether someone may use Yansys: admins, while it's being built. The server decides (yansys/analyses.py, may_use);
 * this is what shows it. Making it everyone's is this and that. */
export const mayUseYansys = (me: Account | null): boolean => me?.is_admin === true;
