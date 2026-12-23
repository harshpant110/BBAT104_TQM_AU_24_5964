import type { Metadata } from "next";
import { Suspense } from "react";
import { CustomerForgotPage } from "@/components/website/account/password-pages";

export const metadata: Metadata = { title: "Reset Password" };

export default function Page() {
  return (
    <Suspense>
      <CustomerForgotPage />
    </Suspense>
  );
}
