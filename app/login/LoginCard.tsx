"use client";

import NextLink from "next/link";
import { useSearchParams } from "next/navigation";
import { Torn, TornSheet } from "@/components/collage";

// Placeholder copy in the booklet's voice; the owner writes the final words.
const ERRORS: Record<string, string> = {
  account: "That Google account isn't on the list. The list has one name on it.",
  cancelled: "Changed your mind halfway. Relatable.",
  failed: "Google and this site lost each other halfway. Try again.",
  setup: "Google sign-in isn't switched on yet. The owner knows. Probably.",
  address: "Signing in only works on the site's main address.",
};

const TITLES: Record<string, [string, string]> = {
  universe: ["UNIVERSE", "of borrowed taste"],
  brand: ["BRAND", "booklet"],
};

/** Without props it reads ?next= and ?error= from the address. */
export function LoginCard(props: { next?: string; error?: string | null }) {
  return "next" in props ? <Card next={props.next!} error={props.error ?? null} /> : <FromAddress />;
}

function FromAddress() {
  const params = useSearchParams();
  const next = params.get("next") ?? "/universe";
  return <Card next={/^\/(universe|brand)(\/|$)/.test(next) ? next : "/universe"} error={params.get("error")} />;
}

function Card({ next, error }: { next: string; error: string | null }) {
  const [big, small] = TITLES[next.split("/")[1]] ?? TITLES.universe;
  const message = error ? (ERRORS[error] ?? ERRORS.failed) : null;
  return (
    <TornSheet className="login-card paper" seed="login" amp={8}>
      <p className="eyebrow">Private · for your eyes only</p>
      <h1 className="ransom login-ransom" aria-label={`${big} ${small}`}>
        <Torn as="span" className="r1" seed="login-r1" amp={5}>
          {big}
        </Torn>
        <Torn as="span" className="r2 paper-2" seed="login-r2" amp={4}>
          {small}
        </Torn>
      </h1>
      <h2 className="login-h">Members only. Membership: one.</h2>
      <p className="login-p">Sign in with the one Google account on the list. If that isn&apos;t you, the rest of the site is open, and frankly more presentable.</p>
      {message && (
        <p className="login-error" role="alert">
          {message}
        </p>
      )}
      <div className="login-actions">
        {/* a plain link: the server takes it from here to Google and back */}
        <a className="btn btn-big" href={`/api/auth/google?next=${encodeURIComponent(next)}`}>
          Sign in with Google
        </a>
        <NextLink className="login-back" href="/">
          Back to the site
        </NextLink>
      </div>
    </TornSheet>
  );
}
