import type { Metadata } from "next";
import { Suspense } from "react";
import { CustomerRegisterPage } from "@/components/website/account/register-page";

export const metadata: Metadata = { title: "Create Account" };

export default function Page() {
  return (
    <Suspense>
      <CustomerRegisterPage />
    </Suspense>
  );
}
