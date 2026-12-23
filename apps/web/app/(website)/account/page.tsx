import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountPage } from "@/components/website/account/account-page";

export const metadata: Metadata = { title: "Your Account" };

export default function Page() {
  return (
    <Suspense>
      <AccountPage />
    </Suspense>
  );
}
