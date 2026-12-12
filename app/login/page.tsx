import { Suspense } from "react";
import { LoginCard } from "./LoginCard";

// /login: "Sign in with Google" for the owner. /universe sends you here when you aren't signed in.
// The card reads ?next= and ?error= from the address, so it renders in the browser (inside Suspense);
// the fallback is the same card without them.

export default function LoginPage() {
  return (
    <main className="login">
      <Suspense fallback={<LoginCard next="/universe" error={null} />}>
        <LoginCard />
      </Suspense>
    </main>
  );
}
