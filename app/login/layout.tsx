import type { Metadata } from "next";
import "../globals.css";
import "./login.css";

// The owner's sign-in card for the private pages. No menu, stickers or footer: just the card
// on the moving stripes.

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
