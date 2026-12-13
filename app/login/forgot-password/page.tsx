import { redirect } from "next/navigation";
import { TRIAL_LOCKS } from "@/src/lib/appConfig";
import ForgotPasswordClient from "./ForgotPasswordClient";

export const dynamic = "force-dynamic";

export default function Page({
  searchParams,
}: {
  searchParams: { role?: string; email?: string };
}) {
  // Trial accounts reset passwords through the Yexoria team.
  if (TRIAL_LOCKS) redirect("/login");
  return (
    <ForgotPasswordClient
      role={searchParams.role || ""}
      initialEmail={searchParams.email || ""}
    />
  );
}
