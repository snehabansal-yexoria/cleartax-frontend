"use client";

import ConsoleScope from "../_components/ConsoleScope";
import { SecurityLogsView } from "../../_console/components/SecurityLogsView";

export default function AdminSecurityLogsPage() {
  return (
    <ConsoleScope>
      <SecurityLogsView scope="admin" />
    </ConsoleScope>
  );
}
