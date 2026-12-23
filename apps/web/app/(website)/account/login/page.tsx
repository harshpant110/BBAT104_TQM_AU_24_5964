import type { Metadata } from "next";
import { Suspense } from "react";
import { CustomerLoginPage } from "@/components/website/account/login-page";

export const metadata: Metadata = { title: "Sign In" };

export default function Page() {
  return (
    <Suspense>
      <CustomerLoginPage />
    </Suspense>
  );
}
